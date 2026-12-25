/**
 * What the Front Office's Free-Agent Market works out from a page it already holds: the price index on a round number, and
 * what the auction targets being tried cost. In a module of its own (the sums behind the page are frontOffice.ts, which
 * loads every contract rule with it), so the website reads these alone.
 */
import type { FoFreeAgent, FoTarget } from "./frontOfficeTypes";
import { cents, fmtMoney } from "./money";

/** The index on a round number, as the market prints it beside the percent: "A $10 Player Should Go for $6.84". */
export const priceIndexExample = (index: number, unit = "$"): string => `A ${fmtMoney(10, unit)} Player Should Go for ${fmtMoney(cents(10 * index), unit)}`;

/** The first-year salaries of the targets being tried: each signs at his projected price. */
export function targetsCost(freeAgents: readonly FoFreeAgent[], targets: readonly FoTarget[]): number {
  const price = new Map(freeAgents.map((p) => [p.playerId, p.price ?? 0]));
  return cents(targets.reduce((s, t) => s + (price.get(t.playerId) ?? 0), 0));
}
