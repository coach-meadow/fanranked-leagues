/**
 * Frank's seven stored seasons in points for a strictly points league: the reads it needs, beside the dollar pricing in leagueFrank.ts. A league's config is
 * the one every hosted screen prices with (playerValues.configFor: the mapped point weights, team count and roster
 * depth), its pool sizes the valuation's own (valuation.poolSizes), the stored seasons with their stat lines the store's
 * (sevenYearStore.loadSevenYearLines) and the next-season value lines the league pricing already loads
 * (valueLines.getValueLines "preseason", for year one's season). Nothing is priced here. The trade
 * calculator's Seven-Year Window with a synced points league loaded and the Trade Finder's offers and Projected Points
 *. The league's money screens show the same points as dollars at the league's own rate: the context carries the rate, built
 * from the league's spendable auction dollars (configFor's teams and budget, less the pool), and leagueFrank.ts
 * seasonsPriced and poolPriced convert.
 */
import { leagueSpendable, pointsContext, playerPoints, type LeaguePointsContext, type PlayerPoints, type PointsSeason } from "@shared/hosted/leaguePoints";
import { poolSizes, type StatLine } from "./frankPricing";
import { loadSevenYearLines, type SevenYearLineRow, getValueLines } from "./frankValues";
import { configFor, unvaluedCategories } from "./playerValues";
import { createBoundedCache } from "../cache";

/** The reads behind the context, each its owner's (test seams; a read-only check hands in value lines of its own). */
export const leaguePointsDeps: {
  sevenYearLines: () => Promise<ReadonlyMap<string, readonly SevenYearLineRow[]>>;
  valueLines: (season: number) => Promise<{ hitters: StatLine[]; pitchers: StatLine[] }>;
} = {
  sevenYearLines: () => loadSevenYearLines(),
  valueLines: (season) => getValueLines(season, "preseason"),
};

/** A points league's context with the stored rows it was built from, so any player's rows can be priced on it. */
export interface LeaguePointsRead {
  /** Year one's season: the set's first, the season the value lines are for. */
  yearOne: number;
  context: LeaguePointsContext;
  /** The whole stored set, by player. Shared with the store's cache: never change it. */
  rows: ReadonlyMap<string, readonly SevenYearLineRow[]>;
}

/**
 * One context per scoring and pool shape, for ten minutes like the league valuation (playerValues TTL): two leagues
 * that score and size alike share one. The key is everything the context reads from the league.
 */
const contextCache = createBoundedCache<LeaguePointsRead | null>({ name: "league-points-context", maxEntries: 50 });
const CONTEXT_TTL_MS = 10 * 60_000;

/** The set's first season: the season of its year-one rows (the earliest, should two ever differ). */
function yearOneOf(rows: ReadonlyMap<string, readonly SevenYearLineRow[]>): number | null {
  let first: number | null = null;
  for (const list of Array.from(rows.values())) for (const r of list) if (r.yearsOut === 1 && (first == null || r.season < first)) first = r.season;
  return first;
}

/**
 * The points context for a league in points mode (configFor(league).mode === "points"), or null for any other league
 * (roto and category leagues stay in dollars) or when the stored set has no rows.
 */
export async function leaguePointsRead(league: any): Promise<LeaguePointsRead | null> {
  const cfg = configFor(league);
  if (cfg.mode !== "points" || !cfg.pointsWeights) return null;
  const weights = cfg.pointsWeights;
  const pool = poolSizes(cfg);
  const unvalued = unvaluedCategories(league);
  const spendable = leagueSpendable(cfg.teams, cfg.budget, pool);
  const key = JSON.stringify({ weights, pool, unvalued, spendable });
  return contextCache.getOrCompute(key, CONTEXT_TTL_MS, async (): Promise<LeaguePointsRead | null> => {
    const rows = await leaguePointsDeps.sevenYearLines();
    const yearOne = yearOneOf(rows);
    if (yearOne == null) return null;
    const valueLines = await leaguePointsDeps.valueLines(yearOne);
    return { yearOne, rows, context: pointsContext({ weights, pool, seasons: rows, valueLines, unvalued, spendable }) };
  });
}

/** One player's seasons in points on a league's read; null for a player with no stored rows. */
export function pointsOnRead(read: LeaguePointsRead, playerId: string): PlayerPoints | null {
  return playerPoints(playerId, read.rows.get(playerId) ?? [], read.context);
}

/** Every player's points seasons on a read, by season then player: built in one pass the first time any season is asked. */
const seasonsByRead = new WeakMap<LeaguePointsRead, Map<number, Map<string, PointsSeason>>>();

/**
 * Every player's points season for one season on a league's read, by player (the money screens' season pool,
 * leagueFrank.poolPriced); a player whose rows lack the season is absent. The whole set is scored once per read, for all
 * seven seasons at once, and kept as long as the read lives.
 */
export function pointsSeasonsOnRead(read: LeaguePointsRead, season: number): ReadonlyMap<string, PointsSeason> {
  let bySeason = seasonsByRead.get(read);
  if (!bySeason) {
    bySeason = new Map();
    for (const id of Array.from(read.rows.keys())) {
      for (const s of pointsOnRead(read, id)?.seasons ?? []) {
        let one = bySeason.get(s.season);
        if (!one) bySeason.set(s.season, (one = new Map()));
        one.set(id, s);
      }
    }
    seasonsByRead.set(read, bySeason);
  }
  return bySeason.get(season) ?? new Map();
}
