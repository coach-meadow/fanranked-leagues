/**"the different views on your roster page (statcast/z-score/
 * etc) would be very helpful on the waiver wire as well"). The views, their periods, notes and columns are My Team's
 * (teamViews.ts, PLAYERS_VIEWS); each cell prints as it does on My Team (TeamViewCell, and Projections through the
 * roster row's own printers, rowLeadCell and rowStat). GET /fun/available-view answers the page of players on show
 * (server/hosted/fun/playersViews.ts); this only turns that answer into the board's columns. The server does the sums.
 */
import type { ReactNode } from "react";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { PLAYERS_PROJ_VIEW } from "@shared/hosted/playersViews";
import type { ViewCells } from "@shared/hosted/teamViewCells";
import type { BoardCol } from "./boardSource";
import { fmtProjStat, fmtPts } from "./numbers";
import { catsAfterLead } from "@shared/hosted/categoryOrder";
import { catLabel, LEAD_LABEL, orderCats, PTS_EMPHASIS, rowLeadCell, rowStat } from "./rosterRow";
import { TeamViewCell } from "./TeamViewCell";
import { StatcastText, statcastShade } from "./statcastShade";
import { shapedCell } from "./TeamViewShapes";
import { leadColumns, viewColumns, type TeamPeriod, type TeamViewDef, type ViewColumn } from "./teamViews";

/** The group the view's columns sit under on the board (its header names the period, as My Team's spanning row does). */
export const VIEW_GROUP = "view";

/** A player's Projections line as GET /fun/available-view sends it (the fields a projected My Team row carries). */
export interface ProjLine { played: boolean; pitcher: boolean; box: Record<string, number | null>; lead: Record<string, number | null>; stats: Record<string, number | null>; points: number | null }

/** The view's request beyond the page's players: My Team's own query for the period (Projections names its view). */
export function playersViewQuery(view: TeamViewDef, period: TeamPeriod): string {
  return view.cells ? view.query(period) : `${view.query(period)}&view=${PLAYERS_PROJ_VIEW}`;
}

/** Whether the board draws a view's columns in place of its Stats lens (every view but Stats). */
export const drawsViewColumns = (view: TeamViewDef) => !!view.cells || view.key === PLAYERS_PROJ_VIEW;

export interface ViewColumnsInput {
  view: TeamViewDef;
  slot: "H" | "P";
  /** The board's categories for the side (its slotCats). */
  cats: readonly string[];
  points: boolean;
  /** The day on view (Schedule's seven days count from it). */
  date: string;
  sctx: ScoringContext | null;
  /** The answer for a row: his cells, or his Projections line; undefined while it loads, null for none. */
  cellsOf: (p: any) => ViewCells | null | undefined;
  lineOf: (p: any) => ProjLine | null | undefined;
  /** A row the columns describe nothing for (a search's other side): a dash. */
  skip: (p: any) => boolean;
  /** The width a header label takes, in px. */
  measure: (text: string) => number;
  /** Statcast's Values + Percentile: each value shows its percentile beside it. */
  pct?: boolean;
  /** The navy frame: every stat column one width, and a Statcast cell shaded by percentile in place of its bar. */
  framed?: boolean;
}

/** The views whose columns are not one kind of number, so each keeps its own width. */
const MIXED = new Set(["trends", "sched", "board"]);
/** One width for every stat column of a framed view, the widest one's. */
function even(cols: BoardCol[], input: ViewColumnsInput): BoardCol[] {
  if (!input.framed || MIXED.has(input.view.key)) return cols;
  const w = Math.max(...cols.map((c) => (c.key === "view:lead-HAB" ? 0 : c.w)));
  return cols.map((c) => (c.key === "view:lead-HAB" ? c : { ...c, w }));
}

/** Cell padding on the board (px-1.5 on each side) against My Team's (px-1): the board's columns are 4px wider. */
const PAD = 4;
/** Room for the 44px z-score bar beside its number, which shows from 72px of cell (TeamViewCell ZBar). */
const Z_BAR_W = 84;
/** Framed, the columns share the card: a wide enough one still draws the bar, a crowded board keeps the colored number. */
const Z_FRAMED_W = 62;
const STAT_W = 52;
/** Framed, a Schedule day: a pitcher's name at 11px on one line. */
const SCHED_W = 88;
const dash = <span className="text-muted-foreground/60">-</span>;

/** Statcast's Values + Percentile: room for a three-digit percentile beside a value like ".318" (10px "100", a 4px gap). */
const STATCAST_PCT_W = 64;

function width(c: ViewColumn, input: ViewColumnsInput): number {
  const floor = c.kind === "z" ? (input.framed ? Z_FRAMED_W : Z_BAR_W) : c.kind === "statcast" && input.pct ? STATCAST_PCT_W : Math.max(STAT_W, (input.view.cells?.minWidth ?? 0) + PAD);
  const own = Math.max(c.w ?? 0, floor, input.framed ? Math.ceil(input.measure(c.label) * 0.96) + 12 : Math.ceil(input.measure(c.label)) + 16);
  // Framed, a Statcast cell has no bar to make room for: its header at the frame's smaller size sets the width.
  if (input.framed && c.kind === "statcast") return Math.max(48, Math.ceil(input.measure(c.label) * 0.96) + 11);
  if (input.framed && c.kind === "sched") return SCHED_W;
  return own * (c.span ?? 1);
}

/** The board columns for a view: a cell view's from My Team's registry, or Projections' scored line. */
export function playersViewColumns(input: ViewColumnsInput): BoardCol[] {
  const { view, slot } = input;
  const all = orderCats(input.cats.filter((c) => c !== "PTS"), slot);
  const cells = viewColumns(view, slot, all, input.points, { date: input.date, sctx: input.sctx });
  if (cells) {
    const shaded = (c: ViewColumn) => !!input.framed && c.kind === "statcast";
    const val = (p: any, c: ViewColumn) => input.cellsOf(p)?.[c.key] as { v?: unknown; p?: unknown } | null | undefined;
    return even(cells.map((c): BoardCol => ({
      key: `view:${c.key}`, group: VIEW_GROUP, label: c.label, w: width(c, input), sortKey: null, center: c.center,
      ...(shaded(c) ? { cellClass: (p: any) => (input.skip(p) ? "" : statcastShade(val(p, c))) } : {}),
      cell: (p) => (input.skip(p) ? dash : shaded(c) ? <StatcastText cat={c.key} value={val(p, c)} pct={!!input.pct} /> : input.framed && c.kind === "sched" ? shapedCell("sched", input.cellsOf(p)?.[c.key], c.digits, true) : <TeamViewCell kind={c.kind} cat={c.key} value={input.cellsOf(p)?.[c.key]} digits={c.digits} pct={input.pct} />),
    })), input);
  }
  // Projections (My Team prints it the same way): a points league's points lead, then H/AB and PA or IP and Starts, then
  // the categories after the lead, each to the tenth.
  const text = (p: any, f: (l: ProjLine) => ReactNode): ReactNode => { const l = input.skip(p) ? null : input.lineOf(p); return l ? f(l) : dash; };
  const out: BoardCol[] = [];
  if (input.points) out.push({ key: "view:PTS", group: VIEW_GROUP, label: "Pts", w: 56, sortKey: null, cell: (p) => text(p, (l) => <span className={`text-[14px] ${PTS_EMPHASIS}`}>{l.played ? fmtPts(l.points ?? 0) : "-"}</span>) });
  for (const k of leadColumns(view, slot, all)) {
    out.push({ key: `view:lead-${k}`, group: VIEW_GROUP, label: LEAD_LABEL[k], w: k === "HAB" ? 80 : STAT_W, sortKey: null, cell: (p) => text(p, (l) => rowLeadCell(k, l, true)) });
  }
  for (const c of catsAfterLead(all, slot)) {
    const label = catLabel(c, input.sctx);
    out.push({ key: `view:${c}`, group: VIEW_GROUP, label, w: Math.max(STAT_W, Math.ceil(input.measure(label)) + 16), sortKey: null, cell: (p) => text(p, (l) => rowStat(c, l, fmtProjStat)) });
  }
  return even(out, input);
}
