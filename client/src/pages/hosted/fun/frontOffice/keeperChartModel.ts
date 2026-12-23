/**
 * The keeper Front Office's Charts model, one home for the desktop panel (keeper/KeeperCharts.tsx) and the phone tab
 * (components/leagues/phone/screens/draft/KeeperChartsScreen.tsx): whether the bars carry a cost, the orders a book
 * offers, the teams in order, each bar's segments to scale, the Cost vs Value map's marks and round-number axes, the
 * highlighted team's labelled players, and the runway's scale. Pure; every figure is the keeper page's own.
 */
import type { KeeperFrontOffice, KfoBook, KfoPlayer, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { share } from "./kdFmt";
import { sortRows } from "./sortRows";

export type ChartOrder = "net" | "val" | "cost";
type Shape = KeeperFrontOffice["shape"];

/** The bars carry a cost (a salary, or a draft round priced by Frank). */
export const chartPriced = (shape: Shape): boolean => shape.cost === "salary" || (shape.cost === "pick" && shape.values);

/** The orders a book offers, and the one in force for a pick. */
export function chartOrders(shape: Shape, pick: ChartOrder): { order: ChartOrder; orders: { key: ChartOrder; label: string }[] } {
  const order: ChartOrder = !shape.values ? "cost" : shape.cost === "none" ? "val" : pick;
  const orders: { key: ChartOrder; label: string }[] = !shape.values ? [] : shape.cost === "none" ? [{ key: "val", label: "Most Frank $" }] : [{ key: "net", label: "Most Surplus" }, { key: "val", label: "Most Frank $" }, { key: "cost", label: "Highest Cost" }];
  return { order, orders };
}

const b0 = (t: KfoTeam) => t.books[0];

/** The teams in the order's sequence, most first. */
export const chartTeams = (teams: readonly KfoTeam[], order: ChartOrder): KfoTeam[] => sortRows(teams, (t) => (order === "cost" ? b0(t).cost : order === "val" ? b0(t).value : b0(t).net), -1);

/** The bars' end: the most any team keeps in Frank $ or in cost (at least 1). */
export const chartMax = (teams: readonly KfoTeam[]): number => Math.max(1, ...teams.map((t) => Math.max(b0(t).value ?? 0, b0(t).cost ?? 0)));

export type BarFill = "sal" | "val" | "dead";
/** One team's bar, segment by segment (0 to 100 of `max`): Frank $ alone in a free book, the cost alone without
 *  Frank $, else the cost Frank $ covers, then the surplus over it (or the cost over Frank $). */
export function barSegments(b: KfoBook, shape: Shape, max: number): { fill: BarFill; w: number }[] {
  if (!chartPriced(shape)) return [{ fill: "val", w: share(b.value, max) }];
  if (!shape.values) return [{ fill: "sal", w: share(b.cost, max) }];
  const net = b.net ?? 0;
  return [{ fill: "sal", w: share(Math.min(b.cost ?? 0, b.value ?? 0), max) }, { fill: net >= 0 ? "val" : "dead", w: share(Math.abs(net), max) }];
}

export interface MapMark { p: KfoPlayer; x: number; y: number }

/** The map's marks: every player with a cost (where keeping is free, last season's dollars earned) and a value. */
export function mapMarks(page: Pick<KeeperFrontOffice, "players" | "shape">): MapMark[] {
  const xOf = (p: KfoPlayer) => (page.shape.cost === "none" ? (p.earned == null ? null : Math.max(0, p.earned)) : p.seasons[0]?.cost ?? null);
  return page.players.flatMap((p) => { const x = xOf(p), y = p.seasons[0]?.value; return x == null || y == null ? [] : [{ p, x, y: Math.max(0, y) }]; });
}

/** Each axis ends on a round number past its largest mark, so its ticks are round too (four steps across, five up). */
export function mapAxes(marks: readonly MapMark[]): { xMax: number; yMax: number } {
  const nice = (n: number, step: number) => Math.max(step, Math.ceil(n / step) * step);
  return { xMax: nice(Math.max(0, ...marks.map((m) => m.x)), 20), yMax: nice(Math.max(0, ...marks.map((m) => m.y)), 25) };
}

/** An axis's ticks, `n` steps to its top. */
export const axisTicks = (top: number, n: number): number[] => Array.from({ length: n + 1 }, (_, i) => Math.round((top / n) * i));

/** The highlighted team's kept players worth labelling: most surplus (or Frank $) first, `n` of them. */
export const labelledMarks = (marks: readonly MapMark[], hi: string, n: number): MapMark[] =>
  sortRows(marks.filter((m) => m.p.franchiseId === hi && m.p.kept), (m) => m.p.seasons[0]?.surplus ?? m.p.seasons[0]?.value, -1).slice(0, n);

/** The runway's scale: the most any team's books hold in a season, Frank $ or cost (at least 1). */
export const runwayMax = (teams: readonly KfoTeam[]): number => Math.max(1, ...teams.flatMap((t) => t.books.map((b) => Math.max(b.value ?? 0, b.cost ?? 0))));
