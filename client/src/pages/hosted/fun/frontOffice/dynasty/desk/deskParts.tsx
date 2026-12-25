/**
 * What the dynasty Front Office's framed desktop views share: the card with the views in its
 * navy head, the row of controls under it, the table, the team and player cells, and the small pieces every chart is
 * drawn with. Nothing here adds, ranks or prices anything.
 */
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { textMeasurer } from "@/lib/textWidth";
import type { DfoPlayer, DfoTeam } from "@shared/hosted/foDynastyTypes";
import { Card, CardHead, DeskTable, type DeskRow } from "../../../DesktopShell";
import { MY_ROW } from "../../../leagueFrame";
import { evenStatWidth } from "../../../leagueStats";
import { TeamMark } from "../../../leagueTeamParts";
import { Sub, nextSort, sortRows, type SortState } from "../../foParts";
import { KPn } from "../../kdParts";
import { placeNames, spreadApart, type Box, type NamePoint } from "../../plotLabels";
import { useBoxWidth } from "../../useBoxWidth";
import { playerLine, type DfoProps } from "../dfoParts";

/** The views' shared props, the views' tabs for the head and each team's picture. */
export interface DeskProps extends DfoProps { nav: ReactNode; title: string; logoOf: (franchiseId: string) => string | null }

/** The Front Office card: its title, what its marks mean, and the five views in its navy head. */
export const FoCard = ({ fo, info, children }: { fo: DeskProps; info?: ReactNode; children?: ReactNode }) => <Card><CardHead title={fo.title} info={info} right={fo.nav} />{children}</Card>;

/** The row of controls under a head; `right` sits at the far end. */
export function Bar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-border px-5 py-2.5 text-[12px] text-muted-foreground">{children}{right && <span className="ml-auto inline-flex flex-wrap items-center gap-x-4 gap-y-1.5">{right}</span>}</div>;
}

/** Which way a card is drawn, kept in the browser as the picks board keeps its own. */
export function useKeptLook<T extends string>(card: string, looks: readonly T[]): [T, (v: T) => void] {
  const key = `fr:fo-look:${card}`;
  const [look, setLook] = useState<T>(() => { try { const v = localStorage.getItem(key) as T | null; return v && looks.includes(v) ? v : looks[0]; } catch { return looks[0]; } });
  return [look, (v) => { setLook(v); try { localStorage.setItem(key, v); } catch { /* private window */ } }];
}

const SELECT = "h-8 rounded-[7px] border border-border bg-background px-2 text-[13px] text-foreground";
export function Pick({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return <label className="inline-flex items-center gap-2 text-[12px]"><span>{label}</span><select className={SELECT} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select></label>;
}
/** The team menu that marks a team in green on a chart. */
export const MarkTeam = ({ teams, value, onChange }: { teams: readonly DfoTeam[]; value: string; onChange: (id: string) => void }) => <Pick label="Mark" value={value} onChange={onChange}>{teams.map((t) => <option key={t.franchiseId} value={t.franchiseId}>{t.name}</option>)}</Pick>;

export const DeskButton = ({ children, onClick, label }: { children: ReactNode; onClick: () => void; label?: string }) => <button type="button" data-no-touch-target="" aria-label={label} onClick={onClick} className="inline-flex h-7 items-center rounded-[7px] border border-border bg-background px-2.5 text-[12px] font-semibold text-foreground hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{children}</button>;
export const TextLink = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button type="button" data-no-touch-target="" onClick={onClick} className="text-[12px] font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{children}</button>;

// ── Cells ────────────────────────────────────────────────────────────────────

export const TeamCell = ({ fo, t, sub, onTeam }: { fo: DeskProps; t: DfoTeam; sub?: ReactNode; onTeam: (id: string) => void }) => <TeamMark id={t.franchiseId} name={t.name} logo={fo.logoOf(t.franchiseId)} sub={sub} onTeam={onTeam} />;

/** A player's name over his club, positions and age. */
export const PlayerCell = ({ p }: { p: DfoPlayer }) => <><KPn id={p.playerId} name={p.name} /><Sub team={p.mlbTeam} className="whitespace-nowrap text-[11px]">{playerLine(p, p.minors && "Minors")}</Sub></>;

/** A figure over the team's place, or another small line. */
export const Fig = ({ children, sub, b }: { children: ReactNode; sub?: ReactNode; b?: boolean }) => <><span className={cn("block", b && "font-semibold")}>{children}</span>{sub && <span className="block text-[11px] font-normal leading-[1.35] text-muted-foreground">{sub}</span>}</>;
export const BigRank = ({ children }: { children: ReactNode }) => <span className="font-display text-[20px] leading-none text-primary">{children}</span>;

// ── The table ────────────────────────────────────────────────────────────────

export interface StatCol<R> {
  k: string; label: string; l?: boolean;
  /** A figure: these columns take one width. `text` is what it prints, for that width. */
  text?: (r: R) => string;
  /** One of the seasons: where the card has no room for one width across every figure, the seasons still share theirs. */
  season?: boolean;
  w?: string;
  sv?: (r: R) => number | string | null | undefined;
  cell: (r: R, i: number) => ReactNode;
  /** The column in a player's row under his team, and the league's total. */
  sub?: (p: DfoPlayer) => ReactNode;
  total?: ReactNode;
}

const CARD_W = 1278, HEAD_PAD = 32;

/** Every figure column at one width; past what the card holds, the seasons at one width and the rest at their own. */
export function statWidths<R>(cols: readonly StatCol<R>[], rows: readonly R[], nameW: number): Record<string, string> {
  const stats = cols.filter((c) => c.text);
  const at = (list: readonly StatCol<R>[]) => evenStatWidth(list.map((c) => c.label), rows.map((r) => list.map((c) => c.text!(r))), { headPx: 12, pad: HEAD_PAD, min: 56 });
  const one = at(stats);
  if (nameW + one * stats.length <= CARD_W) return Object.fromEntries(stats.map((c) => [c.k, `${one}px`]));
  const seasons = at(stats.filter((c) => c.season));
  return Object.fromEntries(stats.map((c) => [c.k, `${c.season ? seasons : at([c])}px`]));
}

/** Draws once more when the site's face has loaded: a width measured before then is a wider fallback face's. */
function useFaceLoaded(): void {
  const [, setLoaded] = useState(false);
  useEffect(() => { let on = true; void document.fonts?.ready.then(() => { if (on) setLoaded(true); }); return () => { on = false; }; }, []);
}

/** The page's table on the frame's own (DeskTable): sorted by its headers, the reader's row pale green, rows opened under a team, the league's line last. */
export function FoTable<R>({ cols, rows, rowKey, mine, sort, onSort, limit, after, total, nameW = 220 }: {
  cols: readonly StatCol<R>[]; rows: readonly R[]; rowKey: (r: R) => string; mine: (r: R) => boolean;
  sort: SortState<string>; onSort: (s: SortState<string>) => void; limit?: number;
  after?: (r: R) => DeskRow[]; total?: boolean; /** What the columns that are not figures take. */ nameW?: number;
}) {
  useFaceLoaded();
  const by = cols.find((c) => c.k === sort.key && c.sv);
  const ordered = by?.sv ? sortRows(rows, by.sv, sort.dir) : [...rows];
  const shown = limit ? ordered.slice(0, limit) : ordered;
  const w = statWidths(cols, rows, nameW);
  const out: DeskRow[] = shown.flatMap((r, i) => [
    { key: rowKey(r), className: mine(r) ? `${MY_ROW} !bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]` : i % 2 ? "!bg-card" : "!bg-background", cells: Object.fromEntries(cols.map((c) => [c.k, c.cell(r, i)])) },
    ...(after?.(r) ?? []),
  ]);
  if (total) out.push({ key: "total", className: "!bg-muted/60 font-bold", cells: Object.fromEntries(cols.map((c) => [c.k, c.total])) });
  return (
    <DeskTable cols={cols.map((c) => ({ key: c.k, label: c.label, align: c.l ? "l" as const : "r" as const, width: c.w ?? w[c.k], noSort: !c.sv }))} rows={out}
      sort={{ key: sort.key, dir: sort.dir === -1 ? "desc" : "asc" }} onSort={(k) => onSort(nextSort(sort, k))} />
  );
}
/** A player's row, opened under his team, in the team table's columns. */
export const playerRow = <R,>(cols: readonly StatCol<R>[], p: DfoPlayer): DeskRow => ({ key: `p-${p.key}`, className: "!bg-muted/25", cells: Object.fromEntries(cols.map((c) => [c.k, c.sub?.(p)])) });

// ── Charts ───────────────────────────────────────────────────────────────────

/** The three age groups' colors: the bar's fill and the text that reads on it. */
export const AGE = [
  { key: "u25", label: "25 and Under", fill: "bg-primary", ink: "text-white" },
  { key: "mid", label: "26 to 29", fill: "bg-secondary", ink: "text-white" },
  { key: "old", label: "30 and Over", fill: "bg-[#A9B5C6]", ink: "text-[#1C3155]" },
] as const;

/** A bar's parts end to end, each with its dollars where there is room. `width` is the bar's share of the track, in percent. */
export function SegBar({ parts, width, h = 26 }: { parts: readonly { key: string; v: number; fill?: string; color?: string; ink?: string; title?: string; text?: string }[]; width: number; h?: number }) {
  const sum = parts.reduce((a, p) => a + Math.max(0, p.v), 0);
  if (!(sum > 0)) return <span className="block" style={{ height: h }} />;
  return (
    <span className="flex overflow-hidden rounded-[4px]" style={{ width: `${width}%`, height: h }}>
      {parts.map((p) => {
        const w = (Math.max(0, p.v) / sum) * 100;
        return <span key={p.key} title={p.title} className={cn("flex min-w-0 items-center justify-center overflow-hidden whitespace-nowrap border-r border-background text-[11px] font-semibold last:border-r-0", p.fill, p.ink)} style={{ flex: `0 0 ${w}%`, background: p.color }}>{p.text && (w * width) / 100 > 3.5 ? p.text : ""}</span>;
      })}
    </span>
  );
}

/** The width a chart has, so its type is never scaled. */
export function useWidth(first = 1236): [RefObject<HTMLDivElement>, number] {
  useFaceLoaded();
  return useBoxWidth(first, 760);
}

export function Plot({ box, w, h, label, children }: { box: RefObject<HTMLDivElement>; w: number; h: number; label: string; children: ReactNode }) {
  return <div className="px-5 py-3.5"><div ref={box}><svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="block h-auto w-full overflow-visible">{children}</svg></div></div>;
}

/** Text on a chart: grey, or dark and bold for what is marked. `halo` keeps it readable over a line. */
export function T({ x, y, a = "start", on, cls, px = 12, halo, children }: { x: number; y: number; a?: "start" | "middle" | "end"; on?: boolean; cls?: string; px?: number; halo?: boolean; children: ReactNode }) {
  return <text x={x} y={y} textAnchor={a} fontSize={px} paintOrder={halo ? "stroke" : undefined} strokeWidth={halo ? 4 : undefined} className={cn(cls ?? (on ? "fill-foreground font-bold" : "fill-muted-foreground"), halo && "stroke-background")}>{children}</text>;
}
export const NAME_ON_CHART = "fill-primary font-semibold";
export const GRID = "stroke-border/70";

/** Room for the longest of these at the side of a chart. */
export function sideRoom(words: readonly string[], px = 12, pad = 24): number {
  const m = textMeasurer();
  return Math.ceil(Math.max(0, ...words.map((s) => m(s, "700", px)))) + pad;
}

/** Labels pushed apart to at least `gap` over a floor, in their own order. */
export function spread<E extends { y: number }>(list: readonly E[], gap: number, hi: number): E[] {
  const e = [...list].sort((a, b) => a.y - b.y), at = spreadApart(e.map((x) => x.y), gap, -Infinity, hi);
  return e.map((x, i) => ({ ...x, y: at[i] }));
}

/** Names beside their dots; one with no clear spot inside `w` is left off (its dot still says who). */
export const DotNames = ({ names, taken, w }: { names: readonly (NamePoint & { on: boolean })[]; taken: readonly Box[]; w: number }) => {
  const on = new Set(names.filter((n) => n.on).map((n) => n.key));
  return <>{placeNames(names, taken, w).map((n) => <T key={n.key} x={n.tx} y={n.ty} a={n.anchor} on={on.has(n.key)} halo>{n.text}</T>)}</>;
};
