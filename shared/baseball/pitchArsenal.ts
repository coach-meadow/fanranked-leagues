/**
 * Pitch-type math for the baseball player page (Stats tab), both sides of
 * Baseball Savant's pitch-arsenal leaderboards:
 *
 * - Pitch Arsenal (pitchers): each pitch's season run value, turned into an
 *   ERA effect over his innings, ranked against every MLB pitcher's same
 *   pitch type that season. Savant run value is pitcher-positive here: +5
 *   means the pitch saved five runs against an average pitch of its type.
 * - Versus Pitch Types (hitters): how he does against each pitch type, ranked
 *   against every MLB hitter's results on that same type. The batter file
 *   has the same columns, but its run value is hitter-positive: +5 means he
 *   created five runs above an average hitter on those pitches.
 *
 * Pure: the server (server/lib/pitchArsenal.ts) downloads the Savant CSVs per
 * season and hands them here; the client only lays the payload out.
 */
import { parseCsvRecords } from "../csv";
import {
  histogramDistribution,
  PERCENTILE_BAD,
  PERCENTILE_GOOD,
  type StatDistribution,
} from "../playerStatsCard";
import { boxInningsToDecimal } from "./rankArchive";

/** Savant's pitch-arsenal leaderboards start in 2020. */
export const ARSENAL_FIRST_SEASON = 2020;
/** A pitch type row shows on his card at this many pitches (thrown, or seen); fewer is a stray pitch-type tag. */
export const ARSENAL_ROW_MIN_PITCHES = 25;
/** A pitch type row (a pitcher's pitch, or the pitches a hitter saw) joins the league pool for its type at this many pitches. */
export const ARSENAL_POOL_MIN_PITCHES = 100;
/** A pitch type needs this many pooled players before it gets bell curves. */
export const ARSENAL_DIST_MIN_PEERS = 20;
/** A player joins the All Pitches pool at this many pitches thrown or seen in the season (about 100 PA). */
export const ALL_PITCHES_POOL_MIN_PITCHES = 400;
/** The `type` of a player's All Pitches line; never a Savant pitch code. */
export const ALL_PITCHES_TYPE = "ALL";
export const ARSENAL_BINS = 40;

/** The six radar axes / bell curves, in display order. */
export const ARSENAL_METRICS = ["velo", "whiff", "putaway", "xwoba", "hardhit", "rv100"] as const;
export type ArsenalMetric = (typeof ARSENAL_METRICS)[number];
/** Allowed contact quality: lower is better for the pitcher, so percentiles invert. */
export const ARSENAL_LOWER_IS_BETTER: ReadonlySet<ArsenalMetric> = new Set<ArsenalMetric>([
  "xwoba",
  "hardhit",
]);

/**
 * The All Pitches axes for pitchers. Velo has no meaning across a whole arsenal,
 * so K % takes its place.
 */
export const ARSENAL_ALL_METRICS = ["k", "whiff", "putaway", "xwoba", "hardhit", "rv100"] as const;
export type ArsenalAllMetric = (typeof ARSENAL_ALL_METRICS)[number];
export const ARSENAL_ALL_LOWER_IS_BETTER: ReadonlySet<ArsenalAllMetric> = new Set<ArsenalAllMetric>([
  "xwoba",
  "hardhit",
]);

/** Columns both pitch-arsenal-stats files share. Rates are percents (whiff 29.7 = 29.7%). */
export interface PitchTypeRow {
  mlbamId: string;
  type: string;
  name: string;
  pitches: number;
  /** Share of his pitches (thrown, or seen) that were this type. */
  usage: number | null;
  /** Plate appearances that ended on this pitch type. */
  pa: number;
  rv: number | null;
  rv100: number | null;
  whiff: number | null;
  k: number | null;
  xwoba: number | null;
  hardhit: number | null;
}

/** One pitcher-pitch type row from the leaderboards. */
export interface ArsenalPitchRow extends PitchTypeRow {
  putaway: number | null;
  velo: number | null;
  spin: number | null;
}

/** One hitter-pitch type row from the batter leaderboard. */
export interface BatterPitchRow extends PitchTypeRow {
  slg: number | null;
}

const num = (v: string | undefined): number | null => {
  if (v == null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Join the three leaderboard CSVs: `pitch-arsenal-stats` (one row per pitcher
 * and pitch type) with `pitch-arsenals` avg_speed and avg_spin (one row per
 * pitcher, columns like ff_avg_speed).
 */
export function parseArsenalCsvs(
  statsCsv: string,
  speedCsv: string,
  spinCsv: string,
): ArsenalPitchRow[] {
  const byPitcher = (text: string) => {
    const m = new Map<string, Record<string, string>>();
    for (const r of parseCsvRecords(text)) if (r.pitcher) m.set(r.pitcher.trim(), r);
    return m;
  };
  const speed = byPitcher(speedCsv);
  const spin = byPitcher(spinCsv);
  return parsePitchTypeStats(statsCsv, (r, mlbamId, type) => {
    const key = type.toLowerCase();
    return {
      putaway: num(r.put_away),
      velo: num(speed.get(mlbamId)?.[`${key}_avg_speed`]),
      spin: num(spin.get(mlbamId)?.[`${key}_avg_spin`]),
    };
  });
}

/** The batter `pitch-arsenal-stats` CSV: one row per hitter and pitch type he saw. */
export function parseBatterArsenalCsv(statsCsv: string): BatterPitchRow[] {
  return parsePitchTypeStats(statsCsv, (r) => ({ slg: num(r.slg) }));
}

/**
 * Parse a `pitch-arsenal-stats` CSV (pitcher or batter file, same columns):
 * the shared columns, plus whatever `extra` reads off each record.
 */
function parsePitchTypeStats<T extends object>(
  statsCsv: string,
  extra: (r: Record<string, string>, mlbamId: string, type: string) => T,
): (PitchTypeRow & T)[] {
  const out: (PitchTypeRow & T)[] = [];
  for (const r of parseCsvRecords(statsCsv)) {
    const mlbamId = (r.player_id ?? "").trim();
    const type = (r.pitch_type ?? "").trim().toUpperCase();
    if (!mlbamId || !type) continue;
    out.push({
      mlbamId,
      type,
      name: (r.pitch_name ?? "").trim() || type,
      pitches: num(r.pitches) ?? 0,
      usage: num(r.pitch_usage),
      pa: num(r.pa) ?? 0,
      rv: num(r.run_value),
      rv100: num(r.run_value_per_100),
      whiff: num(r.whiff_percent),
      k: num(r.k_percent),
      xwoba: num(r.est_woba),
      hardhit: num(r.hard_hit_percent),
      ...extra(r, mlbamId, type),
    });
  }
  return out;
}

/**
 * Percentile of `value` in `sorted` (ascending), ties at their mid-rank:
 * (count below + count at or below) / 2 / n. Inverted when lower is better.
 * Rounded to a whole percent, halves to even;
 * null without a value or a pool.
 */
export function midRankPercentile(
  value: number | null,
  sorted: readonly number[],
  higherIsBetter = true,
): number | null {
  if (value == null || sorted.length === 0) return null;
  let below = 0;
  let atOrBelow = 0;
  for (const v of sorted) {
    if (v < value) below++;
    if (v <= value) atOrBelow++;
  }
  const p = ((below + atOrBelow) / 2 / sorted.length) * 100;
  return roundHalfEven(higherIsBetter ? p : 100 - p);
}

function roundHalfEven(v: number): number {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** League-wide pools for one season and side, built once and shared by every player. */
export interface PitchTypeLeague<R extends PitchTypeRow, M extends string> {
  season: number;
  /** Each player's rows, most-used (or most-seen) pitch first. */
  byPlayer: Map<string, R[]>;
  /** Pooled players per type (min ARSENAL_POOL_MIN_PITCHES pitches of it). */
  peers: Map<string, number>;
  /** Sorted pool values per type and metric. */
  pools: Map<string, Record<M, number[]>>;
  /** Bell-curve distributions per type and metric (types with enough peers). */
  dist: Map<string, Partial<Record<M, StatDistribution>>>;
}

export interface ArsenalLeague extends PitchTypeLeague<ArsenalPitchRow, ArsenalMetric> {
  /** Each pitcher's All Pitches line (byPlayer) and that pool (under ALL_PITCHES_TYPE). */
  all: PitchTypeLeague<ArsenalPitchRow, ArsenalAllMetric>;
}

/** A row type whose `M` fields are the numeric metrics ranked in the pools. */
type Ranked<M extends string> = PitchTypeRow & Record<M, number | null>;

function buildPitchTypeLeague<R extends Ranked<M>, M extends string>(
  season: number,
  rows: readonly R[],
  metrics: readonly M[],
  poolMinPitches = ARSENAL_POOL_MIN_PITCHES,
): PitchTypeLeague<R, M> {
  const byPlayer = new Map<string, R[]>();
  const pooled = new Map<string, R[]>();
  for (const r of rows) {
    if (r.pitches < ARSENAL_ROW_MIN_PITCHES) continue;
    const mine = byPlayer.get(r.mlbamId) ?? [];
    mine.push(r);
    byPlayer.set(r.mlbamId, mine);
    if (r.pitches >= poolMinPitches) {
      const pool = pooled.get(r.type) ?? [];
      pool.push(r);
      pooled.set(r.type, pool);
    }
  }
  byPlayer.forEach((list) => list.sort((a, b) => (b.usage ?? 0) - (a.usage ?? 0)));

  const peers = new Map<string, number>();
  const pools = new Map<string, Record<M, number[]>>();
  const dist = new Map<string, Partial<Record<M, StatDistribution>>>();
  pooled.forEach((list, type) => {
    peers.set(type, list.length);
    const byMetric = {} as Record<M, number[]>;
    const curves: Partial<Record<M, StatDistribution>> = {};
    for (const k of metrics) {
      const vals = list
        .map((r): number | null => r[k])
        .filter((v): v is number => v != null)
        .sort((a, b) => a - b);
      byMetric[k] = vals;
      if (
        list.length >= ARSENAL_DIST_MIN_PEERS &&
        vals.length >= ARSENAL_DIST_MIN_PEERS &&
        vals[vals.length - 1] > vals[0]
      ) {
        const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
        curves[k] = histogramDistribution(vals, Number(avg.toFixed(4)), ARSENAL_BINS);
      }
    }
    pools.set(type, byMetric);
    if (Object.keys(curves).length) dist.set(type, curves);
  });
  return { season, byPlayer, peers, pools, dist };
}

export function buildArsenalLeague(
  season: number,
  rows: readonly ArsenalPitchRow[],
): ArsenalLeague {
  const league = buildPitchTypeLeague(season, rows, ARSENAL_METRICS);
  const lines: ArsenalPitchRow[] = [];
  league.byPlayer.forEach((mine) => lines.push(allPitcherRow(mine)));
  const all = buildPitchTypeLeague(season, lines, ARSENAL_ALL_METRICS, ALL_PITCHES_POOL_MIN_PITCHES);
  return { ...league, all };
}

/** One row's percentile on each metric against its pitch type's pool (null without a pool). */
function rankAgainstPool<R extends Ranked<M>, M extends string>(
  league: PitchTypeLeague<R, M>,
  row: R,
  metrics: readonly M[],
  lowerIsBetter: ReadonlySet<M>,
): Record<M, number | null> {
  const pool = league.pools.get(row.type);
  const pct = {} as Record<M, number | null>;
  for (const k of metrics)
    pct[k] = pool ? midRankPercentile(row[k], pool[k], !lowerIsBetter.has(k)) : null;
  return pct;
}

/** The league curves for the pitch types in `types` (types without enough peers are left out). */
function curvesFor<R extends PitchTypeRow, M extends string>(
  league: PitchTypeLeague<R, M>,
  types: readonly string[],
): Record<string, Partial<Record<M, StatDistribution>>> {
  const dist: Record<string, Partial<Record<M, StatDistribution>>> = {};
  for (const t of types) {
    const d = league.dist.get(t);
    if (d) dist[t] = d;
  }
  return dist;
}

/** Runs saved turned into ERA: negative = his ERA is that much lower than with average pitches. */
export function eraEffect(runs: number | null, innings: number | null): number | null {
  if (runs == null || innings == null || !(innings > 0)) return null;
  const v = (-runs * 9) / innings;
  return v === 0 ? 0 : v;
}

/** Whole-arsenal runs per 100 pitches: total run value over total pitches (weighted, not a sum of rates). */
export function arsenalPer100(runs: number, pitches: number): number | null {
  return pitches > 0 ? (runs / pitches) * 100 : null;
}

const r = (v: number | null, d: number) => (v == null ? null : Number(v.toFixed(d)));

export type ArsenalPercentiles = Record<ArsenalMetric, number | null>;

export interface ArsenalPitch {
  type: string;
  name: string;
  usage: number | null;
  pitches: number;
  velo: number | null;
  spin: number | null;
  rv: number | null;
  rv100: number | null;
  whiff: number | null;
  putaway: number | null;
  xwoba: number | null;
  hardhit: number | null;
  eraEffect: number | null;
  /** MLB pitchers in his pitch type's pool. */
  peers: number;
  pct: ArsenalPercentiles;
}

/** A pitcher's whole arsenal as one line, graded against every pitcher's All Pitches line. */
export interface ArsenalAllPitches {
  pitches: number;
  rv: number | null;
  rv100: number | null;
  k: number | null;
  whiff: number | null;
  putaway: number | null;
  xwoba: number | null;
  hardhit: number | null;
  eraEffect: number | null;
  /** MLB pitchers in the All Pitches pool. */
  peers: number;
  pct: Record<ArsenalAllMetric, number | null>;
}

export interface ArsenalTotals {
  runs: number;
  pitches: number;
  per100: number | null;
  eraEffect: number | null;
}

export interface PitchArsenalPayload {
  season: number | null;
  seasons: number[];
  /** Innings in box-score notation (174.1) as the stats table shows them. */
  ip: number | null;
  era: number | null;
  /** True innings (174.333). */
  innings: number | null;
  totals: ArsenalTotals | null;
  pitches: ArsenalPitch[];
  /** Absent from older cached payloads. */
  all?: ArsenalAllPitches | null;
  dist: Record<string, Partial<Record<ArsenalMetric, StatDistribution>>>;
  /** League curves for the All Pitches line. */
  allDist?: Partial<Record<ArsenalAllMetric, StatDistribution>>;
}

/** One pitcher's season: his pitches ranked against the league pools, plus totals and the curves for the types he throws. */
export function pitcherArsenal(
  league: ArsenalLeague,
  mlbamId: string,
  line: { ip: number | null; era: number | null },
  seasons: number[],
): PitchArsenalPayload {
  const innings = boxInningsToDecimal(line.ip);
  const rows = league.byPlayer.get(mlbamId) ?? [];
  const pitches: ArsenalPitch[] = rows.map((row) => {
    const pct = rankAgainstPool(league, row, ARSENAL_METRICS, ARSENAL_LOWER_IS_BETTER);
    return {
      type: row.type,
      name: row.name,
      usage: row.usage,
      pitches: row.pitches,
      velo: row.velo,
      spin: row.spin,
      rv: row.rv,
      rv100: row.rv100,
      whiff: row.whiff,
      putaway: row.putaway,
      xwoba: row.xwoba,
      hardhit: row.hardhit,
      eraEffect: r(eraEffect(row.rv, innings), 4),
      peers: league.peers.get(row.type) ?? 0,
      pct,
    };
  });
  const dist = curvesFor(league, pitches.map((p) => p.type));
  let totals: ArsenalTotals | null = null;
  if (rows.length) {
    const runs = Number(rows.reduce((s, x) => s + (x.rv ?? 0), 0).toFixed(1));
    const count = rows.reduce((s, x) => s + x.pitches, 0);
    totals = {
      runs,
      pitches: count,
      per100: r(arsenalPer100(runs, count), 4),
      eraEffect: r(eraEffect(runs, innings), 4),
    };
  }
  const allRow = league.all.byPlayer.get(mlbamId)?.[0];
  return {
    season: league.season,
    seasons,
    ip: line.ip,
    era: line.era,
    innings: r(innings, 4),
    totals,
    pitches,
    all: allRow
      ? {
          pitches: allRow.pitches,
          rv: allRow.rv,
          rv100: allRow.rv100,
          k: allRow.k,
          whiff: allRow.whiff,
          putaway: allRow.putaway,
          xwoba: allRow.xwoba,
          hardhit: allRow.hardhit,
          eraEffect: r(eraEffect(allRow.rv, innings), 4),
          peers: league.all.peers.get(ALL_PITCHES_TYPE) ?? 0,
          pct: rankAgainstPool(league.all, allRow, ARSENAL_ALL_METRICS, ARSENAL_ALL_LOWER_IS_BETTER),
        }
      : null,
    dist,
    allDist: league.all.dist.get(ALL_PITCHES_TYPE) ?? {},
  };
}

// ─── Versus Pitch Types (hitters) ────────────────────────────────────────

/** The six radar axes / bell curves for hitters, in display order. */
export const VS_PITCH_METRICS = ["rv100", "xwoba", "slg", "hardhit", "whiff", "k"] as const;
export type VsPitchMetric = (typeof VS_PITCH_METRICS)[number];
/** Swing-and-miss and strikeouts: lower is better for the hitter, so percentiles invert. */
export const VS_PITCH_LOWER_IS_BETTER: ReadonlySet<VsPitchMetric> = new Set<VsPitchMetric>([
  "whiff",
  "k",
]);

export interface BatterArsenalLeague extends PitchTypeLeague<BatterPitchRow, VsPitchMetric> {
  /** Each hitter's All Pitches line. Its pool and curves sit under ALL_PITCHES_TYPE. */
  allByPlayer: Map<string, BatterPitchRow>;
}

export function buildBatterArsenalLeague(
  season: number,
  rows: readonly BatterPitchRow[],
): BatterArsenalLeague {
  const league = buildPitchTypeLeague(season, rows, VS_PITCH_METRICS);
  const lines: BatterPitchRow[] = [];
  league.byPlayer.forEach((mine) => lines.push(allPitchesRow(mine)));
  const all = buildPitchTypeLeague(season, lines, VS_PITCH_METRICS, ALL_PITCHES_POOL_MIN_PITCHES);
  all.peers.forEach((n, type) => league.peers.set(type, n));
  all.pools.forEach((pool, type) => league.pools.set(type, pool));
  all.dist.forEach((curves, type) => league.dist.set(type, curves));
  const allByPlayer = new Map<string, BatterPitchRow>();
  all.byPlayer.forEach((mine, id) => allByPlayer.set(id, mine[0]));
  return { ...league, allByPlayer };
}

/**
 * Rows' average of a rate, weighted. Rows missing the rate or any weight are
 * left out of both sides; null without any weight.
 */
function weightedRate<T>(
  rows: readonly T[],
  rate: (row: T) => number | null,
  weight: (row: T) => number,
): number | null {
  let total = 0;
  let sum = 0;
  for (const row of rows) {
    const v = rate(row);
    const w = weight(row);
    if (v == null || !(w > 0)) continue;
    total += w;
    sum += v * w;
  }
  return total > 0 ? sum / total : null;
}

/**
 * xwOBA across his pitch types, each weighted by its plate appearances (a
 * rate per PA, so not a plain average of the rows). Rows without an xwOBA
 * are left out of both sides; null without any PA.
 */
export function paWeightedXwoba(rows: readonly { xwoba: number | null; pa: number }[]): number | null {
  return weightedRate(rows, (row) => row.xwoba, (row) => row.pa);
}

/**
 * The columns both sides fold the same way into an All Pitches line. xwOBA and
 * K % are per PA, so PA weighting is exact. Savant's files have no AB, batted
 * balls or swings, so the rates built on those lean on PA (Hard-Hit %) or
 * pitches (Whiff %): a close estimate, used the same way for every player.
 */
function foldPitchRows(rows: readonly PitchTypeRow[]): PitchTypeRow {
  const runs = Number(rows.reduce((s, x) => s + (x.rv ?? 0), 0).toFixed(1));
  const pitches = rows.reduce((s, x) => s + x.pitches, 0);
  return {
    mlbamId: rows[0].mlbamId,
    type: ALL_PITCHES_TYPE,
    name: "All Pitches",
    pitches,
    pa: rows.reduce((s, x) => s + x.pa, 0),
    usage: 100,
    rv: runs,
    rv100: r(arsenalPer100(runs, pitches), 4),
    whiff: r(weightedRate(rows, (row) => row.whiff, (row) => row.pitches), 4),
    k: r(weightedRate(rows, (row) => row.k, (row) => row.pa), 4),
    xwoba: r(paWeightedXwoba(rows), 4),
    hardhit: r(weightedRate(rows, (row) => row.hardhit, (row) => row.pa), 4),
  };
}

/** A hitter's All Pitches line. SLG leans on PA (no AB in the file). */
function allPitchesRow(rows: readonly BatterPitchRow[]): BatterPitchRow {
  return {
    ...foldPitchRows(rows),
    slg: r(weightedRate(rows, (row) => row.slg, (row) => row.pa), 4),
  };
}

/** A pitcher's All Pitches line. Put-Away % leans on pitches (no two-strike count in the file). */
function allPitcherRow(rows: readonly ArsenalPitchRow[]): ArsenalPitchRow {
  return {
    ...foldPitchRows(rows),
    putaway: r(weightedRate(rows, (row) => row.putaway, (row) => row.pitches), 4),
    velo: null,
    spin: null,
  };
}

export type VsPitchPercentiles = Record<VsPitchMetric, number | null>;

export interface VsPitchType {
  type: string;
  name: string;
  /** Share of the pitches he saw that were this type (percent). */
  seen: number | null;
  pitches: number;
  pa: number;
  /** Hitter-positive: runs he created above an average hitter. */
  rv: number | null;
  rv100: number | null;
  xwoba: number | null;
  slg: number | null;
  hardhit: number | null;
  whiff: number | null;
  k: number | null;
  /** MLB hitters in this pitch type's pool. */
  peers: number;
  pct: VsPitchPercentiles;
}

export interface VsPitchTotals {
  runs: number;
  pitches: number;
  per100: number | null;
  /** PA-weighted across his pitch types. */
  xwoba: number | null;
}

export interface VsPitchTypesPayload {
  season: number | null;
  seasons: number[];
  totals: VsPitchTotals | null;
  pitches: VsPitchType[];
  /** His All Pitches line, graded against every hitter's All Pitches line. Absent from older cached payloads. */
  all?: VsPitchType | null;
  /** League curves by pitch type, plus ALL_PITCHES_TYPE. */
  dist: Record<string, Partial<Record<VsPitchMetric, StatDistribution>>>;
}

function vsPitchType(league: BatterArsenalLeague, row: BatterPitchRow): VsPitchType {
  return {
    type: row.type,
    name: row.name,
    seen: row.usage,
    pitches: row.pitches,
    pa: row.pa,
    rv: row.rv,
    rv100: row.rv100,
    xwoba: row.xwoba,
    slg: row.slg,
    hardhit: row.hardhit,
    whiff: row.whiff,
    k: row.k,
    peers: league.peers.get(row.type) ?? 0,
    pct: rankAgainstPool(league, row, VS_PITCH_METRICS, VS_PITCH_LOWER_IS_BETTER),
  };
}

/** One hitter's season against each pitch type, ranked against the league's hitters on that type. */
export function hitterVsPitchTypes(
  league: BatterArsenalLeague,
  mlbamId: string,
  seasons: number[],
): VsPitchTypesPayload {
  const rows = league.byPlayer.get(mlbamId) ?? [];
  const pitches = rows.map((row) => vsPitchType(league, row));
  const allRow = league.allByPlayer.get(mlbamId);
  let totals: VsPitchTotals | null = null;
  if (rows.length) {
    const runs = Number(rows.reduce((s, x) => s + (x.rv ?? 0), 0).toFixed(1));
    const count = rows.reduce((s, x) => s + x.pitches, 0);
    totals = {
      runs,
      pitches: count,
      per100: r(arsenalPer100(runs, count), 4),
      xwoba: r(paWeightedXwoba(rows), 4),
    };
  }
  return {
    season: league.season,
    seasons,
    totals,
    pitches,
    all: allRow ? vsPitchType(league, allRow) : null,
    dist: rows.length ? curvesFor(league, [...pitches.map((p) => p.type), ALL_PITCHES_TYPE]) : {},
  };
}

// ─── Tones (green better, red worse) ─────────────────────────────────────

export type ArsenalTone = "good" | "bad" | null;

/** Runs / 100: half a run either way reads as clearly better or worse than average. */
export function rv100Tone(v: number | null): ArsenalTone {
  if (v == null) return null;
  return v >= 0.5 ? "good" : v <= -0.5 ? "bad" : null;
}

/** Season runs saved: any positive total is good, anything else bad. */
export function runsTone(v: number | null): ArsenalTone {
  if (v == null) return null;
  return v >= 0 ? "good" : "bad";
}

/** A hitter's season runs vs a pitch type: above zero good, below bad, an even zero neutral. */
export function hitterRunsTone(v: number | null): ArsenalTone {
  if (v == null || v === 0) return null;
  return v > 0 ? "good" : "bad";
}

/** ERA effect: lower ERA is good; within five hundredths reads as even. */
export function eraEffectTone(v: number | null): ArsenalTone {
  if (v == null) return null;
  return v <= -0.05 ? "good" : v >= 0.05 ? "bad" : null;
}

/** "beats N%": good at 70 and up, bad at 30 and down (same cut as the league bell curves). */
export function arsenalPercentileTone(p: number | null): ArsenalTone {
  if (p == null) return null;
  return p >= PERCENTILE_GOOD ? "good" : p <= PERCENTILE_BAD ? "bad" : null;
}
