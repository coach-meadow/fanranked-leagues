/**
 * The Front Office's shared parts. Grid rows that share one set of columns, a group header row,
 * to-scale bars, the runway columns and the contract blocks. Nothing here adds, ranks or prices anything: the server
 * (server/hosted/frontOffice.ts) sends every number, and these print them or draw them to scale.
 */
import { TeamBadge } from "@/components/ui/team-badge";
import { TextTabs as SharedTextTabs } from "@/components/ui/text-tabs";
import type { ComponentPropsWithoutRef, CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useTeamMarks, LoadFail, LoadingRows, Panel } from "@/components/leagues/look/kit";
import { posList } from "@shared/hosted/playerPositions";
import type { FoCell, FoCharge, FoContract, FoSeason, FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import { PlayerName } from "../PlayerCard";
import { FOCUS, HIT_ROW } from "../AppShell";
import { useInFrameHead, useLeagueFrame } from "../leagueFrame";
import type { SetFoRoute } from "./useFoRoute";

// ── What every view is handed ────────────────────────────────────────────────

export { foFmt, type FoFmt } from "./kdFmt";
import type { FoFmt } from "./kdFmt";

export interface FoProps {
  page: FrontOfficePage;
  leagueId: string;
  /** Frank's dollars show: the league shows them and this manager has not hidden them. */
  values: boolean;
  f: FoFmt;
  /** The season picked, as an index into the seasons on the books. */
  si: number;
  /** The team picked. */
  teamId: string;
  setRoute: SetFoRoute;
  /** The league's Free-Agent Auction is blind daily (contract rules v2, rule 13): the market links to that view. */
  blindAuction?: boolean;
}

export const deals = (n: number) => (n === 1 ? "1 deal" : `${n} deals`);
/** "'27" */
export const shortYear = (season: number) => `'${String(season).slice(2)}`;
export const yrs = (y: number) => (y === 1 ? "1 Yr" : `${y} Yrs`);
export { countWord, seasonsWord } from "./kdFmt";

/** A player's line under his name, after his club's team pill (Sub's `team`): "SS · Age 27 · Franchise Tag". */
export function playerSub(p: { positions: string[]; age: number | null; typeLabel?: string }): string {
  return [posList(p.positions).join(", "), p.age != null ? `Age ${p.age}` : null, p.typeLabel || null].filter(Boolean).join(" · ");
}

/** A deal that ran out but is still on its team (the Decision Window): it covers no season on the books and counts in
 *  no sum, so its row has no cap hit and no block, only the server's note. A cut being tried is not one. */
export const isHeld = (c: FoContract) => !c.tried && c.seasons.every((s) => s.hit == null);

/** Frank has a figure for at least one row: a column that is empty for every row is left out. */
export function anyOf<T>(rows: readonly T[], get: (r: T) => number | null | undefined): boolean {
  return rows.some((r) => get(r) != null);
}

// ── Sorting rows by a field the server sent ──────────────────────────────────

/** `dir` -1 is the first click: the biggest number on top, or a name from A. */
export interface SortState<K extends string> { key: K; dir: 1 | -1 }

export function nextSort<K extends string>(cur: SortState<K>, key: K): SortState<K> {
  return { key, dir: cur.key === key ? (cur.dir === -1 ? 1 : -1) : -1 };
}

export { sortRows } from "./sortRows";

// ── Colors ───────────────────────────────────────────────────────────────────

/** The site tokens stand in for both in dark mode. */
export const NAVY = "text-secondary dark:text-foreground";
export const NAME_GREEN = "text-[#3f7d1f] dark:text-primary";
/** The amber of a word that warns (Not Saved, Suggested, Not Saved). */
export const AMBER = "text-[hsl(32,95%,32%)] dark:text-warning";
export const UP = "font-semibold text-success";
export const DOWN = "font-semibold text-destructive";
/** Salaries navy, dead money red, retained salary amber, Frank green: the same four in both themes. */
export const FILL = { sal: "bg-secondary", dead: "bg-[#c9463d]", ret: "bg-[#e3a13a]", val: "bg-primary" } as const;
const MINE_BG = "bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]";

export const toneOf = (n: number | null | undefined) => (n == null || n === 0 ? "" : n < 0 ? DOWN : UP);

// ── Card pieces ──────────────────────────────────────────────────────────────

/** A card's title bar: Bebas 22 on the left, its tabs, switch or note on the right. */
export function Head({ title, bare, children }: { title: ReactNode; /** No rule under it (a card that is only its title bar). */ bare?: boolean; children?: ReactNode }) {
  // An empty title (the synced look's, under its own tab head) draws the bar's tabs alone, and nothing without them.
  if (!title && !children) return null;
  return (
    <div className={cn("flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5", !bare && "border-b border-border")}>
      {title ? <h3 className="m-0 py-[13px] font-display text-[22px] font-normal leading-none">{title}</h3> : null}
      {children}
    </div>
  );
}

/** A phone league table in a card inside a 16px gutter when the endpoints ask for it (`phoneCard`); else the table as
 *  every hosted league draws it, with nothing around it. */
export function PhoneTableCard({ on, children }: { on: boolean | undefined; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return <div className="mx-4 overflow-hidden rounded-[9px] border border-border" data-testid="fo-phone-card">{children}</div>;
}

/** A second table inside one card: Bebas 18. */
export function SubHead({ children }: { children: ReactNode }) {
  return <h4 className="m-0 px-5 pb-2 pt-3.5 font-display text-[18px] font-normal leading-none">{children}</h4>;
}

/** The phone's section head: Bebas 19. */
export function PhoneHead({ children, className }: { children: ReactNode; className?: string }) {
  return <h4 className={cn("m-0 px-3.5 pb-1.5 pt-3.5 font-display text-[19px] font-normal leading-none", className)}>{children}</h4>;
}

export function HeadNote({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-[12px] text-muted-foreground", className)}>{children}</span>;
}

/** The row of controls over a table. */
export function Tools({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-5 py-2.5">{children}</div>;
}

/** The text tabs with the green underline: the site's shared ones, each tab's test id `fo-view-<key>`. In a navy card's
 *  head (../leagueFrame) they are light words, the chosen one over a green bar. */
export function TextTabs<T extends string>(props: { items: readonly { key: T; label: string }[]; active: T; onChange: (k: T) => void; label: string }) {
  const frame = useLeagueFrame(), inHead = useInFrameHead();
  const navy = frame === "navy" && inHead;
  if (navy) {
    return (
      <div role="tablist" aria-label={props.label} className="flex flex-wrap gap-x-5">
        {props.items.map((t) => {
          const on = t.key === props.active;
          return <button key={t.key} type="button" role="tab" aria-selected={on} data-testid={`fo-view-${t.key}`} onClick={() => props.onChange(t.key)} className={cn("whitespace-nowrap border-b-2 py-1.5 text-[13px] font-semibold", FOCUS, on ? "border-[#7CC158] text-white" : "border-transparent text-[#D3DBE8] hover:text-white")}>{t.label}</button>;
        })}
      </div>
    );
  }
  return <SharedTextTabs {...props} testIdPrefix="fo-view-" />;
}

/** The outline button of the what-if rows: red once a cut is tried, navy for a chosen term, green for a target, a green
 *  dashed outline for a suggestion not saved yet. */
export function TryButton({ state, phone, className, ...rest }: ComponentPropsWithoutRef<"button"> & { state?: "cut" | "sel" | "go" | "hint" | null; phone?: boolean }) {
  return (
    <button type="button" data-no-touch-target={phone ? undefined : ""} aria-pressed={!!state}
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap rounded-md border px-2.5 text-[12px] font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50",
        phone ? "h-11 w-full" : "h-7",
        state === "cut" ? "border-[#c81414] bg-[#fdeeee] text-[#a11010] dark:border-destructive dark:bg-destructive/15 dark:text-destructive"
          : state === "sel" ? "border-secondary bg-secondary text-secondary-foreground"
          : state === "go" ? "border-primary bg-primary text-primary-foreground"
          : state === "hint" ? cn("border-dashed border-primary bg-background", NAME_GREEN)
          : "border-[#d5dae0] bg-background hover:bg-card dark:border-border",
        className,
      )}
      {...rest}
    />
  );
}

/** One of the six tiles: a Bebas figure over its Title Case label and a line of detail. */
export function Tile({ value, label, sub }: { value: ReactNode; label: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-[9px] border border-border bg-background px-3.5 py-[11px]">
      <div className={cn("font-display text-[28px] leading-none", NAVY)}>{value}</div>
      <div className="mt-[5px] text-[11.5px] font-semibold">{label}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** The phone's small tile: a figure over a grey label. */
export function MiniTile({ value, label }: { value: ReactNode; label: ReactNode }) {
  return (
    <div className="rounded-md border border-border bg-background px-2.5 py-[9px]">
      <div className={cn("font-display text-[24px] leading-none", NAVY)}>{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}

/** The phone's rectangular choice buttons, laid out by the grid around them: navy when chosen, 44px tall. */
export function GridButton({ on, band, className, children, ...rest }: ComponentPropsWithoutRef<"button"> & { on: boolean; /** On the navy season band. */ band?: boolean }) {
  return (
    <button type="button" aria-pressed={rest.role ? undefined : on}
      className={cn(
        "min-h-11 rounded-md border px-1 text-[12.5px] font-semibold leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
        band
          ? (on ? "border-background bg-background text-foreground" : "border-[#3a557c] bg-transparent text-white dark:border-white/25")
          : (on ? "border-secondary bg-secondary text-secondary-foreground" : "border-[#d5dae0] bg-background text-muted-foreground dark:border-border"),
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ── Tables built from grid rows: every row sets the same columns ─────────────

const cols = (c: string): CSSProperties => ({ gridTemplateColumns: c });

/** A wide table swipes inside its card on a narrow window instead of being cut off. */
export function Scroll({ minWidth, children }: { minWidth: number; children: ReactNode }) {
  return <div className="overflow-x-auto"><div style={{ minWidth }}>{children}</div></div>;
}

/** The column header row: 11px bold grey Title Case on the light band. */
export function GHead({ cols: c, phone, children }: { cols: string; phone?: boolean; children: ReactNode }) {
  const frame = useLeagueFrame();
  return <div className={cn("grid items-end border-b border-border", frame ? "bg-muted/60 text-[12px]" : "bg-card text-[11px]", "font-bold text-muted-foreground", phone ? "px-2" : "px-5")} style={cols(c)}>{children}</div>;
}

/** The row over the headers that names each group of columns, in Bebas. */
export function GGroup({ cols: c, children }: { cols: string; children: ReactNode }) {
  return <div className="grid border-b border-border/70 bg-background px-5" style={cols(c)}>{children}</div>;
}

export function GroupCell({ span, sep, children }: { span?: number; sep?: boolean; children?: ReactNode }) {
  return <div className={cn("px-1.5 pb-1.5 pt-[9px] text-center font-display text-[15px] leading-none", NAVY, sep && "border-l border-border")} style={span ? { gridColumn: `span ${span}` } : undefined}>{children}</div>;
}

interface CellLook { /** Left-aligned (names). */ l?: boolean; /** Centered. */ c?: boolean; /** A rule on its left edge: the first column of a group. */ sep?: boolean; /** The sorted, or chosen, column. */ sorted?: boolean }

/** A header cell. Numbers right-align. */
export function HC({ l, c, sep, sorted, className, children, ...rest }: ComponentPropsWithoutRef<"div"> & CellLook) {
  return <div className={cn("whitespace-nowrap px-1.5 py-2", l ? "text-left" : c ? "text-center" : "text-right", sep && "border-l border-border", sorted && NAVY, className)} {...rest}>{children}</div>;
}

/** A header that sorts its column: the arrow says which way. */
export function SortHC<K extends string>({ k, label, sort, onSort, l, c, sep }: { k: K; label: string; sort: SortState<K>; onSort: (k: K) => void; l?: boolean; /** Centered, as its column's cells are. */ c?: boolean; sep?: boolean }) {
  const on = sort.key === k;
  return (
    <HC l={l} c={c} sep={sep} sorted={on} aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" data-no-touch-target="" onClick={() => onSort(k)} className="border-0 bg-transparent p-0 font-bold text-inherit hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        {label}{on ? (sort.dir === -1 ? " ▼" : " ▲") : ""}
      </button>
    </HC>
  );
}

export type RowTone = "alt" | "mine" | "tot" | "in" | "sug" | null | undefined;
/** The viewer's team is the pale green row; every other row of a list is striped. */
export const rowTone = (i: number, mine?: boolean): RowTone => (mine ? "mine" : i % 2 === 1 ? "alt" : null);

const ROW_TONE: Record<NonNullable<RowTone>, string> = {
  alt: "bg-card",
  mine: MINE_BG,
  tot: "bg-[#f3f5f7] font-bold dark:bg-muted",
  in: "bg-[#f6f8fa] dark:bg-muted/40",
  /** A keeper suggested or picked, not saved yet: a fainter green than the reader's own row. */
  sug: "bg-primary/[0.06]",
};

/** A body row. `minH` is its least height in px. */
export function GRow({ cols: c, tone, phone, minH, className, style, children, ...rest }: ComponentPropsWithoutRef<"div"> & { cols: string; tone?: RowTone; phone?: boolean; minH?: number }) {
  return (
    <div className={cn("grid items-center border-b border-border/70", tone ? ROW_TONE[tone] : "bg-background", phone ? "px-2" : "px-5", className)}
      style={{ ...cols(c), minHeight: minH ?? (phone ? 48 : tone === "in" ? 38 : 40), ...style }} {...rest}>
      {children}
    </div>
  );
}

/** A body cell. Numbers right-align; `sorted` tints the cell navy for the whole height of its row. */
export function Cell({ l, c, sep, sorted, b, mut, span, className, style, children, ...rest }: ComponentPropsWithoutRef<"div"> & CellLook & { /** Semibold. */ b?: boolean; /** Grey. */ mut?: boolean; span?: number }) {
  return (
    <div
      className={cn(
        "min-w-0 px-1.5 py-[5px]", l ? "text-left" : c ? "text-center" : "text-right", sep && "border-l border-border", b && "font-semibold", mut && "text-muted-foreground",
        sorted && "flex flex-col justify-center self-stretch bg-secondary/[0.06] font-semibold text-secondary dark:bg-secondary/30 dark:text-foreground", className,
      )}
      style={span ? { gridColumn: `span ${span}`, ...style } : style} {...rest}
    >
      {children}
    </div>
  );
}

/** The small grey line under a figure or a name. */
export function Sub({ tone, wrap, team, className, children }: { tone?: "up" | "down" | null; /** A sentence: let it wrap. */ wrap?: boolean; /** A player's MLB club: its team pill leads the line, as on every other league table. */ team?: string | null; className?: string; children: ReactNode }) {
  const frame = useLeagueFrame();
  return <span className={cn("block", frame ? "text-[11px]" : "text-[10.5px]", "leading-[1.3]", tone === "up" ? "font-semibold text-success" : tone === "down" ? "font-semibold text-destructive" : "font-normal text-muted-foreground", wrap && "whitespace-normal", className)}>{team && <TeamBadge team={team} className="mr-1.5 align-[1px]" />}{children}</span>;
}

/** A team's name: semibold, never clipped; bold green on the viewer's team. `oneLine`: in a column sized for the
 *  league's longest name (teamColWidth), so it never wraps. */
export function TeamName({ mine, id, oneLine, children }: { mine?: boolean; /** The team's id: its manager shows under the name where the team marks name one. */ id?: string; oneLine?: boolean; children: ReactNode }) {
  return <><span className={cn(oneLine ? "whitespace-nowrap" : "[overflow-wrap:anywhere]", mine ? cn("font-bold", NAME_GREEN) : "font-semibold")}>{children}</span>{id && <TeamManager id={id} />}</>;
}

/** A players table's Team column, at least as wide as the league's longest team name on one line, so every row keeps
 *  one height. In rem, never ch: each row is its own grid and the header row's type is smaller, so a
 *  ch column came out narrower there and the headers after it sat left of their values. 0.55rem a
 *  letter is wider than the row's semibold letters on average, so the longest name fits with room to spare.
 */
export function teamColWidth(names: readonly (string | null | undefined)[], minPx: number, fr: string): string {
  const longest = Math.max(0, ...names.map((n) => n?.length ?? 0));
  return `minmax(max(${minPx}px,${Math.round((longest + 1) * 0.55 * 100) / 100}rem),${fr})`;
}

/** A team's manager under its name, as the kit's TeamLine prints it, where the team marks are "none" (a synced league,
 *  ROUND2) and the host names one; nothing for a hosted league. */
export function TeamManager({ id }: { id: string }) {
  const { marks, managerOf } = useTeamMarks();
  const mgr = marks === "none" ? managerOf(id)?.trim() : null;
  return mgr ? <span className="mt-0.5 block text-[12px] font-normal leading-snug text-muted-foreground">{mgr}</span> : null;
}

/** A player's name, on one line, opening his card as the other league tables do. On the phone the tap area around it
 *  is 44px tall without growing the row. */
export function Pn({ id, name, phone, struck }: { id: string; name: string; phone?: boolean; /** A cut being tried. */ struck?: boolean }) {
  return <PlayerName id={id} name={name} noTouchTarget className={cn("whitespace-nowrap font-semibold", struck ? "text-muted-foreground line-through" : NAME_GREEN, phone && HIT_ROW)} />;
}

/** A name that is not a player on the books (dead money, retained salary): the same weight and color, no card. */
export function PlainName({ children }: { children: ReactNode }) {
  return <span className={cn("whitespace-nowrap font-semibold", NAME_GREEN)}>{children}</span>;
}

// ── Drawn to scale ───────────────────────────────────────────────────────────

/** `n` as a percent of `of`, kept between 0 and 100: a bar's width, never a number the page prints. */
export const pct = (n: number | null | undefined, of: number) => (n == null || !(of > 0) ? 0 : Math.round((Math.min(of, Math.max(0, n)) / of) * 1000) / 10);
/** `n` as pixels of a column `h` tall that stands for `of`. */
const px = (n: number | null | undefined, of: number, h: number) => (n == null || !(of > 0) ? 0 : Math.round((Math.min(of, Math.max(0, n)) / of) * h));

/** A team's season against the cap: salaries, dead money and retained salary end to end, with Frank's dollars as a
 *  green line across them. */
export function CapBar({ b, cap, values, className }: { b: FoSeason; cap: number; values: boolean; className?: string }) {
  return (
    <span className={cn("relative flex h-[18px] overflow-hidden rounded-[3px] border border-[#cfd6de] bg-background dark:border-border", className)}>
      <span className={cn("block h-full", FILL.sal)} style={{ width: `${pct(b.salaries, cap)}%` }} />
      <span className={cn("block h-full", FILL.dead)} style={{ width: `${pct(b.deadCap, cap)}%` }} />
      <span className={cn("block h-full", FILL.ret)} style={{ width: `${pct(b.retainedOut, cap)}%` }} />
      {values && b.value != null && <span className={cn("absolute inset-y-0 -ml-px w-[3px]", FILL.val)} style={{ left: `${Math.min(99.5, pct(b.value, cap))}%` }} />}
    </span>
  );
}

/** The legend's colored square (or the thin green line for Frank). */
export function Key({ fill, line, open, children }: { fill?: string; line?: boolean; /** The white of open room. */ open?: boolean; children: ReactNode }) {
  return (
    <span className="mr-3.5 inline-flex items-center gap-[5px] whitespace-nowrap">
      <span className={cn("inline-block h-[11px] rounded-sm", line ? "w-[3px]" : "w-[11px]", open ? "border border-[#9aa6b8] bg-background" : fill)} />
      {children}
    </span>
  );
}

/** One season of a team as a column against the cap: the dashed line on top is the cap, the green line Frank's dollars.
 *  `h` is the column's height in px. */
export function RunwayCol({ b, cap, h, on, values, label, room, plain }: { b: FoSeason; cap: number; h: number; on: boolean; values: boolean; label: string; room: string; /** On the phone's grey strip the columns are white. */ plain?: boolean }) {
  return (
    <span className="block">
      <span className={cn("relative flex flex-col-reverse", on ? "bg-primary/15" : plain ? "bg-background" : "bg-[#f3f5f7] dark:bg-muted")} style={{ height: h, borderTop: "1px dashed #9aa6b8", borderBottom: "1px solid #9aa6b8" }}>
        <span className={cn("block w-full", FILL.sal)} style={{ height: px(b.salaries, cap, h) }} />
        <span className={cn("block w-full", FILL.dead)} style={{ height: px(b.deadCap, cap, h) }} />
        <span className={cn("block w-full", FILL.ret)} style={{ height: px(b.retainedOut, cap, h) }} />
        {values && b.value != null && <span className={cn("absolute -left-[3px] -right-[3px] h-[3px]", FILL.val)} style={{ bottom: Math.min(h - 3, px(b.value, cap, h)) }} />}
      </span>
      <span className="mt-1 block text-center text-[11px] text-muted-foreground">{label}<b className={cn("block font-semibold", on ? NAME_GREEN : "text-foreground")}>{room}</b></span>
    </span>
  );
}

// ── Contract blocks ──────────────────────────────────────────────────────────

export type BlkKind = "sal" | "min" | "tgt" | "dead" | "ret";
const BLK: Record<BlkKind, string> = {
  sal: "bg-secondary text-white",
  /** Counts nothing against the cap this season (a rookie deal in a Minors spot): an outline. */
  min: "bg-background text-secondary shadow-[inset_0_0_0_1px_hsl(var(--secondary))] dark:text-foreground",
  tgt: "bg-[#e9f2e4] text-[#2f6316] shadow-[inset_0_0_0_1px_hsl(var(--primary))] dark:bg-primary/15 dark:text-primary",
  dead: "bg-[#c9463d] text-white",
  ret: "bg-[#e3a13a] text-[#132339]",
};

/** One season of a deal as a block; the first and last seasons round their outer corners, so a deal reads as one bar. */
export function Blk({ kind, st, en, children }: { kind: BlkKind | null; st?: boolean; en?: boolean; children?: ReactNode }) {
  if (!kind) return <span className="block h-[22px]" />;
  return <span className={cn("block h-[22px] text-center text-[11.5px] font-semibold leading-[22px]", BLK[kind], st && "ml-[5px] rounded-l-[4px]", en && "mr-[5px] rounded-r-[4px]")}>{children}</span>;
}

export interface BlockCell { season: number; kind: BlkKind | null; st: boolean; en: boolean; hit: number | null; value: number | null; dead: boolean }

/** A contract's seasons as blocks. A what-if marks a cut's dead money; a target is green. */
export function contractBlocks(c: FoContract): BlockCell[] {
  const covered = c.seasons.map((s) => s.hit != null);
  const first = covered.indexOf(true), last = covered.lastIndexOf(true);
  const kindOf = (s: FoCell): BlkKind => (s.mark === "dead" ? "dead" : c.tried === "target" ? "tgt" : s.hit === 0 ? "min" : "sal");
  return c.seasons.map((s, i) => ({
    season: s.season, kind: s.hit == null ? null : kindOf(s), st: i === first,
    // A deal that runs past the books keeps its open end.
    en: i === last && (s.mark === "dead" || s.season >= c.finalSeason),
    hit: s.hit, value: s.value, dead: s.mark === "dead",
  }));
}

/** Dead money or retained salary by season, each season its own block. */
export function chargeBlocks(ch: FoCharge, seasons: readonly number[]): BlockCell[] {
  return seasons.map((season, i) => { const n = ch.bySeason[i] ?? 0; return { season, kind: n ? (ch.kind === "dead" ? "dead" : "ret") : null, st: true, en: true, hit: n || null, value: null, dead: ch.kind === "dead" }; });
}

/** A row's season cells as blocks: the cap hit in each block, a line under it when `sub` gives one, and the picked
 *  season's column (`on`) tinted for the whole height of the row. */
export function SeasonBlocks({ cells, f, on, sub }: { cells: BlockCell[]; f: FoFmt; on?: number; sub?: (c: BlockCell) => ReactNode }) {
  return (
    <>
      {cells.map((c, i) => (
        <Cell key={c.season} c sep={i === 0} className={cn("flex flex-col justify-center self-stretch px-0", i === on && "bg-primary/[0.09]")}>
          <Blk kind={c.kind} st={c.st} en={c.en}>{c.kind ? f.usd(c.hit) : null}</Blk>
          {c.kind && sub && <Sub>{sub(c)}</Sub>}
        </Cell>
      ))}
    </>
  );
}

/** The type every Front Office page sets. */
export const FO_FRAME = "text-[13px] leading-[1.35] tabular-nums";

/** The Front Office before its page is in: loading rows, or that it did not load with a retry, in the page's own card
 *  on the desktop. */
export function FoWaitingCard({ loading, title, what, compact, onRetry }: { loading: boolean; title: string; what: string; compact: boolean; onRetry: () => void }) {
  const body = loading ? <LoadingRows rows={8} tall /> : <LoadFail what={what} onRetry={onRetry} />;
  return compact
    ? <div className={FO_FRAME} data-testid="front-office">{body}</div>
    : <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office"><Panel><Head title={title} />{body}</Panel></div>;
}
