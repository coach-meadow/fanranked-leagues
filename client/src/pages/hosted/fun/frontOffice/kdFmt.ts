/**
 * The Front Office's money formats (moved from foParts and kdParts, which re-export them), in a module of their own
 * so a page that cannot load the Front Office's parts (the phone screens, their harness) prints the same figures.
 */
import { fmtMoney, fmtSurplus, fmtValue } from "@shared/hosted/money";

export interface FoFmt {
  /** A salary or a total: "$43", "$13.50", "-$4". */
  usd: (n: number | null | undefined) => string;
  /** A whole-dollar total. */
  usd0: (n: number | null | undefined) => string;
  /** Frank's value for one player, to the tenth. */
  fv: (n: number | null | undefined) => string;
  /** A change, with its sign: "+$10.50", "-$3", "$0". */
  signed: (n: number | null | undefined) => string;
  /** A signed figure to the tenth of a dollar, and one in whole dollars. */
  signedTenth: (n: number | null | undefined) => string;
  signed0: (n: number | null | undefined) => string;
}

/** The Front Office's number formats in the league's cap unit. Rounding here is for print only. */
export function foFmt(unit: string): FoFmt {
  const usd = (n: number | null | undefined) => (n == null ? "-" : fmtMoney(n, unit));
  const signed = (n: number | null | undefined) => {
    if (n == null) return "-";
    const a = Math.round(n * 100) / 100;
    return a === 0 ? fmtMoney(0, unit) : `${a > 0 ? "+" : "-"}${fmtMoney(Math.abs(a), unit)}`;
  };
  return {
    usd,
    usd0: (n) => (n == null ? "-" : fmtMoney(Math.round(n), unit)),
    fv: (n) => fmtValue(n, unit),
    signed,
    signedTenth: (n) => (n == null ? "-" : signed(Math.round(n * 10) / 10)),
    signed0: (n) => (n == null ? "-" : signed(Math.round(n))),
  };
}

export interface KdFmt extends FoFmt {
  /** A surplus, always with its sign and to the tenth: "+$34.5". */
  sur: (n: number | null | undefined) => string;
  /** An age or an average age, to the tenth. */
  age: (n: number | null | undefined) => string;
  /** The site's value for a pick: a number to the tenth, never dollars. */
  pick: (n: number | null | undefined) => string;
}

export function kdFmt(unit: string): KdFmt {
  return { ...foFmt(unit), sur: (n) => fmtSurplus(n, unit), age: (n) => (n == null ? "-" : n.toFixed(1)), pick: (n) => (n == null ? "-" : n.toFixed(1)) };
}

/** "'27": a season in a narrow column. */
export const yy = (season: number) => `'${String(season).slice(2)}`;

/** A figure as a share of the scale's end, 0 to 100, for a bar drawn to scale. */
export const share = (n: number | null | undefined, of: number) => (n == null || !(of > 0) ? 0 : Math.min(100, Math.max(0, (n / of) * 100)));

/** Where a figure sits on a dot strip, 0 to 100 from the least figure to the most (the middle when they are equal). */
export function stripScale(at: readonly number[]): (v: number) => number {
  const lo = Math.min(...at), hi = Math.max(...at);
  return (v) => (hi === lo ? 50 : Math.round(((v - lo) / (hi - lo)) * 1000) / 10);
}

const COUNT_WORD: Record<number, string> = { 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six", 7: "Seven" };
/** How many seasons the books hold, as a title says it: "Five". */
export const countWord = (n: number) => COUNT_WORD[n] ?? String(n);
/** "Five-Season" */
export const seasonsWord = (n: number) => `${countWord(n)}-Season`;
