/**
 * Team totals on the My Team page: the pure rules behind the team-day totals row, so the route only
 * hands over plain data (AGENTS.md invariant 3).
 *
 * The totals count what scoring counts: each day's starters (the seat scoring reads that day: the day's snapshot,
 * best ball's pick, nobody on a zero-lineup day), from the league stat ledger. A bench, IL or minors row keeps its
 * own line on the page, but never adds to the team total. A range of days (7, 15, 30, season) is the sum over each
 * day of that day's starters, never every player's whole range line, so a week of single days adds up to the range
 * and to the matchup score.
 *
 *  - starterRuns: each player's counted days folded into date runs, so the ledger read is one range per run.
 *  - splitCounted: the counted lines split into the hitters' side and the pitchers' side.
 *  - sideTotals: one side's totals row (category values, H/AB, IP, points, played, playing).
 *  - dayGameCounts: the starters' games that day, still to play, live and over (the categories matchup's Day view).
 *  - dayCategoryRows: two teams' day totals, category by category, with the side that takes each.
 *  - dayRowPoints, countedSideTotals, rowSideTotals, teamTotals: a row's points and the totals row from the rows or
 *    the ledger.
 */
import { categoryValue, categoryWinner, derivedStat, isPitcherStat, pointsScore, pointsScoreRaw, roundPoints, sumStatLines, type ScoringContext, type StatLine } from "./scoringFormats";
import { shiftIsoDay } from "./etTime";
import { isNonScoringSlot } from "./rosterSlots";
import { starterPoints } from "./pointsMatchup";

export interface CountedRun { playerId: string; from: string; to: string }

/**
 * Each player's counted days as runs of consecutive calendar days. `days` is the list of days that count (sorted or
 * not); `countedOn(day)` names the players who count that day. A day missing from `days` breaks a run, so a run never
 * covers a day that does not count.
 */
export function starterRuns(days: readonly string[], countedOn: (day: string) => readonly string[] | undefined): CountedRun[] {
  const sorted = Array.from(new Set(days)).sort();
  const open = new Map<string, CountedRun>();
  const out: CountedRun[] = [];
  for (const day of sorted) {
    const ids = new Set(countedOn(day) ?? []);
    for (const [pid, run] of Array.from(open.entries())) {
      if (!ids.has(pid) || shiftIsoDay(run.to, 1) !== day) { out.push(run); open.delete(pid); }
    }
    for (const pid of Array.from(ids)) {
      const run = open.get(pid);
      if (run) run.to = day;
      else open.set(pid, { playerId: pid, from: day, to: day });
    }
  }
  out.push(...Array.from(open.values()));
  return out.sort((a, b) => a.playerId.localeCompare(b.playerId) || a.from.localeCompare(b.from));
}

export interface CountedSide { line: StatLine; ids: string[] }

/** The counted lines (player id to his counted line) split by side. A player with no stat in them is left out. */
export function splitCounted(lines: Map<string, StatLine>, isPitcher: (playerId: string) => boolean): { hitters: CountedSide; pitchers: CountedSide } {
  const h: { line: StatLine; id: string }[] = [], p: { line: StatLine; id: string }[] = [];
  for (const [id, line] of Array.from(lines.entries())) {
    if (!line || Object.keys(line).length === 0) continue;
    (isPitcher(id) ? p : h).push({ line, id });
  }
  const side = (list: { line: StatLine; id: string }[]): CountedSide => ({ line: sumStatLines(list.map((x) => x.line)), ids: list.map((x) => x.id).sort() });
  return { hitters: side(h), pitchers: side(p) };
}

export interface SideTotals {
  [cat: string]: number | null;
  H: number;
  AB: number;
  IP: number | null;
  points: number | null;
  /** The same number as `points` (the matchup screen reads this name). */
  starterPoints: number | null;
  played: number;
  playing: number;
}

/**
 * One side's totals row: each category the league scores on that side, H and AB, IP, the side's points (null when
 * the day carries no fantasy points), how many starters played, and how many rostered players have a game.
 */
export function sideTotals(line: StatLine, cats: readonly string[], ctx: ScoringContext | null | undefined, opts: { points: number | null; played: number; playing: number }): SideTotals {
  return {
    ...Object.fromEntries(cats.map((c) => [c, derivedStat(c, line, ctx)])),
    H: line.H ?? 0,
    AB: line.AB ?? 0,
    IP: derivedStat("IP", line),
    points: opts.points,
    starterPoints: opts.points,
    played: opts.played,
    playing: opts.playing,
  };
}

/** Sum of two sides' points, to the cent, or null when either side carries none. */
export function bothSides(a: number | null, b: number | null): number | null {
  return a == null || b == null ? null : Math.round((a + b) * 100) / 100;
}

/** A team-day row's game, as the route sends it: `also` is a doubleheader's other game. */
export interface DayGame { status?: string | null; live?: boolean; final?: boolean; also?: DayGame | null }
export interface DayGameCounts {
  /** Games not over yet: still to start, or in progress. */
  left: number;
  live: number;
  final: number;
}

/** A team's games for the day as the matchup's Day view prints them: "4 left, 1 live", "Done", "None", or "-" before the day loads. */
export function dayGamesLine(g: DayGameCounts | null | undefined): string {
  return !g ? "-" : Number(g.left) === 0 ? (Number(g.final) > 0 ? "Done" : "None") : `${g.left} left${Number(g.live) > 0 ? `, ${g.live} live` : ""}`;
}

const OFF = /postpon|cancel|suspend/i;

/**
 * The day's games for the rows that count (the starters): each game a starter plays that day, a doubleheader's two
 * games counted apart. A postponed, cancelled or suspended game is not left to play. Two starters on the same MLB team
 * are two games for the fantasy team, since each adds to its line.
 */
export function dayGameCounts(rows: readonly { game?: DayGame | null }[]): DayGameCounts {
  const out: DayGameCounts = { left: 0, live: 0, final: 0 };
  const add = (g: DayGame) => {
    if (g.final) out.final++;
    else if (g.live) { out.live++; out.left++; }
    else if (!OFF.test(String(g.status ?? ""))) out.left++;
  };
  for (const r of rows) {
    if (!r.game) continue;
    add(r.game);
    if (r.game.also) add(r.game.also);
  }
  return out;
}

/**
 * One team's day totals as team-day sends them: the hitters' side and the pitchers' side, each keyed by category, and
 * `best`, the categories the team holds the best value there is in (bestRatioCats).
 */
export interface DayTotalsBySide { hitters?: Record<string, number | null | undefined> | null; pitchers?: Record<string, number | null | undefined> | null; best?: readonly string[] | null }

/**
 * The categories a line holds the best value there is in, with no rate to show: K/BB with strikeouts and no walks
 * (BB/K for hitters), categoryValue's +Infinity. The totals show no rate there (derivedStat), and Infinity cannot
 * travel in JSON, so the team-day payload lists them and the Day view compares on them (dayCategoryRows).
 */
export function bestRatioCats(line: StatLine, cats: readonly string[], ctx?: ScoringContext | null): string[] {
  return cats.filter((c) => categoryValue(c, line, ctx) === Infinity);
}
export interface DayCategoryRow { cat: string; a: number | null; b: number | null; lead: "a" | "b" | null }

/**
 * The day's category board (the categories matchup's Day view): each category's value for the two teams, read from
 * the side it belongs to, and the side that takes it on the day by the matchup's own rule (categoryWinner). A tie
 * leads nobody.
 */
export function dayCategoryRows(categories: readonly string[], a: DayTotalsBySide | null | undefined, b: DayTotalsBySide | null | undefined, ctx?: ScoringContext | null): DayCategoryRow[] {
  const val = (t: DayTotalsBySide | null | undefined, cat: string): number | null => {
    const v = (isPitcherStat(cat, ctx) ? t?.pitchers : t?.hitters)?.[cat];
    return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  // A side's best ratio (bestRatioCats) shows no rate but wins, as week scoring's categoryValue has it.
  const compared = (t: DayTotalsBySide | null | undefined, cat: string, v: number | null) => (t?.best?.includes(cat) ? Infinity : v);
  return categories.map((cat) => {
    const av = val(a, cat), bv = val(b, cat);
    const w = categoryWinner(cat, compared(a, cat, av), compared(b, cat, bv), ctx);
    return { cat, a: av, b: bv, lead: w === "tie" ? null : w };
  });
}

// Row points and the totals row (L23, Oct 11 2026: moved from the team-day route, results unchanged).

/** Does the league score fantasy points (a missing format reads as points)? */
export function scoresPoints(format: string | null | undefined): boolean {
  return (format ?? "points") === "points";
}

type DayRowOpts = { format: string | null | undefined; mlbOnly: boolean; multiplier: number };

/**
 * One team-day row's fantasy points: the line's points times the round multiplier, to the cent (rounded once, after
 * the multiplier: P3). Null when the league does not score points or the day is outside the scored days (mlbOnly:
 * the real MLB line, no fantasy points).
 */
export function dayRowPoints(line: StatLine, weights: Record<string, number>, ctx: ScoringContext | null | undefined, opts: DayRowOpts): number | null {
  return dayRowScore(line, weights, ctx, opts).points;
}

/**
 * A team-day row's shown points and the unrounded value the totals add up (P2): the totals row sums `rawPoints` and
 * rounds once, so the rows and the total agree as closely as rounding allows.
 */
export function dayRowScore(line: StatLine, weights: Record<string, number>, ctx: ScoringContext | null | undefined, opts: DayRowOpts): { points: number | null; rawPoints: number | null } {
  if (!scoresPoints(opts.format) || opts.mlbOnly) return { points: null, rawPoints: null };
  const raw = pointsScoreRaw(line, weights, ctx) * opts.multiplier;
  return { points: roundPoints(raw), rawPoints: raw };
}

/** The rows a page total adds up: the starters when the league scores starters only (by day), else every row. */
export function countingRows<T extends { slot?: string | null }>(rows: readonly T[], startersOnly: boolean): T[] {
  return startersOnly ? rows.filter((p) => !isNonScoringSlot(p.slot)) : [...rows];
}

/** How many of the rows have a game that day. */
export function playingCount(rows: readonly { game?: unknown }[]): number {
  return rows.filter((p) => p.game).length;
}

/** One side's totals from the league stat ledger's counted lines (a dynasty league that scores by day). */
export function countedSideTotals(side: CountedSide, cats: readonly string[], ctx: ScoringContext | null | undefined, opts: { format: string | null | undefined; weights: Record<string, number>; playing: number }): SideTotals {
  const points = scoresPoints(opts.format) ? pointsScore(side.line, opts.weights, ctx) : 0;
  return sideTotals(side.line, cats, ctx, { points, played: side.ids.length, playing: opts.playing });
}

export interface DayTotalRow { slot?: string | null; line: StatLine; points: number | null; /** Unrounded points (dayRowScore); the totals sum these when present. */ rawPoints?: number | null; played: boolean; game?: unknown }

/**
 * One side's totals from the page's own rows (every league but a by-day dynasty ledger): the counting rows' lines
 * summed, their starters' points (null on an mlbOnly day), how many of them played, and how many rows have a game.
 */
export function rowSideTotals(rows: readonly DayTotalRow[], cats: readonly string[], ctx: ScoringContext | null | undefined, opts: { startersOnly: boolean; mlbOnly: boolean }): SideTotals {
  const c = countingRows(rows, opts.startersOnly);
  return sideTotals(rowsLine(rows, opts.startersOnly), cats, ctx, { points: opts.mlbOnly ? null : starterPoints(c.map((p) => ({ points: p.rawPoints ?? p.points }))), played: c.filter((p) => p.played).length, playing: playingCount(rows) });
}

/** The line a page total adds up from its own rows (countingRows): rowSideTotals' line, and what bestRatioCats reads. */
export function rowsLine(rows: readonly { slot?: string | null; line: StatLine }[], startersOnly: boolean): StatLine {
  return sumStatLines(countingRows(rows, startersOnly).map((p) => p.line));
}

/** The team's totals: both sides, their summed points, and the categories it holds the best ratio in (bestRatioCats), when any. */
export function teamTotals(hitters: SideTotals, pitchers: SideTotals, best: readonly string[] = []): { hitters: SideTotals; pitchers: SideTotals; starterPoints: number | null; best?: string[] } {
  return { hitters, pitchers, starterPoints: bothSides(hitters.points, pitchers.points), ...(best.length ? { best: [...best] } : {}) };
}
