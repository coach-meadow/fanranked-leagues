/**
 * Money as every hosted screen, email and card prints it (moved from
 * client/src/pages/hosted/fun/numbers.ts so the server prints money the same way).
 */

import { numberText } from "../textFormat";

const wholeBody = numberText("en-US");
const centsBody = numberText("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const oneDecimal = numberText("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Money with separators: $1,250, $12.50, -$5. The unit is the league's cap unit when it has one. */
export const fmtMoney = (n: number | string | null | undefined, unit = "$") => {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return `${unit}0`;
  const abs = Math.abs(v);
  const body = Number.isInteger(abs) ? wholeBody(abs) : centsBody(abs);
  return `${v < 0 ? "-" : ""}${unit}${body}`;
};

/** To the cent: money, and points kept to two places. */
export const cents = (n: number) => Math.round(n * 100) / 100;

/** To the tenth, where Frank's and Player Values dollars are stored. */
export const tenths = (n: number) => Math.round(n * 10) / 10;

const tenthsBody = (v: number) => oneDecimal(Math.abs(v));

/** Frank's and Player Values dollars print to the tenth ("$42.5", "$16.0", "$1,250.4"): estimates, not salaries. A dash without one. */
export function fmtValue(n: number | null | undefined, unit = "$"): string {
  if (n == null || !Number.isFinite(n)) return "-";
  const v = tenths(n);
  return `${v < 0 ? "-" : ""}${unit}${tenthsBody(v)}`;
}
/** A surplus always carries its sign: "+$34.5", "-$26.6". */
export function fmtSurplus(n: number | null | undefined, unit = "$"): string {
  if (n == null || !Number.isFinite(n)) return "-";
  const v = tenths(n);
  return `${v < 0 ? "-" : "+"}${unit}${tenthsBody(v)}`;
}
