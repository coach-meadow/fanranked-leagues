/**
 * Adds in a trade: a team sends some of its season's adds (rules.transactions.seasonLimit) to another team, where the
 * commissioner turned Trade Adds on (settings.trades.tradeAdds). An executed trade is the only record: a team's limit is
 * the league's, plus what it got, less what it sent, so reversing the trade gives the adds back by itself. The reads are
 * server/hosted/tradedAdds.ts.
 */
import { fieldAt } from "./jsonRead";
import { resolveRules, type SavedRules } from "./rules";

/** The league's Adds per Season; 0 means no limit. */
export const seasonAddLimit = (settings: unknown): number => resolveRules(fieldAt(settings, "rules") as SavedRules | undefined).transactions.seasonLimit;

/** Adds trade here: the league limits them by the season, and the commissioner turned it on. */
export const tradeAddsOn = (settings: unknown): boolean => fieldAt(settings, "trades", "tradeAdds") === true && seasonAddLimit(settings) > 0;

type AddsAsset = { kind: string; from: string; to: string; amount?: number | null; season?: number | null };

/** What trades did to one team's adds for a season: what it got less what it sent. */
export function netTradedAdds(assets: readonly AddsAsset[], franchiseId: string, season: number): number {
  let net = 0;
  for (const a of assets) {
    if (a.kind !== "adds" || Number(a.season) !== season) continue;
    if (a.to === franchiseId) net += Number(a.amount ?? 0);
    if (a.from === franchiseId) net -= Number(a.amount ?? 0);
  }
  return net;
}

/** "1 add", "12 adds". */
export const addsText = (n: number): string => `${n} ${n === 1 ? "add" : "adds"}`;
