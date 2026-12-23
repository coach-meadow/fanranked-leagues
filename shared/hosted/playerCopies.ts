/**
 * Copies of each player, the pure rules: which league settings cannot run more than one copy of a
 * player. server/hosted/playerCopies.ts adds the checks that need the database (draft state, current rosters,
 * migration 0090); the setup wizard shows these on the Rosters step before the league exists.
 */
import { resolveCopies } from "./playerPool";
import { hostedCapConfig } from "./contracts";
import { resolveKeeperSettings } from "./keeperCost";

export const COPIES_WITH_CAP = "Copies of Each Player does not work with a salary cap yet: a contract has one owner. Turn the cap off or keep one copy.";
export const COPIES_WITH_KEEPER_COST = "Copies of Each Player does not work with keeper costs yet: the keeper ledger holds one cost per player. Set the keeper cost to none or keep one copy.";
export const AUCTION_NEEDS_ONE_COPY = "An auction draft works with one copy of each player. Use a snake draft, or set Copies of Each Player to 1.";
/**
 * Until migration 0090 is in prod, a league holds one copy of each player (W031). The League Settings save says
 * COPIES_NOT_OPEN; a new league (the wizard and the create route) says COPIES_NOT_OPEN_CREATE, which tells the
 * commissioner what to change. Neither names the migration.
 */
export const COPIES_NOT_OPEN = "Copies of Each Player above 1 is not open yet, so the league stays at one copy for now.";
export const COPIES_NOT_OPEN_CREATE = "Copies of Each Player above 1 is not open yet. Set it to 1 to create the league.";

/**
 * Why these settings cannot carry more than one copy of a player, or null: a salary cap (a contract has one owner),
 * a keeper cost model (the keeper ledger holds one cost per player), or, when `auctionDraft`, an auction (it sells
 * each player once).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- league settings are untyped jsonb
export function copiesConflict(settings: any, opts: { auctionDraft?: boolean } = {}): string | null {
  if (resolveCopies(settings) <= 1) return null;
  if (hostedCapConfig(settings)) return COPIES_WITH_CAP;
  const keepers = resolveKeeperSettings(settings);
  if (keepers.count > 0 && (keepers.cost.model !== "none" || keepers.costType === "salary")) return COPIES_WITH_KEEPER_COST;
  if (opts.auctionDraft) return AUCTION_NEEDS_ONE_COPY;
  return null;
}
