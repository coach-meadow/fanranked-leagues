import { siteName } from "../../league-site/identity";
/**
 * Win Lines: the category totals that win. Pure; the I/O is
 * server/hosted/winLines.ts.
 *
 * Head to head: a week's total wins a category when it beats the other side's, so the total that wins p of all weeks
 * is the p quantile of every team's finished-week totals (the low quantile for a lower-is-better category). Lines come
 * from FanRanked leagues like this one, closest first (sampleTiers). Your pace stretches a count to the week's end at
 * the daily rate so far; a rate stays where it is.
 *
 * Roto: the 50th, 70th and 90th percentile team totals in leagues like this one today, so the lines are already
 * scaled to the date.
 */

import { isPointsFormat } from "./scoringFormats";
import { beforeDraftState } from "./leaguePage";
import { possessive } from "../words";

/** Whether a League page offers Win Lines: a category league (head to head or roto) that has drafted. */
export function winLinesOffered(league: { state?: string | null; settings?: any }): boolean {
  return !isPointsFormat(String(league.settings?.scoring?.format ?? "h2h_categories")) && !beforeDraftState(league.state);
}

/** Head-to-head lines win half, three quarters and nine tenths of weeks; roto lines are the 50th, 70th and 90th percentile. */
export const H2H_LINE_SHARES = [0.5, 0.75, 0.9] as const;
export const ROTO_LINE_SHARES = [0.5, 0.7, 0.9] as const;
/** Fewer team totals than this and a tier is too thin to draw a line from. */
export const MIN_LINE_SAMPLES = 40;

/** The q quantile (0 to 1) of the values, linearly interpolated; null for no values. */
export function quantile(values: readonly number[], q: number): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const pos = Math.max(0, Math.min(1, q)) * (v.length - 1);
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

/** The total that beats `share` of these totals: the share quantile, or the 1 - share quantile when lower is better. */
export function lineAt(values: readonly number[], share: number, lowerIsBetter: boolean): number | null {
  return quantile(values, lowerIsBetter ? 1 - share : share);
}

/** One category's totals from a tier of leagues, closest to this league first. */
export interface SampleTier { basis: string; values: number[] }

/** The closest tier with enough totals, else none. */
export function pickTier(tiers: readonly SampleTier[], min = MIN_LINE_SAMPLES): SampleTier | null {
  return tiers.find((t) => t.values.length >= min) ?? null;
}

/** A count stretched to the window's end at the rate so far; a rate stays. */
export function paceOf(now: number | null, elapsedDays: number, totalDays: number, rate: boolean): number | null {
  if (now == null) return null;
  if (rate) return now;
  return elapsedDays > 0 ? (now * totalDays) / elapsedDays : now;
}

const better = (a: number, b: number, lowerIsBetter: boolean) => (lowerIsBetter ? a <= b + 1e-9 : a >= b - 1e-9);

/** Which line a value clears: the index of the highest line it reaches (0 to lines - 1), or -1 under the first. */
export function linesCleared(value: number | null, lines: readonly number[], lowerIsBetter: boolean): number {
  if (value == null) return -1;
  let out = -1;
  lines.forEach((l, i) => { if (better(value, l, lowerIsBetter)) out = i; });
  return out;
}

export interface WinLineRow {
  cat: string;
  lowerIsBetter: boolean;
  rate: boolean;
  /** The lines, in H2H_LINE_SHARES or ROTO_LINE_SHARES order. */
  lines: number[];
  now: number | null;
  pace: number | null;
  /** The other side's pace (head to head only). */
  oppPace: number | null;
  /** The highest line the pace clears (-1: under the first). */
  cleared: number;
  /** The track's ends: every line and mark fits with a margin. */
  lo: number;
  hi: number;
}

/** A row's track: from below the lowest mark to above the highest, with an eighth of the spread either side. */
export function trackRange(values: readonly (number | null)[]): { lo: number; hi: number } {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x));
  if (v.length === 0) return { lo: 0, hi: 1 };
  const min = Math.min(...v), max = Math.max(...v);
  const pad = (max - min) / 8 || Math.abs(max) / 8 || 1;
  return { lo: Math.max(0, min - pad), hi: max + pad };
}

/** Where a value sits along its row's track, 1 to 99 percent, better always to the right. */
export function trackPos(v: number, lo: number, hi: number, lowerIsBetter: boolean): number {
  const p = hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50;
  return Math.max(1, Math.min(99, lowerIsBetter ? 100 - p : p));
}

export function winLineRow(cat: string, lines: number[], now: number | null, pace: number | null, oppPace: number | null, opts: { lowerIsBetter: boolean; rate: boolean }): WinLineRow {
  return { cat, lowerIsBetter: opts.lowerIsBetter, rate: opts.rate, lines, now, pace, oppPace, cleared: linesCleared(pace, lines, opts.lowerIsBetter), ...trackRange([...lines, now, pace, oppPace]) };
}

export interface ClosestCall { cat: string; more: number; line: number; lineIndex: number }

/**
 * The closest call: the count category whose pace falls short of a line by the smallest share of the gap between the
 * lines, first among those under the first line, else under the second. `more` is how many more than today's total
 * reach that line by the window's end. Null when every count clears both.
 */
export function closestCall(rows: readonly WinLineRow[]): ClosestCall | null {
  for (const lineIndex of [0, 1]) {
    let best: { row: WinLineRow; short: number } | null = null;
    for (const r of rows) {
      if (r.rate || r.lowerIsBetter || r.now == null || r.pace == null || r.lines.length <= lineIndex) continue;
      const line = r.lines[lineIndex];
      if (r.pace >= line) continue;
      const spread = Math.abs((r.lines[r.lines.length - 1] ?? line) - (r.lines[0] ?? line)) || Math.max(1, Math.abs(line));
      const short = (line - r.pace) / spread;
      if (!best || short < best.short) best = { row: r, short };
    }
    if (best) {
      const line = best.row.lines[lineIndex];
      return { cat: best.row.cat, more: Math.max(1, Math.ceil(line - best.row.now! - 1e-9)), line, lineIndex };
    }
  }
  return null;
}

/** How many rows' pace clears a given line. */
export const clearingCount = (rows: readonly WinLineRow[], lineIndex: number): number => rows.filter((r) => r.cleared >= lineIndex).length;

// ── The words the Win Lines module prints (moved from client WinLines.tsx, Nov 15 2026, so the app reads them) ──

/** What a head-to-head line's share means, in the lead sentence. */
export const WIN_LINE_SHARE_WORDS: Record<number, string> = { 50: "half of all weeks", 75: "three quarters of weeks", 90: "nine weeks in ten" };
const longWeekday = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
/** How a row's chip reads: no total yet, under the first line, clearing only the first, or clearing the middle line or more. */
export type WinLineTone = "none" | "under" | "first" | "clear";
/**
 * The line a status chip names: the highest the pace clears, or under the first. `compact`: the phone's narrow version,
 * which drops the last word so the chip stays on one line.
 */
export function winLineStatus(r: Pick<WinLineRow, "pace" | "cleared">, shares: readonly number[], roto: boolean, compact: boolean): { text: string; tone: WinLineTone } {
  if (r.pace == null) return { text: "No Total Yet", tone: "none" };
  if (r.cleared < 0) return { text: roto ? `Under ${shares[0]}th${compact ? "" : " Percentile"}` : `Under ${shares[0]}%${compact ? "" : " Line"}`, tone: "under" };
  const s = shares[r.cleared];
  return { text: roto ? `Above ${s}th${compact ? "" : " Percentile"}` : `Clears ${s}%${compact ? "" : " Line"}`, tone: r.cleared >= 1 ? "clear" : "first" };
}

const lineWord = (share: number, roto: boolean) => (roto ? `${share}th` : `${share}%`);
/** The line a row clears in a word, for a narrow column: "90%", "Under 50%", roto "90th". */
export function winLineShort(r: Pick<WinLineRow, "pace" | "cleared">, shares: readonly number[], roto: boolean): string {
  if (r.pace == null) return "No Total";
  return r.cleared < 0 ? `Under ${lineWord(shares[0], roto)}` : lineWord(shares[r.cleared], roto);
}
/** "10 of 18 categories clear the 75% line" (roto: the 70th percentile line). */
export const winLinesClearText = (rows: readonly WinLineRow[], shares: readonly number[], roto: boolean): string =>
  `${clearingCount(rows, 1)} of ${rows.length} categories clear the ${lineWord(shares[1], roto)}${roto ? " percentile" : ""} line`;
/** One side's count: "5 of 9 clear 75%". */
export const winLinesHalfText = (rows: readonly WinLineRow[], shares: readonly number[], roto: boolean): string =>
  `${clearingCount(rows, 1)} of ${rows.length} clear ${lineWord(shares[1], roto)}`;

/** What the lead sentence reads from a Win Lines read. */
export interface WinLinesWords {
  kind: "h2h" | "roto" | "none";
  shares: readonly number[];
  rows: readonly unknown[];
  clearing: number;
  closest: ClosestCall | null;
  week: { week: number; endsOn: string; day: number; days: number } | null;
  basis: string | null;
  samples: number;
}

/** The lead: how many categories clear the middle line, then the closest call, each category named by `name`. */
export function winLinesLead(data: WinLinesWords, name: (cat: string) => string): string {
  const closest = winLinesClosest(data, name);
  return `${winLinesClearing(data)}${closest ? ` ${closest}` : ""}`;
}

/** How many categories the pace clears the middle line in, as a sentence. */
function winLinesClearing(data: WinLinesWords): string {
  const roto = data.kind === "roto";
  const mid = data.shares[1];
  return roto
    ? `You clear the ${mid}th percentile line in ${data.clearing} of ${data.rows.length} categories today.`
    : `You're on pace to clear the ${mid}% line in ${data.clearing} of ${data.rows.length} categories.`;
}

/** The closest call as a sentence, or null with none. */
export function winLinesClosest(data: WinLinesWords, name: (cat: string) => string): string | null {
  const roto = data.kind === "roto";
  const c = data.closest;
  if (!c) return null;
  const share = data.shares[c.lineIndex];
  const reach = roto ? `reaches the ${share}th percentile line` : `by ${longWeekday(data.week!.endsOn)} reaches the line that wins ${WIN_LINE_SHARE_WORDS[share] ?? `${share}% of weeks`}`;
  return `Your closest call is ${name(c.cat)}: ${c.more} more ${reach}.`;
}

/** The head-to-head week line over the module: "Week 15 · Day 3 of 7". */
export const winLinesWeekLine = (week: { week: number; day: number; days: number }): string => `Week ${week.week} · Day ${Math.max(1, week.day)} of ${week.days}`;

/** The legend's marks: the three lines' bands, the team's pace (or today's total in roto) and the opponent's pace. */
export type WinLineMark = "line0" | "line1" | "line2" | "you" | "opponent";
export function winLinesLegend(kind: "h2h" | "roto" | "none", shares: readonly number[], opponentName: string | null): { mark: WinLineMark; label: string }[] {
  const roto = kind === "roto";
  return [
    { mark: "line0", label: roto ? `${shares[0]}th Percentile` : `Wins ${shares[0]}% of Weeks` },
    { mark: "line1", label: roto ? `${shares[1]}th` : `${shares[1]}%` },
    { mark: "line2", label: roto ? `${shares[2]}th` : `${shares[2]}%` },
    { mark: "you", label: roto ? "You Today" : "Your Pace" },
    ...(opponentName ? [{ mark: "opponent" as const, label: `${possessive(opponentName)} Pace` }] : []),
  ];
}

/** Where the lines come from and how to read them, ready to print under the module. */
export function winLinesFoot(data: Pick<WinLinesWords, "kind" | "basis" | "samples">): string {
  return data.kind === "roto"
    ? `Lines come from ${data.samples.toLocaleString("en-US")} team totals today in ${data.basis} on ${siteName()}. Better is always to the right.`
    : `Lines come from ${data.samples.toLocaleString("en-US")} finished team weeks in ${data.basis} on ${siteName()}. Pace is today's total stretched to the week's end at the same daily rate; a rate stat stays where it is. Better is always to the right.`;
}
