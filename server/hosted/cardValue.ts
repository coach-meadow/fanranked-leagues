/**
 * The league player card's Value tab, Frank's half: one player's seven seasons in
 * the league's own settings and where each ranks. I/O only: the pricing is the league's (leagueFrankPricing for a hosted
 * league, syncFrankPricing for a synced one), the seasons and pools are server/hosted/leagueFrank.ts's, and the ranks,
 * total and shares are shared/hosted/cardValue.ts cardFrankReadOf. Where the league's settings cannot be read the
 * pricing is `unavailable`, Frank's standard dollars show and the read's basis says so.
 *
 * The Stats tab's next-season row (playerProfile.ts profileLines, "2027 Frank Proj") reads its value and rank from
 * playerCardFrankSeason here, so the two tabs say one figure for the same season.
 */
import { cardFrankReadOf, type CardFrankRead, type CardFrankSeason } from "@shared/hosted/cardValue";
import { frankBasisOf, frankSeasonPool, frankSeasonsFor } from "./leagueFrank";
import type { FrankLeaguePricing } from "./playerValues";
import type { HostedDb } from "./core/db";

/** The reads behind the card's Frank seasons, each its owner's (test seams). */
export const cardFrankDeps = { seasons: frankSeasonsFor, pool: frankSeasonPool };

/** Frank's seven seasons for one player on the league card, in the pricing given. */
export async function playerCardFrank(db: HostedDb, playerId: string, pricing: FrankLeaguePricing): Promise<CardFrankRead> {
  const basis = frankBasisOf(pricing);
  const rows = (await cardFrankDeps.seasons(db, [playerId], pricing)).get(playerId) ?? [];
  if (!rows.length) return { available: false, basis };
  const pools = new Map(await Promise.all(rows.map(async (r) => [r.season, await cardFrankDeps.pool(db, r.season, pricing)] as const)));
  return cardFrankReadOf(playerId, rows, pools, basis);
}

/**
 * One of his Frank seasons as the Value tab shows it (playerCardFrank's season: the same dollars, ranked among every
 * player in Frank's set priced the same way), reading only that season's pool; null where Frank has no such season for
 * him.
 */
export async function playerCardFrankSeason(db: HostedDb, playerId: string, season: number, pricing: FrankLeaguePricing): Promise<CardFrankSeason | null> {
  const rows = ((await cardFrankDeps.seasons(db, [playerId], pricing)).get(playerId) ?? []).filter((r) => r.season === season);
  if (!rows.length) return null;
  const read = cardFrankReadOf(playerId, rows, new Map([[season, await cardFrankDeps.pool(db, season, pricing)]]), frankBasisOf(pricing));
  return read.available ? read.seasons.find((s) => s.season === season) ?? null : null;
}
