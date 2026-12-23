/**
 * Money on the hosted phone screens, the spec's one player format (tools/glib.mjs `usd`, `val`, `chg`): salaries, bids,
 * prices and dues in whole dollars ($26); FanRanked $ and Frank $ values to the tenth ($27.2); a change signed ("+$26.2",
 * "-$48.4"; drawn green or red by <Chg>, HostedKit.tsx). The words come from the hosted money owner
 * (shared/hosted/money.ts: fmtMoney, fmtValue, fmtSurplus), so a figure reads the same here as on every other screen.
 */
import { fmtMoney, fmtSurplus, fmtValue } from "@shared/hosted/money";

/** A salary, bid, price or due in whole dollars: $26, $1,250. A dash without a figure. */
export function usd(n: number | string | null | undefined, unit = "$"): string {
  const v = Number(n);
  if (n == null || n === "" || !Number.isFinite(v)) return "-";
  return fmtMoney(Math.round(v), unit);
}

/** A FanRanked $ or Frank $ value to the tenth: $27.2, $0.0. A dash without one. */
export const val = (n: number | null | undefined, unit = "$"): string => fmtValue(n, unit);

/** A change in dollars to the tenth, its sign always shown: +$26.2, -$48.4. A dash without one. */
export const chgText = (n: number | null | undefined, unit = "$"): string => fmtSurplus(n, unit);

/** Which color a change draws in: "up" (green) for zero and above, "dn" (red) below, as the spec's chg(). */
export const chgTone = (n: number): "up" | "dn" => (n >= 0 ? "up" : "dn");
