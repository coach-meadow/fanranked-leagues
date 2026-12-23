/**
 * A player's career in a league's own money. The card's Value Trend had only the league's current season (rolling 14 and 30 games
 * and the nightly season value), so a league with no games in its season yet showed nothing, and no past year was
 * offered anywhere. This is each MLB season he played: his line in the league's stat columns, and the dollars and
 * rank that season earned under this league's scoring, size and roster.
 *
 * Nothing new is priced here. A season's value is Player Values for that exact season (playerValues.ts
 * leaguePlayerValues), its row is the Stats tab's row (playerProfile.ts rowStats over rangeLines.ts), and the tiers
 * are the trend chart's (playerProfile.ts tierCuts). This module only decides which seasons, and keeps a finished
 * season's priced pool for the day, since nothing in it can change.
 */
import { eq } from "drizzle-orm";
import { createBoundedCache } from "../../cache";
import { players } from "../../../shared/models/players";
import { scoringContext, type ScoringContext } from "@shared/hosted/scoringFormats";
import { careerSeasonList, type CareerSeasonFact } from "@shared/hosted/playerCareer";
import type { HostedDb } from "../core/db";
import type { StatLine as ValLine } from "../frankPricing";
import { getValueLines, seasonWithValueLines } from "../frankValues";
import { configFor, leaguePlayerValues, type PlayerValue } from "../playerValues";
import { getPlayerStats } from "../../lib/playerStats";
import { rangeLinesFor } from "./rangeLines";
import { gameFor } from "./dynastyShell";
import { isPitcherOnly, rowStats, seasonTrend, tierCuts, type RangeRow, type TierCuts, type TrendRow } from "./playerProfile";
import { getGameLog } from "../../lib/playerGameLog";
import { getMlbSeasonSpan } from "../../lib/mlbOpeningDay";
import { asOfStatsThrough, clockNow } from "../../lib/clock";
import { etDate } from "@shared/hosted/etTime";

/** One season of a career: the Stats tab's row, with the season, his club and his age that year. */
export interface CareerRow extends RangeRow { season: number; team: string | null; age: number | null }

export interface PlayerCareer {
  /** Oldest first: each MLB season he has a line Player Values prices (30 PA or 10 IP and up). */
  seasons: CareerRow[];
  /** The chart's tiers, cut on the newest season's pool. */
  tiers: TierCuts | null;
  /** Which side his rows read (a two-way player reads as a hitter), and the league's categories his rows carry beside the rate columns. */
  pitcher: boolean;
  cats: string[];
}

/** One season's row: his line in the league's columns and what it earned. Null when he has no line that season. */
export function careerRow(
  fact: CareerSeasonFact, playerId: string, lines: { hitters: ValLine[]; pitchers: ValLine[] }, values: ReadonlyMap<string, PlayerValue>,
  pitcher: boolean, cats: string[], sctx: ScoringContext | null,
): CareerRow | null {
  const r = rangeLinesFor([playerId], lines);
  const box = r.lines.get(playerId);
  if (!box) return null;
  const v = values.get(playerId) ?? null;
  return {
    key: String(fact.season), label: fact.team ? `${fact.season} ${fact.team}` : String(fact.season), season: fact.season, team: fact.team, age: fact.age,
    g: r.gp.get(playerId) ?? null, box, stats: rowStats(pitcher, box, cats, r.rates.get(playerId) ?? {}, sctx, r.unknown.get(playerId)), value: v?.dollars ?? null, rank: v?.rank ?? null,
  };
}

/** A finished season's priced pool is kept for the day; the season still being played, as long as Player Values keeps it. */
const DONE_TTL = 12 * 60 * 60 * 1000, LIVE_TTL = 10 * 60 * 1000;
// Each entry is a whole priced pool (every player that season), so the bound is small: a few leagues' careers.
const pools = createBoundedCache<ReadonlyMap<string, PlayerValue>>({ name: "hosted-career-pools", maxEntries: 60 });
const SEASONS_AT_ONCE = 3;

async function seasonPool(league: any, season: number, newest: number): Promise<ReadonlyMap<string, PlayerValue>> {
  // Everything the price reads: the league's valuation config (scoring, size, roster) and its format.
  const key = `${league.id}|${season}|${JSON.stringify(configFor(league))}|${String(league.settings?.scoring?.format ?? league.settings?.game?.format ?? "")}`;
  const hit = pools.get(key);
  if (hit) return hit;
  const map = await leaguePlayerValues(league, season);
  // An empty pool is a failed or missing read, never a fact about the season: it is not kept.
  if (map.size > 0) pools.set(key, map, season < newest ? DONE_TTL : LIVE_TTL);
  return map;
}

/** His MLB seasons the card prices (shared/hosted/playerCareer.ts careerSeasonList), and the newest season the league has lines for. */
async function careerFacts(league: any, playerId: string, pitcher: boolean): Promise<{ facts: CareerSeasonFact[]; newest: number }> {
  const [stats, newest] = await Promise.all([
    getPlayerStats(playerId),
    seasonWithValueLines(Number(league.seasonYear)).then((r) => r.season).catch(() => Number(league.seasonYear)),
  ]);
  return { facts: careerSeasonList(pitcher ? stats.pitchingSeasons : stats.hittingSeasons, newest, pitcher ? "ip" : "pa"), newest };
}

/** One season of the Value Trend chart, and the seasons the card's year picker offers. */
export interface PlayerSeasonTrend {
  /** The season the rows are of. */
  season: number;
  /** His MLB seasons, oldest first, with the league's own season where it is not one of them yet. */
  seasons: number[];
  rolling: TrendRow[];
  tiers: TierCuts | null;
}

/**
 * The Value Trend for a season the manager picks: the rolling 7, 15 and 30 game values and the
 * season to date for that year, priced against that year's pool in this league's settings (playerProfile.ts
 * seasonTrend). `asked` null reads his newest season. A season he did not play, other than the league's own, answers
 * "unknown-season". Null when the player is not on file.
 */
export async function playerSeasonTrend(db: HostedDb, league: any, playerId: string, asked: number | null): Promise<PlayerSeasonTrend | "unknown-season" | null> {
  const [row] = await (db as any).select({ id: players.id, positions: players.positions, mlbamId: players.mlbamId }).from(players).where(eq(players.id, playerId));
  if (!row) return null;
  const positions: string[] = (row.positions ?? []).map((p: string) => String(p).toUpperCase());
  const pitcher = isPitcherOnly(positions);
  const own = Number(league.seasonYear);
  const { facts } = await careerFacts(league, playerId, pitcher);
  const played = facts.map((f) => f.season);
  const seasons = played.includes(own) || !Number.isInteger(own) ? played : [...played, own].sort((a, b) => a - b);
  const season = asked ?? played[played.length - 1] ?? own;
  if (!seasons.includes(season)) return "unknown-season";
  const mlbam = row.mlbamId != null ? Number(row.mlbamId) : null;
  if (mlbam == null || !Number.isFinite(mlbam)) return { season, seasons, rolling: [], tiers: null };
  // The league's own season ends where its clock does (a sample league frozen in July reads no August game).
  const through = season === own ? asOfStatsThrough() ?? etDate(clockNow()) : null;
  const log = (await getGameLog(season, mlbam, pitcher ? "pitching" : "hitting")).filter((g) => through == null || g.date <= through);
  const span = log.length ? await getMlbSeasonSpan(season).catch(() => null) : null;
  const { rows, tiers } = await seasonTrend(league, playerId, season, log, pitcher, positions, span);
  return { season, seasons, rolling: rows, tiers };
}

export async function playerCareer(db: HostedDb, league: any, playerId: string): Promise<PlayerCareer | null> {
  const [row] = await (db as any).select({ id: players.id, positions: players.positions }).from(players).where(eq(players.id, playerId));
  if (!row) return null;
  const positions: string[] = (row.positions ?? []).map((p: string) => String(p).toUpperCase());
  const pitcher = isPitcherOnly(positions);
  const cats: string[] = (gameFor(league).categories ?? []).map((c: string) => String(c).toUpperCase());
  const sctx = scoringContext(league.settings);
  const { facts, newest } = await careerFacts(league, playerId, pitcher);
  // A season's row and its price read the same lines (the "actuals" Player Values prices, 30 PA or 10 IP and up), so
  // each season is loaded once. A cup of coffee under that gate is left out. Three seasons at a time: a cold season
  // reads its lines from the database and its quality starts from MLB, and the quality-starts store holds four.
  const built: { values: ReadonlyMap<string, PlayerValue>; row: CareerRow | null }[] = [];
  for (let i = 0; i < facts.length; i += SEASONS_AT_ONCE) {
    built.push(...await Promise.all(facts.slice(i, i + SEASONS_AT_ONCE).map(async (fact) => {
      const [lines, values] = await Promise.all([
        getValueLines(fact.season, "actuals").catch(() => ({ hitters: [] as ValLine[], pitchers: [] as ValLine[] })),
        seasonPool(league, fact.season, newest).catch(() => new Map<string, PlayerValue>()),
      ]);
      return { values, row: careerRow(fact, playerId, lines, values, pitcher, cats, sctx) };
    })));
  }
  const seasons = built.flatMap((b) => (b.row ? [b.row] : []));
  // The tiers read the newest season he has a row for: one pool's dollars for his side, best first.
  const last = [...built].reverse().find((b) => b.row && b.values.size > 0);
  const kind = pitcher ? "P" : "H";
  const tiers = last ? tierCuts(league, configFor(league).teams, Array.from(last.values.values()).filter((v) => v.kind === kind).map((v) => v.dollars).sort((a, b) => b - a), pitcher) : null;
  return { seasons, tiers, pitcher, cats };
}
