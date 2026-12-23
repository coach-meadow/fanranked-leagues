/**
 * The desktop Team tab's cell views: views whose
 * table columns are not the scored line. team-day answers `view=<key>` with a cell per column on each roster row (and
 * a totals line where the view has a Total row); the client registry (client/src/pages/hosted/fun/teamViews.ts)
 * names the columns and how each kind of cell prints. The arithmetic is here and on the server, never in React.
 *
 *  - Per Game: hitters per game played; a starter per start, a reliever per appearance. Counts per game, rates as
 *    they stand.
 *  - Z-Scores: each category's z-score against the average rostered player and their Total (the Player Values pass,
 *    server/hosted/playerValues.ts categoryZ); a points league's points above that player.
 *  - Ranks: rank among every MLB player in the window per category, Overall by the Z-Score total (points in a points
 *    league). A player under the window's sample gate is not ranked.
 *
 * A later view (Trends, Schedule, Splits, Statcast, Board, Ownership) is one more key here, one more server module
 * that fills its cells, and one more registry entry. Pure.
 *
 *  - Statcast, Board and Ownership: their own pure rules in teamViewStatcast.ts,
 *    teamViewBoard.ts and teamViewOwnership.ts beside this file.
 */
import { isLowerBetter, knownCategoryValue, type ScoringContext, type StatLine } from "./scoringFormats";
import { isRateCategory } from "./rules";
import type { TeamDayRange } from "./teamDayRange";
import { cents } from "./money";

export type TeamCellView =
  | "pergame" | "z" | "ranks"
  // Wave B: Trends, Splits, Schedule.
  | "trends" | "splits" | "sched"
  // Wave C: Statcast (teamViewStatcast.ts), Board (teamViewBoard.ts), Ownership (teamViewOwnership.ts).
  | "statcast" | "board" | "own";
export const TEAM_CELL_VIEWS: readonly TeamCellView[] = ["pergame", "z", "ranks",
  "trends", "splits", "sched",
  "statcast", "board", "own"];

/** The view a team-day request asks for, or null (the scored line, as before). An unknown key is no view. */
export function parseTeamCellView(v: unknown): TeamCellView | null {
  return (TEAM_CELL_VIEWS as readonly unknown[]).includes(v) ? (v as TeamCellView) : null;
}

/** The columns a cell view adds beside the league's categories, keyed the way the cells are. */
export const CELL_KEY = {
  /** Per Game: games played, or a pitcher's starts or appearances (whichever he is divided by). */
  games: "G",
  pa: "PA",
  ip: "IP",
  /** Per Game: points per game. Z-Scores: points above the average rostered player. */
  points: "PTS",
  /** Z-Scores: the categories' z-scores added up. */
  total: "TOTAL",
  /** Ranks: Overall. */
  overall: "OVR",
} as const;

/**
 * One cell: a number, a short text (Board's Source Range), or a view's own shape (a Trends sparkline, a Schedule day),
 * which only that view's cell kind reads. Null is no value: a dash.
 */
export type CellValue = number | string | null | readonly unknown[] | { readonly [k: string]: unknown };

/** One row's cells (or a side's Total row), by column key. */
export type ViewCells = Record<string, CellValue>;

/**
 * The view's own choice beside the range, as team-day's `opt=` carries it (Splits: vl, vr, h, a; Schedule:
 * opponents or ratings; Statcast: values or percentiles). Short lowercase words only; anything else is none.
 */
export function parseTeamCellOpt(v: unknown): string | null {
  return typeof v === "string" && /^[a-z0-9]{1,16}$/.test(v) ? v : null;
}

/**
 * The ranges a cell view answers; any other range shows the scored line. Per Game: every range but the day (a past
 * season too). Z-Scores and Ranks: a stats window or the season (the pool is every MLB player over those days).
 * Statcast, Board and Ownership: the chosen day.
 */
export function cellViewAnswers(view: TeamCellView, range: TeamDayRange): boolean {
  switch (view) {
    case "pergame": return range.kind === "past" || (range.kind === "stats" && range.span !== 1);
    case "z":
    case "ranks": return range.kind === "stats" && range.span !== 1;
    // Trends: a 7, 14 or 30-day window against the season (wave B).
    case "trends": return range.kind === "stats" && typeof range.span === "number" && range.span > 1;
    // Splits and Schedule read the season and the week ahead; the strip and the rows keep the chosen day.
    case "splits":
    case "sched":
    // Wave C: the chosen day: the season's Statcast line to date, the board and the shares as they stand.
    case "statcast":
    case "board":
    case "own": return range.kind === "stats" && range.span === 1;
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Plate appearances: the line's own or its parts (AB, walks, hit by pitch, sacrifices), whichever is more. A range
 * can state fewer than its parts add up to: the league stat ledger carries PA for Aug 21 to 27 2026 only, so a Last 14
 * Days line summed from it held about half its plate appearances.
 */
export function plateAppearances(line: StatLine): number {
  const parts = num(line.AB) + num(line.BB) + num(line.HBP) + num(line.SF) + num(line.SAC);
  return line.PA != null && Number.isFinite(line.PA) ? Math.max(line.PA, parts) : parts;
}

/**
 * What Per Game divides a line by. Hitters: his
 * games played. Pitchers: his starts when most of his outings were starts, else his appearances (the line's own G_P
 * when it states it, else the games the range counted).
 */
export function perGameUnit(line: StatLine, games: number, pitcher: boolean): { n: number; starts: boolean } {
  if (!pitcher) return { n: Math.max(0, games), starts: false };
  const apps = line.G_P != null && Number.isFinite(line.G_P) ? Math.max(line.G_P, 0) : Math.max(0, games);
  const gs = num(line.GS);
  return gs > 0 && gs * 2 >= apps ? { n: gs, starts: true } : { n: apps, starts: false };
}

/**
 * One row's Per Game cells: G (or starts), PA or IP per game, each category per game (a rate as it stands, as the
 * Stats view prints it: `stated` wins, as on the row), and points per game in a points league. Null with no games in the range.
 */
export function perGameCells(
  line: StatLine,
  games: number,
  pitcher: boolean,
  cats: readonly string[],
  opts: { ctx?: ScoringContext | null; stated?: Record<string, number>; points?: number | null; unknown?: readonly string[] } = {},
): ViewCells | null {
  const { n } = perGameUnit(line, games, pitcher);
  if (!(n > 0)) return null;
  const out: ViewCells = { [CELL_KEY.games]: n };
  if (pitcher) out[CELL_KEY.ip] = cents(num(line.OUTS) / 3 / n);
  else out[CELL_KEY.pa] = cents(plateAppearances(line) / n);
  // A category reading a stat the line does not state (a projection's blown saves) is blank, as on the Stats view.
  const unknown = new Set(opts.unknown ?? []);
  for (const c of cats) {
    if (isRateCategory(c, opts.ctx)) { out[c] = opts.stated?.[c] ?? knownCategoryValue(c, line, unknown, opts.ctx); continue; }
    const v = knownCategoryValue(c, line, unknown, opts.ctx);
    out[c] = v == null ? null : cents(v / n);
  }
  if (opts.points != null) out[CELL_KEY.points] = cents(opts.points / n);
  return out;
}

/**
 * Standard competition ranks (1, 2, 2, 4), best first by the category's direction. Players without a value are left
 * out (not ranked).
 */
export function rankBy(values: ReadonlyMap<string, number | null>, lowerBetter: boolean): Map<string, number> {
  const list = Array.from(values).filter((e): e is [string, number] => e[1] != null && !Number.isNaN(e[1]));
  list.sort((a, b) => (lowerBetter ? a[1] - b[1] : b[1] - a[1]));
  const out = new Map<string, number>();
  list.forEach(([id, v], i) => out.set(id, i > 0 && v === list[i - 1][1] ? out.get(list[i - 1][0])! : i + 1));
  return out;
}

/** The categories a lower value ranks first in, by the league's own direction. */
export const ranksLowFirst = (cat: string, ctx?: ScoringContext | null) => isLowerBetter(cat, ctx);

/** A Total row: each key added up over the rows that count (the Z-Scores starters), to the hundredth. Null when no row has the key. */
export function sumCells(rows: readonly (ViewCells | null | undefined)[], keys: readonly string[]): ViewCells {
  const out: ViewCells = {};
  for (const k of keys) {
    const vals = rows.map((r) => r?.[k]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    out[k] = vals.length ? cents(vals.reduce((a, v) => a + v, 0)) : null;
  }
  return out;
}

/** A z-score or a points margin as the cells carry it: to the hundredth. */
export const zCell = (v: number | null | undefined): number | null => (v == null || !Number.isFinite(v) ? null : cents(v));
