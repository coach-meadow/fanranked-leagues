/**
 * A player's stored seasons lined up on a window of years, and a group of players added up over it, with the middle half of
 * outcomes. The trade calculator's Seven-Year Window and the Front Office's window both build on it; how the distances
 * combine is written down in ./tradeWindow.ts. Pure.
 */

/** Seasons in the window. */
export const WINDOW_YEARS = 7;

/** One asset's window: expected dollars by season with the middle half of outcomes around each. */
export interface WindowSeasons {
  /** Expected dollars, season by season. */
  d: number[];
  /** 25th percentile, never above `d`. */
  lo: number[];
  /** 75th percentile, never below `d`. */
  hi: number[];
}

/** A stored season as the store reads it (server/projections/sevenYearStore.ts SevenYearSeasonRow). */
export interface WindowSeasonRow {
  season: number;
  dollars: number | null;
  p25: number | null;
  p75: number | null;
}

export const zeros = (n: number) => Array.from({ length: n }, () => 0);

/**
 * A player's stored rows lined up on `seasons`. A missing season is $0. The stored range is clamped to bracket the
 * estimate: year one has no range of its own (one number that can sit off the estimate), so it reads as no range.
 */
export function windowFromRows(rows: readonly WindowSeasonRow[], seasons: readonly number[]): WindowSeasons {
  const by = new Map(rows.map((r) => [r.season, r]));
  const out: WindowSeasons = { d: [], lo: [], hi: [] };
  for (const s of seasons) {
    const r = by.get(s);
    const d = Math.max(0, r?.dollars ?? 0);
    out.d.push(d);
    out.lo.push(Math.max(0, Math.min(r?.p25 ?? d, d)));
    out.hi.push(Math.max(r?.p75 ?? d, d));
  }
  return out;
}

/** One side of the trade, season by season and added up. */
export interface SideWindow {
  /** Expected dollars each season. */
  mid: number[];
  /** The middle half of outcomes each season. */
  lo: number[];
  hi: number[];
  /** Running total through each season. */
  cum: number[];
  /** How far below / above the running total the middle half reaches. */
  cumDown: number[];
  cumUp: number[];
}

export function sideWindow(assets: readonly WindowSeasons[], years: number = WINDOW_YEARS): SideWindow {
  const mid = zeros(years);
  const down2 = zeros(years);
  const up2 = zeros(years);
  const cumDown2 = zeros(years);
  const cumUp2 = zeros(years);
  for (const a of assets) {
    let runDown = 0;
    let runUp = 0;
    for (let y = 0; y < years; y++) {
      const d = a.d[y] ?? 0;
      const dn = Math.max(0, d - (a.lo[y] ?? d));
      const up = Math.max(0, (a.hi[y] ?? d) - d);
      mid[y] += d;
      down2[y] += dn * dn;
      up2[y] += up * up;
      runDown += dn;
      runUp += up;
      cumDown2[y] += runDown * runDown;
      cumUp2[y] += runUp * runUp;
    }
  }
  return {
    mid,
    lo: mid.map((m, y) => Math.max(0, m - Math.sqrt(down2[y]))),
    hi: mid.map((m, y) => m + Math.sqrt(up2[y])),
    cum: cumulative(mid),
    cumDown: cumDown2.map(Math.sqrt),
    cumUp: cumUp2.map(Math.sqrt),
  };
}

/** Running total: out[i] = dollars[0] + ... + dollars[i]. */
export function cumulative(dollars: readonly number[]): number[] {
  const out: number[] = [];
  dollars.forEach((v, i) => out.push((out[i - 1] ?? 0) + v));
  return out;
}
