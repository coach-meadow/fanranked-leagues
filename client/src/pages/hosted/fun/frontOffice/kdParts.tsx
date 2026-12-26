/**
 * The keeper and dynasty Front Office's own parts, beside the contract Front
 * Office's in ./foParts: a table built from column definitions, the dates strip, the team picker, the dot strips, a
 * plot of every player at his real numbers, the small season cards, the season band and a board's
 * boxes. Nothing here adds, ranks or prices
 * anything: the server sends every number, and these print them or draw them to scale (a percent of a bar, a pixel of
 * a plot).
 */
import { Fragment, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TeamLine, useTeamMarks } from "@/components/leagues/look/kit";
import type { FoDate, FoStrip, FoTile } from "@shared/hosted/foShared";
import { PlayerName } from "../PlayerCard";
import { HIT_ROW } from "../AppShell";
import { useLeagueFrame } from "../leagueFrame";
import { Cell, FILL, GGroup, GHead, GRow, GroupCell, HC, NAME_GREEN, NAVY, SortHC, Sub, TeamManager, Tile, TryButton, sortRows, type RowTone, type SortState } from "./foParts";
import { useFoEndpoints } from "./foEndpoints";
import { ProspectMarks } from "../ProspectMarks";

// ── Formats ──────────────────────────────────────────────────────────────────

export { kdFmt, type KdFmt } from "./kdFmt";

/** "'27" */
export { yy } from "./kdFmt";
export const toneCls = (n: number | null | undefined) => (n == null || Math.abs(n) < 0.05 ? "" : n < 0 ? "font-semibold text-destructive" : "font-semibold text-success");

// ── A table from column definitions ──────────────────────────────────────────

export interface Col<R> {
  k: string;
  label: ReactNode;
  /** The column's track in the grid: "minmax(64px,.7fr)", "58px". */
  w: string;
  /** Left-aligned (names), centered, or (the default) right-aligned. */
  l?: boolean; c?: boolean;
  /** A rule on its left edge: the first column of a group. */
  sep?: boolean;
  /** What the column sorts by; a column without it does not sort. */
  sv?: (r: R) => number | string | null | undefined;
  cell: (r: R, i: number) => ReactNode;
  /** Classes for the body cell. */
  cls?: string;
  /** The same column in a row under a team (a player of its roster). */
  sub?: (x: any) => ReactNode;
  /** The league's total for the column. */
  total?: ReactNode;
}

/** A number or a word over an optional small line. */
export function V({ children, sub, tone, b, mut, className }: { children?: ReactNode; sub?: ReactNode; tone?: "up" | "down" | null; b?: boolean; mut?: boolean; className?: string }) {
  return <><span className={cn(b && "font-semibold", mut && "text-muted-foreground", className)}>{children}</span>{sub != null && sub !== "" && sub !== false && <Sub tone={tone}>{sub}</Sub>}</>;
}

export const gtc = <R,>(cols: readonly Col<R>[]) => cols.map((c) => c.w).join(" ");

/**A group row, sortable headers, the rows (the
 * viewer's team pale green, the rest striped), rows opened under a row, and the league's total. `sort` and `onSort`
 * make the headers sort by a field the server sent.
 */
export function GridTable<R>({ cols, rows, rowKey, sort, onSort, tone, after, total, groups, phone, minH, limit, offset = 0, tint = true, onRow, rowTestId, headClass }: {
  cols: readonly Col<R>[]; rows: readonly R[]; rowKey: (r: R) => string;
  sort?: SortState<string>; onSort?: (k: string) => void;
  tone?: (r: R, i: number) => RowTone;
  after?: (r: R) => ReactNode;
  total?: boolean;
  groups?: readonly { span: number; sep?: boolean; label?: ReactNode }[];
  phone?: boolean; minH?: number; limit?: number;
  /** The rows to skip before `limit` (a page of the table), counted after the sort. */
  offset?: number;
  /** Tint the sorted column (off for the bar tables). */
  tint?: boolean;
  onRow?: (r: R) => void;
  rowTestId?: (r: R) => string;
  headClass?: string;
}) {
  const g = gtc(cols);
  const by = sort ? cols.find((c) => c.k === sort.key && c.sv) : undefined;
  const ordered = by?.sv && sort ? sortRows(rows, by.sv, sort.dir) : [...rows];
  const shown = limit ? ordered.slice(offset, offset + limit) : ordered.slice(offset);
  const on = (c: Col<R>) => tint && !!sort && sort.key === c.k && !!c.sv;
  const tight = phone ? "px-[3px]" : undefined;
  return (
    <>
      {groups && groups.length > 0 && <GGroup cols={g}>{groups.map((x, i) => <GroupCell key={i} span={x.span} sep={x.sep}>{x.label}</GroupCell>)}</GGroup>}
      <GHead cols={g} phone={phone}>
        {cols.map((c) => (c.sv && sort && onSort
          ? <SortHC key={c.k} k={c.k} label={String(c.label)} sort={sort} onSort={onSort} l={c.l} c={c.c} sep={c.sep} />
          : <HC key={c.k} l={c.l} c={c.c} sep={c.sep} className={cn(tight, phone && "whitespace-normal", headClass)}>{c.label}</HC>))}
      </GHead>
      {shown.map((r, i) => (
        <Fragment key={rowKey(r)}>
          <GRow cols={g} phone={phone} minH={minH} tone={tone ? tone(r, i) : i % 2 === 1 ? "alt" : null} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? "cursor-pointer" : undefined} data-testid={rowTestId?.(r)}>
            {cols.map((c) => <Cell key={c.k} l={c.l} c={c.c} sep={c.sep} sorted={on(c)} className={cn(tight, c.cls)}>{c.cell(r, i)}</Cell>)}
          </GRow>
          {after?.(r)}
        </Fragment>
      ))}
      {total && <GRow cols={g} phone={phone} minH={minH} tone="tot">{cols.map((c) => <Cell key={c.k} l={c.l} c={c.c} sep={c.sep} className={tight}>{c.total}</Cell>)}</GRow>}
    </>
  );
}

/** The rows opened under a team: each player, in the team table's own columns. */
export function SubRows<R>({ cols, rows, rowKey, phone }: { cols: readonly Col<R>[]; rows: readonly any[]; rowKey: (x: any) => string; phone?: boolean }) {
  const g = gtc(cols);
  return <>{rows.map((x) => <GRow key={rowKey(x)} cols={g} phone={phone} tone="in">{cols.map((c) => <Cell key={c.k} l={c.l} c={c.c} sep={c.sep} className={phone ? "px-[3px]" : undefined}>{c.sub ? c.sub(x) : null}</Cell>)}</GRow>)}</>;
}

/** A full-width line inside a table. */
export function NoteRow({ children, phone }: { children: ReactNode; phone?: boolean }) {
  return <GRow cols="1fr" phone={phone} tone="in"><Cell l className="text-[11.5px] text-muted-foreground">{children}</Cell></GRow>;
}

// ── The strip of dates and the tiles ─────────────────────────────────────────

/** The dates over the page: "Keeper Deadline Mon, Mar 1 · 9 days". The phone's one line holds the next two. */
export function Dates({ dates, phone }: { dates: readonly FoDate[]; phone?: boolean }) {
  if (!dates.length) return null;
  if (phone) {
    return (
      <div className="border-b border-border bg-background px-3.5 py-2 text-[11.5px] text-muted-foreground" data-testid="fo-dates">
        {dates.slice(0, 2).map((d, i) => <span key={d.key}>{i > 0 && " · "}<b className="font-semibold text-foreground">{d.label}</b> {d.day}{i === 0 && d.away && <> · <span className={cn("font-semibold", NAME_GREEN)}>{d.away}</span></>}</span>)}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-x-[22px] gap-y-1 py-3 text-[11.5px] text-muted-foreground" data-testid="fo-dates">
      {dates.map((d) => <span key={d.key}><b className="font-semibold text-foreground">{d.label}</b> {d.day}{d.away && <> · <span className={cn("font-semibold", NAME_GREEN)}>{d.away}</span></>}</span>)}
    </div>
  );
}

/** The tiles over the card; on the phone two to a row, a little smaller. */
export function Tiles({ tiles, phone }: { tiles: readonly FoTile[]; phone?: boolean }) {
  if (phone) {
    return (
      <div className="grid grid-cols-2 gap-2 px-3 py-2.5" data-testid="fo-tiles">
        {tiles.map((t) => (
          <div key={t.key} className="rounded-[9px] border border-border bg-background px-[11px] py-[9px]" data-testid={`fo-tile-${t.key}`}>
            <div className={cn("font-display text-[24px] leading-none", NAVY)}>{t.value}</div>
            <div className="mt-[5px] text-[11.5px] font-semibold">{t.label}</div>
            {t.sub && <div className="text-[11px] text-muted-foreground">{t.sub}</div>}
          </div>
        ))}
      </div>
    );
  }
  return <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3" data-testid="fo-tiles">{tiles.map((t) => <div key={t.key} data-testid={`fo-tile-${t.key}`}><Tile value={t.value} label={t.label} sub={t.sub ?? undefined} /></div>)}</div>;
}

/** The figures over every view on the desktop league page: one navy strip, a figure and one label each. */
export function FigureStrip({ tiles }: { tiles: readonly FoTile[] }) {
  return (
    <section className="grid auto-cols-fr grid-flow-col divide-x divide-[#3A4F78] rounded-[10px] bg-secondary text-secondary-foreground" data-testid="fo-tiles">
      {tiles.map((t) => (
        <div key={t.key} className="min-w-0 px-3 pb-3.5 pt-4 text-center" data-testid={`fo-tile-${t.key}`}>
          <div className="font-display text-[38px] leading-none">{t.value}</div>
          <div className="mt-[5px] text-[13px] leading-tight text-[#D3DBE8] [overflow-wrap:anywhere]">{t.short}</div>
        </div>
      ))}
    </section>
  );
}

// ── The team picker ──────────────────────────────────────────────────────────

/** The team picker. A hosted league (team marks "avatar", the default) shows each team's abbreviation on a tile; a synced
 *  league (team marks "none", ROUND2) shows each team as its name with the manager under it, two to a row on the phone. */
export function TeamPicker({ teams, active, onPick, phone }: { teams: readonly { franchiseId: string; abbr: string; name: string; sub?: string | null }[]; active: string; onPick: (id: string) => void; phone?: boolean }) {
  const { marks, managerOf } = useTeamMarks();
  if (marks === "none") {
    return (
      <div className={phone ? "grid grid-cols-2 gap-1.5 border-b border-border bg-background px-3 py-2.5" : "grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-1.5"} data-testid="fo-team-picker">
        {teams.map((t) => {
          const on = t.franchiseId === active;
          return (
            <button key={t.franchiseId} type="button" aria-pressed={on} onClick={() => onPick(t.franchiseId)} data-testid={`fo-pick-${t.franchiseId}`}
              className={cn("rounded-md border text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", phone ? "min-h-11 px-2 py-1.5" : "min-h-[50px] px-2.5 py-1.5",
                on ? "border-secondary bg-card ring-1 ring-inset ring-secondary" : "border-[#d5dae0] bg-background dark:border-border")}>
              <TeamLine name={t.name} manager={managerOf(t.franchiseId)} sub={phone ? undefined : t.sub ?? undefined} />
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div className={phone ? "grid grid-cols-8 gap-1 border-b border-border bg-background px-3 py-2.5" : "grid grid-cols-[repeat(auto-fit,minmax(74px,1fr))] gap-1.5"} data-testid="fo-team-picker">
      {teams.map((t) => {
        const on = t.franchiseId === active;
        return (
          <button key={t.franchiseId} type="button" aria-pressed={on} title={t.name} onClick={() => onPick(t.franchiseId)} data-testid={`fo-pick-${t.franchiseId}`}
            className={cn("rounded-md border focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", phone ? "min-h-11 px-0 py-1 text-center" : "min-h-[50px] px-2 py-1.5 text-left",
              on ? "border-secondary bg-secondary text-secondary-foreground" : "border-[#d5dae0] bg-background dark:border-border")}>
            <span className={cn("block font-display leading-none", phone ? "text-[15px]" : "text-[20px]")}>{t.abbr}</span>
            {!phone && t.sub && <span className={cn("block text-[10.5px]", on ? "text-[#c9d3e2]" : "text-muted-foreground")}>{t.sub}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── Dots on a line, each team at its real total ──────────────────────────────

const DOT: Record<FoStrip["dots"][number]["mark"], string> = {
  team: "top-2 -ml-[5px] h-2.5 w-2.5 border-[1.5px] border-background bg-[#8795ab]",
  me: "top-[5px] z-[2] -ml-2 h-4 w-4 border-2 border-background bg-primary shadow-[0_0_0_1.5px_hsl(var(--primary))]",
  was: "top-1.5 z-[1] -ml-[7px] h-3.5 w-3.5 border-[1.5px] border-dashed border-primary bg-background",
  two: "top-1.5 z-[1] -ml-[7px] h-3.5 w-3.5 border-2 border-background bg-secondary shadow-[0_0_0_1.5px_hsl(var(--secondary))]",
};

/** One measure across the league: a dot a team, placed between the lowest and the highest drawn. `others` are the other
 *  teams' places where the strip itself carries only the picked team's dot (the page sends them once for every team). */
export function Strip({ s, phone, others }: { s: FoStrip; phone?: boolean; others?: readonly number[] }) {
  const dots = others ? [...others.map((v) => ({ at: v, mark: "team" as const })), ...s.dots] : s.dots;
  const place = stripScale(dots.map((d) => d.at));
  const left = (v: number) => `${place(v)}%`;
  // On the Open Sheet the strips run flush to the rail's edges.
  const open = useLeagueFrame() === "open";
  return (
    <div className={cn("border-b border-border/70", phone ? "px-3.5 pb-2 pt-2.5" : open ? "px-0 pb-2.5 pt-3" : "px-5 pb-2.5 pt-3")} data-testid={`fo-strip-${s.key}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{s.label}</span>
        <span><span className={cn("font-display leading-none", phone ? "text-[20px]" : "text-[22px]", NAVY)}>{s.value}</span>{s.rank && <> <span className={cn("text-muted-foreground", phone ? "text-[11px]" : "text-[11.5px]")}>{s.rank}</span></>}</span>
      </div>
      <div className="relative mx-2.5 mt-1 h-[26px]" aria-hidden>
        <span className="absolute inset-x-0 top-3 h-0.5 bg-[#d5dae0] dark:bg-border" />
        {dots.map((d, i) => <span key={i} className={cn("absolute rounded-full", DOT[d.mark])} style={{ left: left(d.at) }} />)}
      </div>
      <div className={open ? "flex justify-between text-[12px] text-muted-foreground" : "mx-1 flex justify-between text-[10.5px] text-muted-foreground"}><span>{s.lo}</span><span>{s.hi}</span></div>
    </div>
  );
}

// ── Bars drawn to scale ──────────────────────────────────────────────────────

export const KD_FILL = { ...FILL, u25: "bg-primary", mid: "bg-secondary", old: "bg-[#e3a13a]" } as const;

/** A bar of segments, each a percent of the track. `bare` is the grey track with no border (the pool's bars). */
export function Track({ segs, bare }: { segs: readonly { fill: string; w: number }[]; bare?: boolean }) {
  return (
    <span className={cn("relative flex h-[18px] w-full overflow-hidden rounded-[3px] border", bare ? "border-transparent bg-[#eef1f4] dark:bg-muted" : "border-[#cfd6de] bg-background dark:border-border")} aria-hidden>
      {segs.map((s, i) => <span key={i} className={cn("block h-full flex-none", s.fill)} style={{ width: `${Math.max(0, Math.round(s.w * 10) / 10)}%` }} />)}
    </span>
  );
}

/** `n` as a percent of `of`, kept between 0 and 100. */
export { share, stripScale } from "./kdFmt";
import { stripScale } from "./kdFmt";

/** The legend's square or dot. */
export function LegendKey({ className, round, children }: { className: string; round?: boolean; children: ReactNode }) {
  return <span className="mr-3.5 inline-flex items-center gap-[5px] whitespace-nowrap"><span className={cn("inline-block h-[11px] w-[11px]", round ? "rounded-full" : "rounded-sm", className)} />{children}</span>;
}

// ── A plot of every player at his real numbers ───────────────────────────────

export interface PlotPoint { key: string; x: number; y: number; on: boolean; hi: boolean; label?: string | null }

/** Every player as a dot. `x0` to `x1` and `0` to `yMax` are the axes; `even` draws the line where y equals x. */
export function Plot({ w, h, points, x0 = 0, x1, yMax, xTicks, yTicks, even, phone }: { w: number; h: number; points: readonly PlotPoint[]; x0?: number; x1: number; yMax: number; xTicks: readonly { at: number; text: string }[]; yTicks: readonly { at: number; text: string }[]; even?: boolean; phone?: boolean }) {
  const px = (x: number) => Math.round(((Math.min(x1, Math.max(x0, x)) - x0) / (x1 - x0 || 1)) * w * 10) / 10;
  const py = (y: number) => Math.round((h - (Math.min(yMax, Math.max(0, y)) / (yMax || 1)) * h) * 10) / 10;
  const edge = Math.min(x1, yMax);
  const dx = px(edge) - px(0), dy = h - py(edge);
  return (
    <div className="max-w-full overflow-x-auto">
      <div className={cn("relative border-b border-l border-[#9aa6b8]", phone ? "mb-9 ml-11 mr-3.5 mt-3" : "mb-10 ml-[58px] mr-6 mt-3.5")} style={{ width: w, height: h }} data-testid="fo-plot">
        {even && <span className="absolute left-0 h-0 origin-top-left border-t-[1.5px] border-dashed border-[#5c6b8a]" style={{ width: Math.round(Math.sqrt(dx * dx + dy * dy)), top: h, transform: `rotate(-${Math.atan2(dy, dx).toFixed(4)}rad)` }} />}
        {yTicks.map((t) => <span key={`y${t.at}`} className="absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap text-[10.5px] text-muted-foreground" style={{ top: py(t.at) }}>{t.text}</span>)}
        {xTicks.map((t) => <span key={`x${t.at}`} className="absolute top-full mt-1.5 -translate-x-1/2 whitespace-nowrap text-[10.5px] text-muted-foreground" style={{ left: px(t.at) }}>{t.text}</span>)}
        {points.map((p) => (
          <span key={p.key} className={cn("absolute rounded-full", p.hi ? "z-[2] -ml-[5.5px] -mt-[5.5px] h-[11px] w-[11px] border-2 border-primary" : "-ml-1 -mt-1 h-2 w-2 border-[1.5px]",
            p.on ? (p.hi ? "bg-primary" : "border-secondary bg-secondary") : cn("bg-background", !p.hi && "border-[#a9b4c4]"))} style={{ left: px(p.x), top: py(p.y) }} />
        ))}
        {points.filter((p) => p.label).map((p) => <span key={`l${p.key}`} className="absolute z-[3] -mt-2 ml-2.5 whitespace-nowrap bg-background/85 px-[3px] text-[10.5px] font-semibold text-[color:var(--brand-deep)] dark:text-primary" style={{ left: px(p.x), top: py(p.y) }}>{p.label}</span>)}
      </div>
    </div>
  );
}

/** An axis's name, in small bold grey. */
export function AxisLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("text-[11px] font-bold text-muted-foreground", className)}>{children}</div>;
}

// ── Small season cards ───────────────────────────────────────────────────────

export interface RunCol { key: string; label: string; sub?: string | null; on?: boolean; segs: readonly { fill: string; px: number }[]; /** A green line across the column, px from its foot. */ mark?: number | null }

/** One team's seasons as small columns on one scale. */
export function RunCard({ name, foot, cols, sel, mine, onPick, phone, testId }: { name: string; foot?: string | null; cols: readonly RunCol[]; sel: boolean; mine: boolean; onPick: () => void; phone?: boolean; testId?: string }) {
  const h = phone ? 64 : 84;
  return (
    <button type="button" aria-pressed={sel} onClick={onPick} data-testid={testId}
      className={cn("block w-full rounded-lg border bg-background text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", phone ? "px-1.5 py-[7px]" : "px-3.5 py-3", sel ? "border-secondary shadow-[inset_0_0_0_1px_hsl(var(--secondary))]" : "border-[#d5dae0] dark:border-border")}>
      <span className="flex items-baseline justify-between gap-2">
        <span className={cn(phone ? "whitespace-nowrap" : "[overflow-wrap:anywhere]", mine ? cn("font-bold", NAME_GREEN) : "font-semibold")}>{name}</span>
        {foot && <span className="whitespace-nowrap text-[11px] text-muted-foreground">{foot}</span>}
      </span>
      <span className={cn("grid", phone ? "mt-1.5 gap-[3px]" : "mt-2.5")} style={{ gridTemplateColumns: `repeat(${cols.length},minmax(0,1fr))`, gap: phone ? 3 : cols.length > 4 ? 5 : 8 }}>
        {cols.map((c) => (
          <span key={c.key} className="block">
            <span className={cn("relative flex flex-col-reverse border-b border-[#9aa6b8]", c.on ? "bg-[#e4eede] dark:bg-primary/15" : "bg-[#f3f5f7] dark:bg-muted")} style={{ height: h }}>
              {c.segs.map((s, i) => <span key={i} className={cn("block w-full flex-none", s.fill)} style={{ height: Math.max(0, Math.min(h, s.px)) }} />)}
              {c.mark != null && <span className="absolute -left-[3px] -right-[3px] h-[3px] bg-primary" style={{ bottom: Math.min(h - 3, Math.max(0, c.mark)) }} />}
            </span>
            <span className={cn("mt-1 block text-center text-muted-foreground", phone ? "text-[9.5px]" : "text-[11px]")}>{c.label}{c.sub != null && <b className="block font-semibold text-foreground">{c.sub}</b>}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/** The grid the season cards sit in. */
export function RunCards({ children, phone }: { children: ReactNode; phone?: boolean }) {
  return <div className={phone ? "grid grid-cols-4 gap-1.5 px-3 py-2.5" : "grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3 px-5 pb-[18px] pt-3.5"}>{children}</div>;
}

/** One season's cost to keep a player as its own pill: navy once saved on file, a
 *  green dashed outline while suggested or picked and not saved, plain grey when he is not ticked.
 */
export type KPillLook = "kept" | "hint" | "plain" | "out";
const KPILL: Record<KPillLook, string> = {
  kept: "bg-secondary font-semibold text-white",
  hint: cn("border border-dashed border-primary bg-[color:var(--brand-wash)] font-semibold dark:bg-primary/15", "text-[color:var(--brand-deep)] dark:text-primary"),
  plain: "border border-transparent text-muted-foreground",
  out: "bg-[#f3f5f7] font-medium text-muted-foreground dark:bg-muted",
};
export function KPill({ look, children }: { look: KPillLook; children?: ReactNode }) {
  return <span className={cn("inline-flex h-[26px] w-[84px] items-center justify-center whitespace-nowrap rounded-md text-[12px]", KPILL[look])}>{children}</span>;
}

/** The line under a paged table: "Showing 1 to 10 of 30 players", then Previous, the page numbers and Next. */
export function Pager({ page, size, total, noun, onPage }: { page: number; size: number; total: number; noun: [string, string]; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  const from = total ? page * size + 1 : 0, to = Math.min(total, (page + 1) * size);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-5 py-2.5 text-[12px]" data-testid="fo-pager">
      <span className="text-muted-foreground" aria-live="polite">Showing {from} to {to} of {total} {total === 1 ? noun[0] : noun[1]}</span>
      <span className="flex flex-wrap items-center gap-1.5">
        <TryButton disabled={page === 0} onClick={() => onPage(page - 1)} data-testid="fo-page-prev">Previous</TryButton>
        {Array.from({ length: pages }, (_, i) => (
          <TryButton key={i} state={i === page ? "sel" : null} aria-current={i === page ? "page" : undefined} aria-label={`Page ${i + 1}`} className="w-8 px-0" onClick={() => onPage(i)} data-testid={`fo-page-${i + 1}`}>{i + 1}</TryButton>
        ))}
        <TryButton disabled={page >= pages - 1} onClick={() => onPage(page + 1)} data-testid="fo-page-next">Next</TryButton>
      </span>
    </nav>
  );
}

// ── A board's boxes ──────────────────────────────────────────────────────────

/** One box of a board (League Rank by Season): filled where it is the one picked out. */
export function BoardBox({ on, text, children, h = 22 }: { on?: boolean; /** A box that carries words, not a round number. */ text?: boolean; children?: ReactNode; h?: number }) {
  return <span className={cn("block rounded-[3px] border text-center text-[10.5px]", on ? "border-secondary bg-secondary font-semibold text-white" : text ? "border-[#d5dae0] bg-background font-medium text-foreground dark:border-border" : "border-[#d5dae0] bg-background font-semibold text-white dark:border-border")} style={{ height: h, lineHeight: `${h - 2}px` }}>{children}</span>;
}

// ── The navy band of seasons ─────────────────────────────────────────────────

export function Band({ items, active, onPick, phone }: { items: readonly { key: string; title: string; lines?: readonly string[] }[]; active: string; onPick: (k: string) => void; phone?: boolean }) {
  return (
    <div className={cn("grid bg-secondary", phone ? "gap-1 p-2" : "gap-2 rounded-[9px] p-3")} style={{ gridTemplateColumns: `repeat(${items.length},minmax(0,1fr))` }} role="tablist" aria-label="Season">
      {items.map((y) => {
        const on = y.key === active;
        return (
          <button key={y.key} type="button" role="tab" aria-selected={on} onClick={() => onPick(y.key)} data-testid={`fo-band-${y.key}`}
            className={cn("rounded-[7px] border focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", phone ? "min-h-11 px-0 py-1 text-center" : "min-h-[86px] px-3 py-2.5 text-left",
              on ? "border-background bg-background text-foreground shadow-[inset_0_-4px_0_hsl(var(--primary))]" : "border-[#3a557c] bg-transparent text-white dark:border-white/25")}>
            <span className={cn("block font-display leading-none", phone ? "text-[17px]" : "mb-1 text-[32px]")}>{y.title}</span>
            {!phone && y.lines?.map((ln) => <span key={ln} className={cn("block text-[11.5px]", on ? "text-muted-foreground" : "text-[#c9d3e2]")}>{ln}</span>)}
          </button>
        );
      })}
    </div>
  );
}

// ── Names ────────────────────────────────────────────────────────────────────

/** A player's name on one line, opening his card. `off` is a player not kept (or sent away in a what-if): grey, lighter. */
export function KPn({ id, name, off, phone, marks }: { id: string; name: string; off?: boolean; phone?: boolean; /** The orange P and the purple M (ProspectMarks), where the read sends them. */ marks?: { prospect?: boolean; inMinors?: boolean } }) {
  const own = <KPnName id={id} name={name} off={off} phone={phone} />;
  // Dec 9 2026: the Keepers pages carry the Players lists' marks beside the name, so a phone reader sees them too.
  if (!marks?.prospect && !marks?.inMinors) return own;
  return <span className="inline-flex max-w-full items-center gap-1 align-bottom">{own}<ProspectMarks p={marks} /></span>;
}

function KPnName({ id, name, off, phone }: { id: string; name: string; off?: boolean; phone?: boolean }) {
  const { openPlayer } = useFoEndpoints();
  const cls = cn("whitespace-nowrap", off ? "font-medium text-muted-foreground" : cn("font-semibold", NAME_GREEN), phone && HIT_ROW);
  if (!openPlayer) return <PlayerName id={id} name={name} noTouchTarget className={cls} />;
  // A player the sync could not match ("name:" key) has no card to open.
  if (id.startsWith("name:")) return <span className={cls}>{name}</span>;
  return <button type="button" data-no-touch-target="" onClick={(e) => { e.stopPropagation(); openPlayer(id); }} className={cn("inline-block max-w-full border-0 bg-transparent p-0 text-left align-bottom", cls)}>{name}</button>;
}

/** A team's name as a button (it opens the team): */
export function TeamButton({ mine, teamId, className, children, ...rest }: ComponentPropsWithoutRef<"button"> & { mine?: boolean; /** Its manager shows under the name where the team marks name one. */ teamId?: string }) {
  return <button type="button" data-no-touch-target="" className={cn("border-0 bg-transparent p-0 text-left [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", mine ? cn("font-bold", NAME_GREEN) : "font-normal", className)} {...rest}>{children}{teamId && <TeamManager id={teamId} />}</button>;
}

/** The phone's row of full-width buttons under a table. */
export function PhoneButtons({ children, cols = 1 }: { children: ReactNode; /** How many equal columns, or the grid's own track list. */ cols?: number | string }) {
  return <div className="grid gap-1.5 px-3 py-2" style={{ gridTemplateColumns: typeof cols === "string" ? cols : `repeat(${cols},minmax(0,1fr))` }}>{children}</div>;
}

/** The small note under a phone section's title, or under its table. */
export function PhoneNote({ children, top }: { children: ReactNode; /** Sits right under a title. */ top?: boolean }) {
  return <div className={cn("px-3.5 pb-2.5 text-[11.5px] text-muted-foreground", top ? "pt-0" : "pt-2.5")}>{children}</div>;
}
