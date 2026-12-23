/**
 * The columns each cell view on the Team tab draws, by side, from the league's categories (Team Page Views, moved out
 * of the client registry teamViews.ts with no change, Nov 6 2026, so the website and the app name them once). A view's
 * cells are keyed by these keys (shared/hosted/teamViewCells.ts and the view's own module). Pure.
 */
import { statShort, type ScoringContext } from "./scoringFormats";
import { DAY_SHORT, isoWeekday } from "./etTime";
import { CELL_KEY, type TeamCellView } from "./teamViewCells";
import { FORM_KEY, TREND_METRICS } from "./teamViewTrends";
import { SCHEDULE_AVG, SCHEDULE_GAMES, dayKey, scheduleDays } from "./teamViewSchedule";
import { STATCAST_COLUMNS } from "./teamViewStatcast";
import { BOARD_KEY } from "./teamViewBoard";
import { OWN_KEY } from "./teamViewOwnership";

/** How a cell view's cell prints. */
export type ViewCellKind = "count" | "age" | "stat" | "perGame" | "z" | "zTotal" | "pointsMargin" | "rank"
  | "text" | "avg3" | "pct1" | "pts" | "trend" | "spark" | "sched" | "rating"
  // Wave C: Statcast's value or percentile over its bar; Board's move and dollars; Ownership's shares.
  | "statcast" | "move" | "dollars" | "shareWhole" | "share" | "shareMove";
export interface ViewColumn {
  key: string; label: string; kind: ViewCellKind;
  /** Grid columns the cell spans (Trends' Recent Form takes two). */
  span?: number;
  /** Places a Trends metric prints to. */
  digits?: number;
  /** Centered rather than right-aligned (a sparkline, a schedule day). */
  center?: boolean;
  /** A width of its own on the desktop grid, in px, where the text is wider than a number (Board's Source Range,
   *  "204 to 509"); the other columns share what is left.
   */
  w?: number;
}

/** `date` is the day on view (Schedule's seven days count from it); `sctx` names a league's own custom categories. */
export interface ColumnContext { date: string; sctx?: ScoringContext | null }
type Columns = (side: "H" | "P", cats: readonly string[], points: boolean, ctx?: ColumnContext) => ViewColumn[];

const uniq = (cats: readonly string[]): string[] => Array.from(new Set(cats));
/** One column per category, each key once. */
const catColumns = (cats: readonly string[], kind: ViewCellKind, ctx?: ColumnContext): ViewColumn[] => uniq(cats).map((c) => ({ key: c, label: statShort(c, ctx?.sctx), kind }));

/** "Mon 9/14". */
const dayLabel = (iso: string) => `${DAY_SHORT[isoWeekday(iso)]} ${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

export const TEAM_CELL_COLUMNS: Record<TeamCellView, Columns> = {
  // G (G/GS for pitchers), then PA or IP per game unless the league already scores it, the categories, and points.
  pergame: (side, cats, points, ctx) => {
    const lead: ViewColumn[] = side === "H"
      ? (cats.includes(CELL_KEY.pa) ? [] : [{ key: CELL_KEY.pa, label: "PA", kind: "perGame" }])
      : (cats.includes(CELL_KEY.ip) ? [] : [{ key: CELL_KEY.ip, label: "IP", kind: "perGame" }]);
    return [
      { key: CELL_KEY.games, label: side === "P" ? "G/GS" : "G", kind: "count" },
      ...lead,
      ...catColumns(cats, "perGame", ctx),
      ...(points ? [{ key: CELL_KEY.points, label: "Pts", kind: "perGame" } as ViewColumn] : []),
    ];
  },
  z: (_side, cats, points, ctx) => (points
    ? [{ key: CELL_KEY.points, label: "Pts vs Avg", kind: "pointsMargin" }]
    : [...catColumns(cats, "z", ctx), { key: CELL_KEY.total, label: "Total", kind: "zTotal" }]),
  ranks: (_side, cats, _points, ctx) => [{ key: CELL_KEY.overall, label: "Overall", kind: "rank" }, ...catColumns(cats, "rank", ctx)],
  // The league's own categories after PA and H/AB (batters faced and innings for pitchers). A category
  // a lead already shows is not repeated (a league that scores TBF drew two TBF columns under one key, Dec 9 2026).
  splits: (side, cats, _points, ctx) => (side === "H"
    ? [{ key: "PA", label: "PA", kind: "count" } as ViewColumn, { key: "HAB", label: "H/AB", kind: "text" } as ViewColumn, ...catColumns(uniq(cats).filter((c) => c !== "PA"), "stat", ctx)]
    : [{ key: "TBF", label: "Batters", kind: "count" } as ViewColumn, { key: "IP", label: "IP", kind: "stat" } as ViewColumn, ...catColumns(uniq(cats).filter((c) => c !== "IP" && c !== "TBF"), "stat", ctx)]),
  trends: (side, _cats, points) => [
    { key: FORM_KEY, label: "Recent Form", kind: "spark", span: 2, center: true },
    ...TREND_METRICS[side].map((m): ViewColumn => ({ key: m.key, label: m.label, kind: "trend", digits: m.digits })),
    ...(points ? [{ key: CELL_KEY.points, label: "Pts", kind: "pts" } as ViewColumn] : []),
  ],
  sched: (_side, _cats, _points, ctx) => [
    ...(ctx ? scheduleDays(ctx.date) : Array.from({ length: 7 }, () => "")).map((d, i): ViewColumn => ({ key: dayKey(i), label: d ? dayLabel(d) : "", kind: "sched", center: true })),
    { key: SCHEDULE_GAMES, label: "Games", kind: "text" },
    { key: SCHEDULE_AVG, label: "Avg", kind: "rating" },
  ],
  statcast: (side) => STATCAST_COLUMNS[side].map((c) => ({ key: c.key, label: c.label, kind: "statcast" as const })),
  board: () => [
    { key: BOARD_KEY.board, label: "Board", kind: "rank" },
    { key: BOARD_KEY.dynasty, label: "Dynasty", kind: "rank" },
    { key: BOARD_KEY.redraft, label: "Redraft", kind: "rank" },
    { key: BOARD_KEY.move, label: "30-Day Move", kind: "move" },
    { key: BOARD_KEY.range, label: "Source Range", kind: "text", w: 80 },
    { key: BOARD_KEY.earned, label: "$ Earned", kind: "dollars" },
    { key: BOARD_KEY.age, label: "Age", kind: "age" },
  ],
  own: () => [
    { key: OWN_KEY.yahoo, label: "Yahoo", kind: "shareWhole" },
    { key: OWN_KEY.espn, label: "ESPN", kind: "share" },
    { key: OWN_KEY.fantrax, label: "Fantrax", kind: "shareWhole" },
    { key: OWN_KEY.average, label: "Average", kind: "share" },
    { key: OWN_KEY.move7, label: "7-Day Change", kind: "shareMove" },
    { key: OWN_KEY.move30, label: "30-Day Change", kind: "shareMove" },
    { key: OWN_KEY.started, label: "Started", kind: "share" },
  ],
};
