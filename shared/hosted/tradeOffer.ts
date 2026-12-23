/**
 * What a trade builder offers in a league beyond players: the trade table's Picks tab, + Swap Rights, + FAAB and
 * + Cap Space. One rule for the website's trade table (client/src/pages/hosted/fun/TradeTable.tsx) and the iPhone
 * app's trade builder (GET /api/app/v1/leagues/:id/trade-assets). Pure: it reads the owners' own rules, the waiver
 * mode (waivers.ts), the asset rules (trades.ts resolveAssetRules), the team cap (contracts.ts, capEnforcement.ts)
 * and the pick conditions (pickConditions.ts). Its own module because trades.ts cannot import pickConditions.ts,
 * which imports trades.ts.
 *
 * The engine (server/hosted/transactionEngine.ts validateAssets) refuses swap rights, cap space and pick conditions a
 * league does not allow, next season's FAAB where the league turned it off, and picks past its horizon. Two kinds it
 * takes that no builder offers: FAAB in a league whose waivers do not run on FAAB bids and cash
 *. The app's trade writes refuse those with unofferedAssetProblem; the website's own routes still
 * take them from a hand-made request.
 */
import { resolveWaiverSettings, usesFaab } from "./waivers";
import { resolveAssetRules, type ASSET_KINDS, type PickLeague } from "./trades";
import { hostedCapConfig } from "./contracts";
import { resolveEnforcement } from "./capEnforcement";
import { capLoansOn, contractModeOn, resolveContracts, retainedOn, waiverBidsFromCapRoom } from "./keeperSalaryCap";
import { allowedConditionKinds, type ConditionKind } from "./pickConditions";

export type TradeAssetKind = (typeof ASSET_KINDS)[number];

export interface TradeOffer {
  /** FAAB changes hands only in a league whose waivers run on FAAB bids. */
  faab: boolean;
  /** Next season's FAAB as well, unless the league turned it off (settings.trades.nextSeasonFaab). */
  nextSeasonFaab: boolean;
  /** Cap space, where the team cap is on and lets teams trade it (keepers.salaryCap, Oct 8 2026). */
  capSpace: boolean;
  /** How many seasons of cap space move, this one first (settings.trades.capSpaceSeasons, 1 to 5). */
  capSpaceSeasons: number;
  /** This season's cap space is a loan that ends with the season (cap loans, Sep 30 2026; a contract league's switch, step 2b). */
  capLoans: boolean;
  /**
   * Retained salary (a contract league with the switch on, step 2b): the most of a traded player's salary the sending team
   * may keep, and for how many seasons (null: the rest of his deal). Null where a traded salary moves with the player.
   */
  retained: { maxPct: number; maxSeasons: number | null } | null;
  /** Adds, this season's or next, where the season's adds are limited and the commissioner allows it (tradedAdds.ts). */
  adds: boolean;
  /** The pick conditions the league allows, swap rights included (X08). */
  conditions: ConditionKind[];
}

/** What this league's trade builder offers while it plays `seasonYear`. */
export function tradeOfferOf(league: PickLeague, seasonYear: number): TradeOffer {
  // Bids from cap room leave no waiver budget to trade (rules v2, Nov 17 2026; Dec 1 2026 for salary-cap leagues).
  const faab = usesFaab(resolveWaiverSettings(league.settings, "dynasty")) && !waiverBidsFromCapRoom(league.settings);
  const rules = resolveAssetRules(league.settings, seasonYear);
  return {
    faab,
    nextSeasonFaab: faab && rules.nextSeasonFaab,
    capSpace: hostedCapConfig(league.settings)?.tradeSpace === true,
    // A contract league's cap loans (step 2b) move this season's cap space only.
    capSpaceSeasons: capLoansOn(league.settings) ? 1 : rules.capSpaceSeasons,
    capLoans: resolveEnforcement(league.settings).capLoans,
    retained: retainedOn(league.settings) ? { maxPct: resolveContracts(league.settings).retained.maxPct, maxSeasons: resolveContracts(league.settings).retained.seasons || null } : null,
    adds: rules.adds,
    conditions: allowedConditionKinds(league),
  };
}

/** The seasons each money kind moves for while the league plays `seasonYear`: none where the league does not trade it. */
export function offerSeasons(offer: TradeOffer, seasonYear: number): { faab: number[]; capSpace: number[] } {
  return {
    faab: offer.faab ? [seasonYear, ...(offer.nextSeasonFaab ? [seasonYear + 1] : [])] : [],
    capSpace: offer.capSpace ? Array.from({ length: offer.capSpaceSeasons }, (_, i) => seasonYear + i) : [],
  };
}

/** The kinds a builder offers here, in the trade table's order: players and picks always, swap rights, FAAB, cap space and adds where the league allows them, and drops. Never cash. */
export function offeredKinds(offer: TradeOffer): TradeAssetKind[] {
  return [
    "player", "pick",
    ...(offer.conditions.includes("swap") ? ["swap" as const] : []),
    ...(offer.faab ? ["faab" as const] : []),
    ...(offer.capSpace ? ["cap_space" as const] : []),
    ...(offer.adds ? ["adds" as const] : []),
    "drop",
  ];
}

const NOT_OFFERED: Partial<Record<TradeAssetKind, string>> = {
  swap: "This league does not allow swap rights.",
  faab: "This league does not trade FAAB: its waivers do not run on FAAB bids.",
  cap_space: "This league does not trade cap space.",
  adds: "This league does not trade adds.",
  cash: "Trades in this league carry no cash.",
};

/** The refusal for the first asset of a kind this league's builder does not offer, or null. */
export function unofferedAssetProblem(offer: TradeOffer, assets: readonly { kind: string }[]): string | null {
  const kinds: readonly string[] = offeredKinds(offer);
  const bad = assets.find((a) => !kinds.includes(a.kind));
  return bad ? NOT_OFFERED[bad.kind as TradeAssetKind] ?? "This league does not trade that." : null;
}
