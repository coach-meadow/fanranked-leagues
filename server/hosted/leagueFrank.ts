/**
 * Frank's seasons and season pools in a league's own settings: the keeper screens' reads of the seven-year set (sevenYearStore), moved by each player's
 * edge in this league (playerValues.frankLeaguePricing; the rule is shared/hosted/leagueFrank.ts). Nothing is priced
 * here: the edges come from the league valuation, the seasons from the store. A strictly points league's pricing also
 * carries its seasons in its own points (server/hosted/leaguePoints.ts):
 */
import { seasonsInLeague, pricedSeasonDollars, type FrankSeasonLike } from "@shared/hosted/leagueFrank";
import { pointsSeasonDollars, seasonsInPointsDollars } from "@shared/hosted/leaguePoints";
import type { FrankBasis } from "@shared/hosted/keeperOutlook";
import { cardSevenYear, type CardSevenYear } from "@shared/hosted/cardOverview";
import { loadSevenYearSeasons, loadSevenYearSeasonDollarPairs, type SevenYearSeasonRow } from "./frankValues";
import { frankLeaguePricing, type FrankLeaguePricing } from "./playerValues";
import { leaguePointsRead, pointsOnRead, pointsSeasonsOnRead, type LeaguePointsRead } from "./leaguePoints";
import { tableExists } from "./schemaProbe";
import type { HostedDb } from "./core/db";

/** The reads behind the pricing, each its owner's (test seams). */
export const leagueFrankDeps = { pricing: frankLeaguePricing, points: leaguePointsRead };

/**
 * The league's pricing, or `unavailable` where it cannot be read (the screens then show Frank's standard dollars and say
 * so). A strictly points league's `league` pricing also carries its points read: A failure to read the points is logged and leaves them off, never failing the pricing;
 * the money screens then keep the edges' dollars.
 */
export async function leagueFrankPricing(league: any): Promise<FrankLeaguePricing> {
  const [pricing, points] = await Promise.all([
    leagueFrankDeps.pricing(league).catch((err) => {
      console.warn("[leagueFrank] league pricing unavailable:", err?.message ?? err);
      return { kind: "unavailable" as const };
    }),
    leagueFrankDeps.points(league).catch((err) => {
      console.warn("[leagueFrank] league points unavailable:", err?.message ?? err);
      return null;
    }),
  ]);
  return pricing.kind === "league" && points ? { ...pricing, points } : pricing;
}

/** What the screens' words say the dollars are: this league's own, or Frank's standard 12-team dollars. */
export const frankBasisOf = (pricing: FrankLeaguePricing): FrankBasis => (pricing.kind === "unavailable" ? "standard" : "league");

/** Frank's seasons for the players in the league's settings, or none where the projections table is missing (a test database without it). */
export async function frankSeasonsFor(db: HostedDb, ids: readonly string[], pricing: FrankLeaguePricing): Promise<Map<string, SevenYearSeasonRow[]>> {
  if (!ids.length || !(await tableExists(db, "player_projections"))) return new Map();
  const rows = await loadSevenYearSeasons(ids, db).catch((err) => { console.warn("[leagueFrank] the projected seasons unavailable:", err?.message ?? err); return new Map<string, SevenYearSeasonRow[]>(); });
  return seasonsPriced(rows, pricing);
}

/**
 * One player's Frank seasons in the league's settings for the player card's Overview: the seasons
 * frankSeasonsFor prices, said as `league`, or Frank's standard dollars said as `standard` where the pricing is
 * unavailable (frankBasisOf).
 */
export async function playerSevenYearPriced(db: HostedDb, playerId: string, pricing: FrankLeaguePricing): Promise<CardSevenYear> {
  const rows = (await frankSeasonsFor(db, [playerId], pricing)).get(playerId) ?? [];
  return cardSevenYear(rows, frankBasisOf(pricing));
}

/** A points league's read where it can convert to dollars (a positive rate); null for every other pricing. */
function dollarPoints(pricing: FrankLeaguePricing): LeaguePointsRead | null {
  return pricing.kind === "league" && pricing.points && pricing.points.context.dollarsPerPoint > 0 ? pricing.points : null;
}

/**
 * Frank's seasons already read (sevenYearStore rows, by player) in the league's settings: each player's moved by his
 * edge (seasonsInLeague), or in a strictly points league whose pricing carries its points, his points in dollars at the
 * league's rate season by season (seasonsInPointsDollars; a season or player the points lack keeps the edge rule).
 * Pure; the synced league look reads Frank's seasons through its own seam and moves them here.
 */
export function seasonsPriced<T extends FrankSeasonLike>(rows: ReadonlyMap<string, T[]>, pricing: FrankLeaguePricing): Map<string, T[]> {
  if (pricing.kind !== "league") return new Map(rows);
  const read = dollarPoints(pricing);
  if (read) {
    const rate = read.context.dollarsPerPoint;
    return new Map(Array.from(rows, ([id, list]) => [id, seasonsInPointsDollars(list, list.length ? pointsOnRead(read, id) : null, rate, pricing.edges.get(id) ?? null, pricing.season, pricing.below?.get(id) ?? 0)] as const));
  }
  return new Map(Array.from(rows, ([id, list]) => [id, seasonsInLeague(list, pricing.edges.get(id) ?? null, pricing.season, pricing.below?.get(id) ?? 0)] as const));
}

/**
 * One season's dollars by player (sevenYearStore pairs) in the league's settings; a season other than the priced one
 * keeps Frank's. In a strictly points league whose pricing carries its points, each player's points that season (any of
 * the seven) in dollars at the league's rate (pointsSeasonDollars), the part under replacement only in the priced season
 * (the pairs carry no stored raw value); a player the points lack keeps the edge rule. Pure; the points seasons are
 * scored once per read (leaguePoints.pointsSeasonsOnRead).
 */
export function poolPriced(pairs: readonly (readonly [string, number])[], season: number, pricing: FrankLeaguePricing): Map<string, number> {
  const read = dollarPoints(pricing);
  if (pricing.kind !== "league" || (!read && pricing.season !== season)) return new Map(pairs);
  const priced = pricing.season === season;
  const edgeRule = (id: string, d: number): number => {
    if (!priced) return d;
    const e = pricing.edges.get(id) ?? 0, b = pricing.below?.get(id) ?? 0;
    return e || b ? pricedSeasonDollars(d, e, b) : d;
  };
  if (!read) return new Map(pairs.map(([id, d]) => [id, edgeRule(id, d)] as [string, number]));
  const rate = read.context.dollarsPerPoint;
  const inPoints = pointsSeasonsOnRead(read, season);
  return new Map(pairs.map(([id, d]) => {
    const s = inPoints.get(id);
    return [id, s ? pointsSeasonDollars(s, rate, priced ? pricing.below?.get(id) ?? 0 : 0).dollars : edgeRule(id, d)] as [string, number];
  }));
}

/**
 * One season's dollars for every player in Frank's set, by player, in the league's settings (poolPriced); empty without
 * the projections table. Outside a points league read in dollars, a season other than the one the edges were priced
 * for keeps Frank's dollars (no pActive is read for the whole pool).
 */
export async function frankSeasonPool(db: HostedDb, season: number, pricing: FrankLeaguePricing): Promise<Map<string, number>> {
  if (!(await tableExists(db, "player_projections"))) return new Map();
  const pairs = await loadSevenYearSeasonDollarPairs(season, db).catch((err) => { console.warn("[leagueFrank] the projected season dollars unavailable:", err?.message ?? err); return [] as [string, number][]; });
  return poolPriced(pairs, season, pricing);
}
