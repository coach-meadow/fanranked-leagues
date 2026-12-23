import { db } from "../db";
import { sql } from "drizzle-orm";
import { columnExists } from "../hosted/schemaProbe";
import { cacheGetOrCompute } from "../cache";
import { BAND_MIN_SAMPLE, DISTRIBUTION_FIRST_SEASON, histogramDistribution, seasonPercentiles, type StatSeason } from "@shared/playerStatsCard";

/**
 * League-wide distribution of one season's Statcast-style stats, for the bell
 * curves in the rankings open-row player card.
 *
 * For each stat: the PA- (hitters) or IP-weighted league average, how many
 * qualified players there are, the p1..p99 range, and a 40-bucket histogram
 * across that range. The client smooths the histogram into a curve and uses
 * the bucket counts to shade "the players he beats", so the payload stays a
 * few KB instead of every player's value.
 *
 * Qualifiers match statPercentiles.ts: 50+ PA hitters, 10+ IP pitchers. A
 * player can have more than one row per season (one per source), so values
 * are collapsed to one per player (max per column, like the percentile
 * build). Units are whatever the table stores (K% / BB% as fractions,
 * Barrel% etc. as percents), which is also what /api/players/:id/stats
 * returns, so the card can compare directly.
 *
 * One cached build per kind and season covers the curve stats (served by
 * GET /api/stats/league-distribution, unchanged) and every stats-table column
 * that gets a percentile band.
 */

export type DistributionKind = "hitter" | "pitcher";

// Column names are constants (never user input), so sql.raw below is safe.
export const HITTER_COLUMNS: Record<string, string> = {
  xwoba: "xwoba",
  xba: "xba",
  xslg: "xslg",
  exitVelocity: "exit_velocity",
  barrelPct: "barrel_pct",
  hardHitPct: "hard_hit_pct",
  sweetSpotPct: "sweet_spot_pct",
  sprintSpeed: "sprint_speed",
  kPct: "k_pct",
  bbPct: "bb_pct",
  chaseRate: "chase_rate",
  whiffPct: "whiff_pct",
};

export const PITCHER_COLUMNS: Record<string, string> = {
  stuffPlus: "stuff_plus",
  locationPlus: "location_plus",
  pitchingPlus: "pitching_plus",
  avgFastballVelocity: "avg_fastball_velocity",
  avgSpinRate: "avg_spin_rate",
  xera: "xera",
  kPct: "k_pct",
  bbPct: "bb_pct",
  kBbPct: "k_bb_pct",
  cswPct: "csw_pct",
  whiffPct: "whiff_pct",
  chaseRate: "chase_rate",
};

// Stats-table columns beyond the curves (BANDED_STATS); a test keeps the two in step.
const HITTER_TABLE_COLUMNS: Record<string, string> = {
  hits: "hits",
  doubles: "doubles",
  hr: "hr",
  runs: "runs",
  rbi: "rbi",
  sb: "sb",
  bb: "bb",
  avg: "avg",
  obp: "obp",
  slg: "slg",
  ops: "ops",
  woba: "woba",
  wrcPlus: "wrc_plus",
  iso: "iso",
  babip: "babip",
  warFangraphs: "war_fangraphs",
  groundBallPct: "ground_ball_pct",
  lineDrivePct: "line_drive_pct",
  flyBallPct: "fly_ball_pct",
  hrFbRate: "hr_fb_rate",
  batSpeed: "bat_speed",
};

const PITCHER_TABLE_COLUMNS: Record<string, string> = {
  wins: "wins",
  era: "era",
  whip: "whip",
  so: "so",
  k9: "k_9",
  fip: "fip",
  xfip: "xfip",
  siera: "siera",
  bb9: "bb_9",
  hr9: "hr_9",
  babip: "babip",
  lobPct: "lob_pct",
  warFangraphs: "war_fangraphs",
  xba: "xba",
  xwoba: "xwoba",
  maxFastballVelocity: "max_fastball_velocity",
  groundBallPct: "ground_ball_pct",
  flyBallPct: "fly_ball_pct",
  hrFbRate: "hr_fb_rate",
};

/**
 * Columns a migration adds that the Drizzle model does not carry yet: read only once the database has them, so a build never names a missing column.
 */
const PENDING_COLUMNS: Record<DistributionKind, Record<string, string>> = {
  hitter: {},
  pitcher: { barrelPct: "barrel_pct", hardHitPct: "hard_hit_pct" },
};

/** Every column a build reads: curves plus the banded table columns. */
export const DISTRIBUTION_COLUMNS: Record<DistributionKind, Record<string, string>> = {
  hitter: { ...HITTER_COLUMNS, ...HITTER_TABLE_COLUMNS, ...PENDING_COLUMNS.hitter },
  pitcher: { ...PITCHER_COLUMNS, ...PITCHER_TABLE_COLUMNS, ...PENDING_COLUMNS.pitcher },
};

/** DISTRIBUTION_COLUMNS less a pending column the database does not have yet. */
async function readableColumns(kind: DistributionKind, table: string): Promise<Record<string, string>> {
  const out = { ...DISTRIBUTION_COLUMNS[kind] };
  for (const [key, col] of Object.entries(PENDING_COLUMNS[kind])) if (!(await columnExists(db as any, table, col))) delete out[key];
  return out;
}

const BINS = 40;
const TTL_MS = 6 * 60 * 60 * 1000; // Savant ingest runs daily; same TTL as the percentile cache.

export interface StatDistribution {
  n: number;
  avg: number;
  lo: number;
  hi: number;
  bins: number[];
}

export interface LeagueDistribution {
  kind: DistributionKind;
  season: number;
  qualifier: { min: number; unit: "PA" | "IP" };
  stats: Record<string, StatDistribution>;
}

/**
 * The season's rows collapsed to one per player the way the pool is (the playing time `w` and the max of each
 * column across sources), for every qualified player or for the given players whatever their sample.
 */
async function collapsedRows(kind: DistributionKind, season: number, only: { qualifiedMin: number } | { playerIds: string[] }): Promise<Record<string, unknown>[]> {
  const table = kind === "hitter" ? "hitter_season_stats" : "pitcher_season_stats";
  const columns = await readableColumns(kind, table);
  const weight = kind === "hitter" ? "pa" : "ip";
  const select = Object.entries(columns)
    .map(([key, col]) => `max(${col}) as "${key}"`)
    .join(", ");
  const result: any = "playerIds" in only
    ? await db.execute(sql`
        select player_id, max(${sql.raw(weight)}) as w, ${sql.raw(select)}
        from ${sql.raw(table)}
        where season = ${season} and player_id in (${sql.join(only.playerIds.map((id) => sql`${id}`), sql`, `)})
        group by player_id`)
    : await db.execute(sql`
        select max(${sql.raw(weight)}) as w, ${sql.raw(select)}
        from ${sql.raw(table)}
        where season = ${season}
        group by player_id
        having max(${sql.raw(weight)}) >= ${only.qualifiedMin}`);
  return result.rows as Record<string, unknown>[];
}

async function build(kind: DistributionKind, season: number): Promise<LeagueDistribution> {
  const columns = DISTRIBUTION_COLUMNS[kind];
  const min = kind === "hitter" ? 50 : 10;
  const rows = await collapsedRows(kind, season, { qualifiedMin: min });

  const stats: Record<string, StatDistribution> = {};
  for (const key of Object.keys(columns)) {
    const pts = rows
      .filter((r) => r[key] != null && r.w != null)
      .map((r) => ({ v: Number(r[key]), w: Number(r.w) }))
      .filter((p) => Number.isFinite(p.v) && Number.isFinite(p.w));
    if (pts.length < 25) continue; // same floor as the percentile build
    const totalW = pts.reduce((s, p) => s + p.w, 0);
    const avg = pts.reduce((s, p) => s + p.v * p.w, 0) / (totalW || 1);
    const sorted = pts.map((p) => p.v).sort((a, b) => a - b);
    stats[key] = histogramDistribution(sorted, Number(avg.toFixed(5)), BINS);
  }
  return { kind, season, qualifier: { min, unit: kind === "hitter" ? "PA" : "IP" }, stats };
}

/** Curve and table distributions for one season, built once per TTL. */
export function getAllDistributions(kind: DistributionKind, season: number): Promise<LeagueDistribution> {
  return cacheGetOrCompute(`league-dist:${kind}:${season}`, TTL_MS, () => build(kind, season));
}

/** One player's season as the Team page's Statcast view reads it: his values and his league percentile in each. */
export interface SeasonStatcast { values: Record<string, number>; pct: Record<string, number> }

/**
 * The Team tab's Statcast view (Team Page Views wave C, Oct 30 2026): each player's season row, collapsed the way
 * the pool is, and the league percentile of every banded stat in it (seasonPercentiles, against this season's cached
 * distributions, so the same numbers as his player page's bands). One query for the whole roster. A player with no
 * row that season is left out; one under the percentile sample (BAND_MIN_SAMPLE) has values but no percentiles.
 */
export async function seasonStatcastFor(kind: DistributionKind, season: number, playerIds: string[]): Promise<Map<string, SeasonStatcast>> {
  const out = new Map<string, SeasonStatcast>();
  const ids = Array.from(new Set(playerIds));
  if (!ids.length || !Number.isInteger(season) || season < DISTRIBUTION_FIRST_SEASON) return out;
  const [rows, dists] = await Promise.all([collapsedRows(kind, season, { playerIds: ids }), getAllDistributions(kind, season)]);
  const sampleKey = BAND_MIN_SAMPLE[kind].key;
  for (const r of rows) {
    const values: Record<string, number> = {};
    for (const key of Object.keys(DISTRIBUTION_COLUMNS[kind])) {
      const v = r[key] == null ? null : Number(r[key]);
      if (v != null && Number.isFinite(v)) values[key] = v;
    }
    const row: StatSeason = { ...values, season, [sampleKey]: r.w == null ? null : Number(r.w) };
    out.set(String(r.player_id), { values, pct: seasonPercentiles(kind, row, dists.stats) });
  }
  return out;
}
