/**
 * One format per number kind across the dynasty shell (hardening plan 2.2).
 * Counts, points, innings, money, records, category scores, percentages,
 * ordinals and movement all print from here, so a stat reads the same on
 * every screen. AppShell re-exports them for the panels.
 * Money and ordinals live in shared/hosted (money.ts, ordinal.ts) so the server prints them the same way.
 */

import { fmtTenths as tenths, fmtWhole as whole } from "@shared/hosted/numberFormats";
import { playoffRoundLabel } from "@shared/hosted/bracket";

// Every count, total and points figure of 1,000 or more prints with its thousands comma.

/** A count with separators: 1,250. */
export const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");

/** Fantasy points to one decimal: 87.5, 1,234.5. */
export const fmtPts = (n: number) => tenths(n);

/** The roto points a category pays: whole when it is whole, the tenth a tie splits it to when not: 12, 5.5. */
export const fmtRotoPoints = (n: number) => (Number.isInteger(n) ? whole(n) : tenths(n));

/** Innings in thirds, a category value and a projected value (shared/hosted/numberFormats.ts, so the server prints them the same way). */
export { fmtIp, fmtProjStat, fmtProjWhole, fmtStat } from "@shared/hosted/numberFormats";

export { fmtMoney, fmtSurplus, fmtValue } from "@shared/hosted/money";

/** A season record (shared/hosted/numberFormats.ts, so the app's Lineup Grade prints a miss's records the same way). */
export { fmtRecord } from "@shared/hosted/numberFormats";

/** A winning percentage the standings way: .625, 1.000 (shared/hosted/numberFormats.ts, so a past season's standings print it the same way). */
export { fmtPct } from "@shared/hosted/numberFormats";

/** A category matchup from one side: that side's wins-losses-ties. */
export const fmtCatScore = (r: { wins?: number; losses?: number; ties?: number }, side: "a" | "b") =>
  side === "a" ? `${r.wins ?? 0}-${r.losses ?? 0}-${r.ties ?? 0}` : `${r.losses ?? 0}-${r.wins ?? 0}-${r.ties ?? 0}`;

/** The legends that sit under a list of records or category scores. */
export const RECORD_LEGEND = "Records read wins-losses-ties.";
export const SCORE_LEGEND = "Scores read wins-losses-ties.";
/** The one-win legends live with the season schedule's rules (shared/hosted/seasonSchedule.ts), which the app reads too. */
export { ONE_WIN_SCORE_LEGEND, ONE_WIN_GAME_LEGEND } from "@shared/hosted/seasonSchedule";

/** A category value or a points total as the past seasons, the matchup lines and the category targets print it. */
export { fmtCatValue } from "@shared/hosted/numberFormats";

/** Auction dollars to the tenth, the trade history's format: $12.7, -$3.1, $0.0. No separators. */
export const fmtDollarTenths = (x: number) => `${x < 0 ? "-" : ""}$${Math.abs(x).toFixed(1)}`;
/** A gain or loss in dollars to the tenth, its sign always shown: +$4.5, -$4.5, and $0.0 for anything that rounds to
 *  nothing (League History's nets, Oct 14 2026). */
export const fmtSignedDollarTenths = (x: number) => { const r = Math.round(x * 10) / 10; return `${r > 0 ? "+" : r < 0 ? "-" : ""}$${Math.abs(r).toFixed(1)}`; };

/** "Playoff Round 2": a playoff week's label, from the bracket's owner (shared/hosted/bracket.ts). */
export { playoffRoundLabel };

/** A past week's place in the playoffs: "Consolation", "Playoff Round 1" or "Playoffs"; null in the regular season. */
export function historyWeekStage(w: { playoff?: boolean | null; consolation?: boolean | null; round?: number | null }): string | null {
  if (!w.playoff) return null;
  return w.consolation ? "Consolation" : w.round ? playoffRoundLabel(w.round) : "Playoffs";
}

/** A past week's title: "Week 22", or "Week 23, Playoff Round 1", "Week 24, Consolation", "Week 25, Playoffs". */
export function historyWeekTitle(w: { week: number; playoff?: boolean | null; consolation?: boolean | null; round?: number | null }): string {
  const stage = historyWeekStage(w);
  return stage ? `Week ${w.week}, ${stage}` : `Week ${w.week}`;
}

export { ordinal } from "@shared/hosted/ordinal";

/** The one up/down pair. Standings movement, sort direction and power-rank moves all use it. */
export const UP = "▲";
export const DOWN = "▼";

/** Movement since last time: ▲2, ▼1, or `still` (nothing by default) when unchanged. */
export const fmtMove = (delta: number | null | undefined, still = "") =>
  delta == null || delta === 0 ? still : delta > 0 ? `${UP}${delta}` : `${DOWN}${-delta}`;

// ── Number inputs ────────────────────────────────────────────────────────────
// The parsing behind the settings screens' number box: whole numbers unless a box asks
// for decimals, a minus only where a box takes negatives, and the value committed when the box is left.

/**
 * What a number box keeps of the typed text: thousands commas and spaces dropped, then the longest prefix that is a
 * number the box takes ("2.5" keeps "2" in a whole-number box, "1e3" keeps "1", "1,000" reads "1000").
 */
export function numberText(raw: string, { decimals = 0, negative = false }: { decimals?: number; negative?: boolean } = {}): string {
  const text = String(raw).replace(/[,\s]/g, "");
  const shape = new RegExp(`^${negative ? "-?" : ""}\\d*${decimals > 0 ? `(?:\\.\\d{0,${decimals}})?` : ""}`);
  return shape.exec(text)?.[0] ?? "";
}

/**
 * The number a box commits for its text: an empty box (or a lone "-" or ".") commits `fallback`, else `min`; the
 * number is rounded to `decimals` places and held to `min` and `max` (`min` wins if the two cross).
 */
export function committedNumber(text: string, { min = 0, max, decimals = 0, fallback }: { min?: number; max?: number; decimals?: number; fallback?: number } = {}): number {
  const n = Number(text);
  if (!/\d/.test(text) || !Number.isFinite(n)) return fallback ?? min;
  const scale = 10 ** decimals;
  const rounded = Math.round(n * scale) / scale;
  return Math.max(min, max != null ? Math.min(max, rounded) : rounded);
}
