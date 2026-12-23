/**
 * Frank's keeper dollars in a league's own settings. Frank's seven-year dollars are priced in one standard league (12 teams,
 * $260, 14 hitters and 9 pitchers, 5x5 roto; server/projections/engine/sevenYear.ts). A league that scores, sizes or
 * budgets differently values the same player differently: in a points league that pays 3 an inning, an innings-heavy
 * starter Frank floors at $0 in roto is worth real money.
 *
 * The rule, pure: price Frank's next-season line twice with the league valuation every hosted screen uses
 * (server/hosted/playerValues.ts priceLines, once in the league's settings and once in the standard league's); the
 * difference is the league's edge on that player. His seven-year dollars move by that edge: all of it in the season it
 * was priced for, and in each later season the share of it he is still expected to play (Frank's pActive for that
 * season over the priced season's). Nothing moves before the priced season. A league priced exactly like the standard
 * one gets no edge at all, so its numbers never move.
 *
 * Under replacement: in the priced season a player whose
 * line prices under replacement in the league reads that negative value (`below`, the league price under $0), not $0:
 * his priced season is his floored seasons-plus-edge value plus `below`. Each later season does the same with Frank's
 * own part under replacement for that season: his floored dollars moved by that season's share of the edge, plus that part. A row written
 * before dollarsRaw existed has no such part, so its later seasons stay floored at $0 as before.
 */

import { tenths } from "./money";
import { finite } from "./jsonRead";

/**
 * What Frank's dollars on a league screen are priced in: `league` is this league's own settings (server/hosted/leagueFrank.ts), `standard` is Frank's
 * standard 12-team dollars, shown only while the league's own cannot be read. Here, not in keeperOutlook.ts, so a page
 * that only names the dollars (the trade calculator's Seven-Year Window) does not load the keeper screens' reads.
 */
export type FrankBasis = "league" | "standard";
/** The words a note uses for where Frank's dollars come from. */
export const frankDollarsWords = (basis: FrankBasis | undefined): string => (basis === "league" ? "priced in this league's settings" : "in standard 12-team dollars");

/** One of Frank's seasons for a player, as the keeper reads hold it (server/projections/sevenYearStore.ts SevenYearSeasonRow). */
export interface FrankSeasonLike {
  season: number;
  dollars: number | null;
  p25: number | null;
  p75: number | null;
  /** The chance he is still playing that season; null or absent where the row has none. */
  pActive?: number | null;
  /** Frank's value that season without the replacement floor (sevenYearStore dollarsRaw); absent on older rows. */
  dollarsRaw?: number | null;
}

/**
 * The league's edge on one player: his next-season line priced in the league less the same line priced in the standard
 * league, each floored at $0 the way Frank's dollars are (a line under replacement in both is worth nothing in both). Null
 * where either price is missing: Frank's dollars then stay as they are.
 */
export function leagueEdge(league: number | null | undefined, standard: number | null | undefined): number | null {
  if (!finite(league) || !finite(standard)) return null;
  return tenths(Math.max(0, league) - Math.max(0, standard));
}

/** One season's dollars moved by a share of the edge, floored at $0 and kept to the tenth. */
export function shiftedDollars(dollars: number, edge: number, share = 1): number {
  return tenths(Math.max(0, dollars + edge * share));
}

/** The part of a player's league price under replacement: the league price where it is under $0, else 0. Pure. */
export function belowReplacement(league: number | null | undefined): number {
  return finite(league) && league < 0 ? tenths(league) : 0;
}

/** The priced season's dollars in the league: Frank's moved by the whole edge and floored at $0, then `below` added, so a line under replacement here reads its negative value. */
export function pricedSeasonDollars(dollars: number, edge: number, below = 0): number {
  return laterSeasonDollars(dollars, edge, 1, below);
}

/** A season's dollars in the league: Frank's moved by its share of the edge and floored at $0, then `below` (0 or less) added. */
export function laterSeasonDollars(dollars: number, edge: number, share: number, below = 0): number {
  return tenths(shiftedDollars(dollars, edge, share) + below);
}

/**
 * Frank's own part under replacement in one stored season: his unfloored value less his floored dollars (dollarsRaw
 * less dollars, 0 or less). 0 where the row has no dollarsRaw (written before it existed) or is not under replacement.
 */
export function storedBelow(r: Pick<FrankSeasonLike, "dollars" | "dollarsRaw">): number {
  return finite(r.dollars) && finite(r.dollarsRaw) && r.dollarsRaw < r.dollars ? tenths(r.dollarsRaw - r.dollars) : 0;
}

/**
 * The share of the edge each season carries: 1 in `pricedSeason`, 0 before it, and after it his pActive that season over
 * the priced season's (never more than 1). Without pActive on the rows every later season carries the whole edge.
 */
export function edgeShare(rows: readonly FrankSeasonLike[], pricedSeason: number, season: number): number {
  if (season < pricedSeason) return 0;
  if (season === pricedSeason) return 1;
  const base = rows.find((r) => r.season === pricedSeason)?.pActive;
  const at = rows.find((r) => r.season === season)?.pActive;
  if (!finite(base) || !finite(at)) return 1;
  if (base <= 0) return 0;
  return Math.max(0, Math.min(1, at / base));
}

/**
 * A player's Frank seasons in the league's settings: each season's dollars and range moved by its share of the edge,
 * then the part under replacement added: in the priced season `below` (belowReplacement: his league price under $0),
 * in each later season Frank's own stored part (storedBelow). Both show as a negative value.
 */
export function seasonsInLeague<T extends FrankSeasonLike>(rows: readonly T[], edge: number | null, pricedSeason: number, below = 0): T[] {
  const e = edge ?? 0;
  const under = (r: T) => (r.season === pricedSeason ? below : r.season > pricedSeason ? storedBelow(r) : 0);
  if (!e && !rows.some((r) => under(r) < 0)) return rows.slice();
  return rows.map((r) => {
    const share = edgeShare(rows, pricedSeason, r.season), b = under(r);
    if (share === 0 && !b) return r;
    const move = (n: number | null) => (!finite(n) ? n : laterSeasonDollars(n, e, share, b));
    return { ...r, dollars: move(r.dollars), p25: move(r.p25), p75: move(r.p75) };
  });
}
