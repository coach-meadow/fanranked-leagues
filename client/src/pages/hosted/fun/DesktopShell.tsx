import { siteName } from "../../../../../league-site/identity";
/**
 * Desktop shell for fun-league pages (spec §1.9, Yahoo/ESPN pattern): site
 * Header, fantasy sub-nav row (Leagues switcher, section tabs, Share/Pro on
 * the right, league name + invite code beneath), team card with the record
 * on the right and a side card, info strip, stepper + view tabs + period
 * tabs, action row, one full-width table with grouped headers.
 * Rules: Inter text, Bebas headers, no pills, team badges only.
 */
import { useCanHost } from "@/hooks/use-can-host";
import { usePress, PRESS_CLS } from "./usePress";
import { CHAMPION_RING_COLOR, useReigningChampion } from "./reigningChampion";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { KIND_NAME } from "@shared/hosted/funRules";

import { PlayerName } from "./PlayerCard";
import { Link } from "wouter";
import { FOCUS, type StepIntent } from "./AppShell";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Share2, Lock, Star } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { useAdFree } from "@/hooks/use-subscription";
import { PageFrame } from "./PageFrame";
import { teamColorStyle } from "./teamColorStyle";
import { MY_LEAGUES_HREF } from "@/lib/leagueFormats";
import { PageH1Text } from "@/lib/siteHeading";
import { TabTag } from "@/components/leagues/TabTag";
import { GoProLink } from "@/components/pro/GoProLink";
import { FRAME_CARD, FRAME_CELL, FRAME_HEAD, FRAME_TH, FrameHeadProvider, InfoPop, Segmented, useInFrameHead, useLeagueFrame } from "./leagueFrame";
import { CARD_EDGE, TeamLine, useTeamMarks } from "@/components/leagues/look/kit";

/** The site footer sits under every league page; `footer={false}` opts a screen out. */
export function DeskPage({ children, footer = true }: { children: ReactNode; footer?: boolean }) {
  return <PageFrame phone={false} footer={footer}>{children}</PageFrame>;
}

export function Container({ children, wide = false, maxClass }: { children: ReactNode; wide?: boolean; /** overrides the max-width class */ maxClass?: string }) {
  return <div className={`mx-auto w-full px-8 pb-12 pt-5 ${maxClass ?? (wide ? "max-w-[1440px]" : "max-w-[1240px]")}`}>{children}</div>;
}


export function DeskButton({ children, onClick, variant = "primary", h = 36, icon, disabled }: { children: ReactNode; onClick?: () => unknown; variant?: "primary" | "outline" | "navy" | "ghost"; h?: number; icon?: ReactNode; disabled?: boolean }) {
  const { busy, press } = usePress(onClick);
  const cls = variant === "primary" ? "bg-primary text-primary-foreground border-primary" : variant === "navy" ? "bg-secondary text-secondary-foreground border-secondary" : variant === "outline" ? "bg-background text-primary border-primary" : "bg-background text-foreground border-border";
  return (
    <button type="button" onClick={press} disabled={disabled || busy} aria-busy={busy || undefined} className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-4 text-[13px] font-bold disabled:opacity-50 ${FOCUS} ${PRESS_CLS} ${cls}`} style={{ height: h }}>
      {icon}{children}
    </button>
  );
}

/**
 * Desktop league header: the league name and its line sit above the tab strip, the
 * Leagues control is a menu of the member's other leagues. The invite code lives behind Share invite;
 * `code` stays accepted for the callers.
 */
export function FantasyNav<T extends string>({ leagueName, sub, code: _code, tabs, active, onChange, onShare, currentId, actions, leaguesMenu, wrapName = false, subNode, statusRow }: { leagueName: string; sub?: string; code?: string; tabs: { key: T; label: string; /** A word after a new tab's label, in plain colored text ("New"). */ tag?: string }[]; active: T; onChange: (k: T) => void; onShare?: () => void; currentId?: string; /** Header buttons ahead of Share invite (the notifications bell). */ actions?: ReactNode;
  /** A Leagues menu of other leagues in place of the member's hosted leagues (the synced league look, Nov 3 2026). */ leaguesMenu?: ReactNode;
  /** The synced league look's name (slice A2, Nov 22 2026): navy, and a long name wraps instead of clipping. The hosted header keeps its one line. */ wrapName?: boolean;
  /** Drawn in place of `sub` (the synced league look's line led by the host's dot). */ subNode?: ReactNode;
  /** One row between the name and the tab strip (the synced league look's status line). */ statusRow?: ReactNode }) {
  const pro = useAdFree();
  return (
    <div className="border-b border-border bg-background">
      <div className="mx-auto max-w-[1240px] px-8">
        <div className={statusRow ? "flex items-start justify-between gap-6 pt-[22px]" : "flex items-end justify-between gap-6 pb-3 pt-5"}>
          <div className="min-w-0">
            <h1 className={wrapName ? "font-display text-[30px] leading-none text-secondary [overflow-wrap:anywhere] dark:text-foreground" : "truncate font-display text-[30px] leading-none text-foreground"}><PageH1Text>{leagueName}</PageH1Text></h1>
            {subNode ?? (sub && <div className="mt-1.5 text-[13px] text-muted-foreground">{sub}</div>)}
          </div>
          <div className="flex shrink-0 gap-2">
            {actions}
            {onShare && <DeskButton variant="ghost" h={32} icon={<Share2 className="h-3.5 w-3.5" />} onClick={onShare}>Share Invite</DeskButton>}
            {!pro && <GoProLink placement="league_header" variant="button"><DeskButton h={32}>Get {siteName()} Pro</DeskButton></GoProLink>}
          </div>
        </div>
        {statusRow}
        <div className="flex items-center">
          {leaguesMenu ?? <LeaguesMenu currentId={currentId} />}
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={t.key === active} onClick={() => onChange(t.key)} className={`mr-[22px] border-b-[3px] pb-[11px] pt-3 text-sm ${FOCUS} ${t.key === active ? "border-primary font-bold text-foreground" : "border-transparent font-medium text-muted-foreground"}`}>{t.label}<TabTag tag={t.tag} /></button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The member's leagues, one tap away from any league page. Loads when opened; closes on a click outside or Escape. */
function LeaguesMenu({ currentId }: { currentId?: string }) {
  const [open, setOpen] = useState(false);
  const canHost = useCanHost();
  const q = useQuery<any>({ queryKey: ["/api/hosted/leagues"], enabled: open });
  const leagues: any[] = [...(q.data?.leagues ?? [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const line = (l: any) => `${l.kind && (KIND_NAME as any)[l.kind] ? (KIND_NAME as any)[l.kind] : "Dynasty"}${l.mode === "postseason" ? " · October" : ""}${l.seasonYear ? ` ${l.seasonYear}` : ""}${l.id === currentId ? " · you are here" : ""}`;
  return (
    <LeaguesMenuView
      onOpenChange={setOpen}
      loading={q.isLoading}
      empty={!!q.data && leagues.length === 0}
      items={leagues.map((l) => ({ id: l.id, href: `/leagues/fun/${l.number ?? l.id}`, name: l.name, line: line(l), current: l.id === currentId }))}
      footer={(close) => (<>
        <Link href={MY_LEAGUES_HREF} role="menuitem" onClick={close} className="font-semibold text-primary">All leagues</Link>
        {canHost("dynasty") && <Link href="/leagues/new" role="menuitem" onClick={close} className="font-semibold text-primary">Start a league</Link>}
      </>)}
    />
  );
}

/** One row of the Leagues menu. */
export interface LeaguesMenuItem { id: string; href: string; name: string; line: string; current: boolean }

/** One row of a grouped Leagues menu: `dot` is the host's color (a round dot), null for a league FanRanked hosts (a
 *  small square); `star` marks the member's default league. */
export interface LeaguesMenuRow extends LeaguesMenuItem { dot: string | null; star: boolean }
/** A group of the Leagues menu under its own head ("Synced", "Hosted on FanRanked") with its count. */
export interface LeaguesMenuGroup { name: string; count: number; rows: LeaguesMenuRow[] }

/** The grouped menu's rows (the synced league look, slice A2): the dot, the name with the default star, its line, a
 *  check on the league in view. Names and lines wrap. */
function MenuGroups({ groups, close }: { groups: LeaguesMenuGroup[]; close: () => void }) {
  return (<>
    {groups.map((g) => (
      <div key={g.name} role="group" aria-label={g.name}>
        <div className="flex items-center justify-between px-4 pb-1.5 pt-3"><span className="font-display text-[18px] leading-none">{g.name}</span><span className="text-[12px] text-muted-foreground">{g.count}</span></div>
        {g.rows.map((r) => (
          <Link key={r.id} href={r.href} role="menuitem" onClick={close} aria-current={r.current ? "page" : undefined}
            className={`grid min-h-[52px] grid-cols-[10px_minmax(0,1fr)_18px] items-center gap-x-2.5 px-4 py-[7px] hover:bg-card ${r.current ? "bg-primary/5 shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}>
            {r.dot ? <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: r.dot }} /> : <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-primary" />}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className={`text-[13px] leading-tight ${r.current ? "font-bold text-primary" : "font-semibold text-foreground"}`}>{r.name}</span>
              {/* Green, the only accent (slice A4b, Nov 22 2026; the phone's Switch League sheet draws the same star). */}
              {r.star && <Star className="ml-1 inline-block h-3 w-3 align-[-1px] fill-primary text-primary" role="img" aria-label="Default league" />}
              <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{r.line}</span>
            </span>
            <span className="flex justify-end text-primary">{r.current && <Check className="h-4 w-4" role="img" aria-label="The league in view" />}</span>
          </Link>
        ))}
      </div>
    ))}
  </>);
}

/**
 * The Leagues menu itself, from plain props: the hosted list above fills it with the member's hosted
 * leagues, and the synced league look with the viewer's synced leagues. `onOpenChange` lets a caller load its list
 * only once the menu opens; `footer` gets the menu's close for its links. `groups` draws the
 * leagues in groups in place of `items`, and `width` sets the menu's width; without them the menu is today's.
 */
export function LeaguesMenuView({ items, loading, empty, emptyText = "You are not in any leagues yet.", footer, onOpenChange, wrap = false, defaultOpen = false, groups, width }: { items: LeaguesMenuItem[]; loading: boolean; empty: boolean; emptyText?: string; footer: (close: () => void) => ReactNode; onOpenChange?: (open: boolean) => void;
  /** A long league name and its line wrap instead of clipping (AGENTS.md; the synced league look, Nov 3 2026). The hosted menu keeps its one line. */ wrap?: boolean;
  /** The menu starts open (the render tests draw its rows; a click opens it everywhere else). */ defaultOpen?: boolean;
  /** The leagues in groups, each under its head, drawn in place of `items`. */ groups?: LeaguesMenuGroup[];
  /** The open menu's width in pixels (320 when not set). */ width?: number }) {
  const [open, setOpen] = useState(defaultOpen);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  const close = () => setOpen(false);
  const total = groups?.reduce((n, g) => n + g.rows.length, 0) ?? 0;
  return (
    <div ref={box} className="relative mr-6">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`inline-flex items-center gap-1.5 border-b-[3px] border-transparent pb-[9px] pt-3 font-display text-[22px] leading-none text-foreground ${FOCUS}`}>Leagues<ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} /></button>
      {open && (
        <div role="menu" className={`absolute left-0 top-full z-30 mt-1 ${width ? "" : "w-80 "}overflow-hidden rounded-md border border-border bg-background shadow-lg`} style={width ? { width } : undefined}>
          {groups
            ? <div className="flex items-center justify-between border-b border-border px-4 pb-2.5 pt-3.5"><span className="font-display text-[18px] leading-none">Your Leagues</span>{total > 0 && <span className="text-[12px] text-muted-foreground">{total === 1 ? "1 League" : `${total} Leagues`}</span>}</div>
            : <div className="border-b border-border/70 px-3.5 py-2 text-[11px] font-bold text-muted-foreground">Your Leagues</div>}
          {loading && <div className="px-3.5 py-3 text-[13px] text-muted-foreground">Loading.</div>}
          {groups ? <MenuGroups groups={groups} close={close} /> : items.map((l) => (
            <Link key={l.id} href={l.href} role="menuitem" onClick={close} className={`block border-b border-border/70 px-3.5 py-2.5 hover:bg-card ${l.current ? "bg-primary/10" : ""}`}>
              <div className={`${wrap ? "[overflow-wrap:anywhere]" : "truncate"} text-[13px] ${l.current ? "font-bold text-primary" : "font-semibold text-foreground"}`}>{l.name}</div>
              <div className={`${wrap ? "[overflow-wrap:anywhere]" : "truncate"} text-[11.5px] text-muted-foreground`}>{l.line}</div>
            </Link>
          ))}
          {empty && <div className="px-3.5 py-3 text-[13px] text-muted-foreground">{emptyText}</div>}
          <div className={groups ? "flex flex-wrap gap-x-[18px] gap-y-1 border-t border-border px-4 py-3 text-[13px]" : "flex items-center justify-between px-3.5 py-2.5 text-[13px]"}>
            {footer(close)}
          </div>
        </div>
      )}
    </div>
  );
}

/** The desktop card's classes, for a screen that must keep one element on both sides of the breakpoint (W129). */
export const CARD_CLS = `mb-4 ${CARD_EDGE}`;
/** The setup wizard's card: overflow-clip still rounds the corners but makes no scroll container, so the Keeper Preview inside can stick to the window. */
export const CARD_CLIP_CLS = CARD_CLS.replace("overflow-hidden", "overflow-clip");

/** `style`: a card that takes its own fill (the team card on a team color). */
export function Card({ children, className = "", style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const frame = useLeagueFrame();
  return <div className={`${frame ? FRAME_CARD[frame] : CARD_CLS} ${className}`} style={style}>{children}</div>;
}

/** The one desktop card header: the module title in the display face, Title Case, a rule
 *  under it, and on the right at most view tabs plus one link or one button. Every format's cards use it. `info`: what
 *  the module's marks mean, behind an "i" beside the title. On the League tab the head follows the column's frame.
 */
export function CardHead({ title, right, pad = "px-6", info }: { title: ReactNode; right?: ReactNode; pad?: string; info?: ReactNode }) {
  const frame = useLeagueFrame();
  const tip = info ? <InfoPop>{info}</InfoPop> : null;
  if (frame) {
    return (
      <FrameHeadProvider value>
        <div className={`flex flex-wrap items-center gap-x-3.5 gap-y-1.5 ${FRAME_HEAD[frame]}`}>
          <span className="mr-auto inline-flex items-center gap-2"><span className={`font-display text-[24px] leading-none ${frame === "open" ? "text-secondary dark:text-foreground" : ""}`}>{title}</span>{tip}</span>
          {right}
        </div>
      </FrameHeadProvider>
    );
  }
  return <div className={`flex min-h-12 items-center justify-between gap-4 border-b border-border ${pad}`}>{tip ? <span className="inline-flex items-center gap-2"><span className="py-3 font-display text-[22px] leading-none">{title}</span>{tip}</span> : <span className="py-3 font-display text-[22px] leading-none">{title}</span>}{right}</div>;
}

/**
 * `color` (Team Page Views, Oct 29 2026): the team's own color fills the card (teamColorStyle); null keeps the plain
 * card. On a color, muted text inside the links (Trades Closed) takes the block's sub-text and outlined buttons
 * (Share Card) its outline, and the side panel keeps the site's own text.
 * Under the synced league look's "none" marks (slice A1, Nov 22 2026) the circle goes and `teamId`'s manager sits
 * under the name.
 */
export function TeamCard({ teamId, initials, name, meta, links, big, bigSub, side, logo, nameText, color, wrapName = false }: { /** names the manager under "none" marks */ teamId?: string | null; initials: string; name: ReactNode; meta: string; links?: ReactNode; big?: string; bigSub?: string; side?: ReactNode; logo?: string | null; nameText?: string; color?: string | null;
  /** A long team name wraps instead of clipping (AGENTS.md; the synced league look, Nov 3 2026). */ wrapName?: boolean }) {
  const champion = useReigningChampion();
  const { marks, managerOf } = useTeamMarks();
  const circles = marks === "avatar";
  const tone = teamColorStyle(color);
  const subCls = tone ? "text-[color:var(--tb-sub)]" : "text-muted-foreground";
  const nameEl = <div className={`flex items-center gap-2 font-display text-[40px] leading-none${circles ? "" : " font-normal"}`}><span className={wrapName ? "min-w-0 [overflow-wrap:anywhere]" : "truncate"}>{name}</span></div>;
  return (
    <Card style={tone ?? undefined}>
      <div className="flex flex-wrap items-center gap-5 px-6 py-[22px]">
        {circles && <div title={nameText ?? (typeof name === "string" ? name : undefined)} className={`flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-full text-[22px] font-bold ${teamId && teamId === champion ? `ring-[3px] ${CHAMPION_RING_COLOR} ` : ""}${tone ? "bg-[color:var(--tb-ava-bg)] text-white" : "bg-secondary text-secondary-foreground"}`}>{logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : initials}</div>}
        <div className="min-w-[220px] flex-1">
          {circles ? nameEl : <TeamLine name={nameEl} manager={teamId ? managerOf(teamId) : null} />}
          <div className={`mt-2 text-[13px] ${subCls}`}>{meta}</div>
          {links && <div className={`mt-1.5 flex gap-4 text-[13px] font-semibold ${tone ? "text-[color:var(--tb-accent)] [&_.border-border]:border-[color:var(--tb-btn-line)] [&_.text-muted-foreground]:text-[color:var(--tb-sub)]" : "text-primary"}`}>{links}</div>}
        </div>
        {big != null && (
          <div className="ml-auto pr-4 text-right">
            <div className="font-display text-[38px] leading-none tabular-nums">{big}</div>
            <div className={`mt-1 text-[13px] ${subCls}`}>{bigSub}</div>
          </div>
        )}
        {side && <div className={`w-full overflow-hidden rounded-[9px] border border-border bg-card xl:w-[300px] ${tone ? "text-foreground" : ""}`}>{side}</div>}
      </div>
    </Card>
  );
}

export function SideCardHead({ children }: { children: ReactNode }) {
  return <div className="border-b border-border/70 px-3.5 py-2.5 text-center text-xs font-bold">{children}</div>;
}

export function InfoStrip({ items }: { items: ReactNode[] }) {
  return <Card><div className="flex flex-wrap gap-x-7 gap-y-1 px-6 py-3 text-[13px]">{items.map((it, i) => <span key={i}>{it}</span>)}</div></Card>;
}

export function DeskStepper({ label, onPrev, onNext, prevIntent, nextIntent }: { label: string; onPrev?: () => void; onNext?: () => void; prevIntent?: StepIntent; nextIntent?: StepIntent }) {
  return (
    <span className="inline-flex h-9 items-center rounded-md border border-border bg-background px-1">
      <button type="button" onClick={onPrev} {...prevIntent} className="flex px-2" aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
      <span className="border-x border-border px-3 text-[13px] font-semibold leading-[34px]">{label}</span>
      <button type="button" onClick={onNext} {...nextIntent} className="flex px-2" aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
    </span>
  );
}

export function ViewTabs<T extends string>({ items, active, onChange }: { items: { key: T; label: string }[]; active: T; onChange?: (k: T) => void }) {
  const segmented = useInFrameHead();
  if (segmented) return <Segmented items={items} active={active} onChange={onChange} />;
  return (
    <div className="flex">
      {items.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === active} onClick={() => onChange?.(t.key)} className={`mr-5 whitespace-nowrap border-b-2 pb-[7px] pt-[9px] text-[13px] ${FOCUS} ${t.key === active ? "border-primary font-bold text-foreground" : "border-transparent font-medium text-muted-foreground"}`}>{t.label}</button>
      ))}
    </div>
  );
}

export function DeskControls({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-6 pt-2.5">{children}</div>;
}

export function PeriodTabs<T extends string>({ items, active, onChange }: { items: { key: T; label: string }[]; active: T; onChange?: (k: T) => void }) {
  return (
    <div className="flex gap-[18px] border-t border-border/70 bg-card px-6 py-[9px] text-[13px]">
      {items.map((t) => <button key={t.key} type="button" onClick={() => onChange?.(t.key)} className={t.key === active ? "font-bold text-foreground" : "font-medium text-muted-foreground"}>{t.label}</button>)}
    </div>
  );
}

export function ActionRow({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return <div className="flex items-center justify-between px-6 py-3.5"><div className="flex gap-2">{left}</div><div className="flex gap-2">{right}</div></div>;
}

export interface Col { key: string; label: string; align?: "l" | "r" | "c"; sep?: boolean; width?: string; /** With `onSort` on the table: this column's header is not a sort control (the player column). */ noSort?: boolean }
/** A table's sorted column and direction (DeskTable `sort`). */
export interface DeskSort { key: string; dir: "asc" | "desc" }
export interface Group { label: string; span: number }
export interface DeskRow { key: string; cells: Record<string, ReactNode>; dim?: boolean; className?: string; after?: ReactNode }
/** Rows under their own named band (DeskTable `sections`). */
export interface DeskSection { label: string; rows: DeskRow[] }

export function DeskTable({ groups, cols, rows = [], sections, footer, titleCaseHeads = false, sort, onSort }: { groups?: Group[]; cols: Col[]; rows?: DeskRow[];
  /** Rows in named groups: each group opens with a band holding its name over the first two columns and the other columns' labels beside it, in place of the one header. Omitted, the table draws exactly as before. */ sections?: DeskSection[]; footer?: ReactNode;
  /** The headers in Title Case as written, bold, never uppercase or letter-spaced (AGENTS.md; the synced league look, Nov 3 2026). */ titleCaseHeads?: boolean;
  /** Sortable headers (the synced league look's Start/Sit, Nov 4 2026): every column but those marked `noSort` becomes a button, the sorted one carries an arrow and a band down its cells. Both omitted, the table draws exactly as before. */ sort?: DeskSort | null; onSort?: (key: string) => void }) {
  // On the League tab a table takes its column's frame: Title Case heads, the frame's side padding, flush first and last cells.
  const frame = useLeagueFrame();
  const edge = (i: number) => (frame ? `${i === 0 ? `${FRAME_CELL[frame].first} ` : ""}${i === cols.length - 1 ? `${FRAME_CELL[frame].last} ` : ""}` : "");
  const footPad = frame === "open" ? "px-0" : frame ? "px-5" : "px-6";
  const headCase = titleCaseHeads || frame ? "font-bold" : "font-semibold uppercase tracking-wide";
  const drawRow = (r: DeskRow, i: number) => (
    <Fragment key={r.key}>
    <tr className={`${i % 2 ? "bg-card" : ""} ${r.dim ? "opacity-45" : ""} ${r.className ?? ""}`}>
      {cols.map((c, ci) => <td key={c.key} className={`${edge(ci)}whitespace-nowrap border-b border-border/70 px-2.5 ${sections ? "py-2" : "py-2.5"} text-[13px] ${c.align === "r" ? "text-right tabular-nums" : c.align === "c" ? "text-center tabular-nums" : ""} ${c.sep ? "border-l border-border/70" : ""}${onSort && !c.noSort && sort?.key === c.key ? " bg-muted/60" : ""}`}>{r.cells[c.key] ?? ""}</td>)}
    </tr>
    {r.after && <tr><td colSpan={cols.length} className="p-0">{r.after}</td></tr>}
    </Fragment>
  );
  if (sections) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <colgroup>{cols.map((c) => <col key={c.key} style={c.width ? { width: c.width } : undefined} />)}</colgroup>
          {sections.map((sec) => (
            <tbody key={sec.label}>
              <tr className="bg-muted">
                <th scope="colgroup" colSpan={2} className={`whitespace-nowrap border-b border-border py-1.5 ${frame ? FRAME_CELL[frame].first : "pl-6"} pr-2.5 text-left font-display text-[18px] font-normal leading-6`}>{sec.label}</th>
                {cols.slice(2).map((c, k) => <th key={c.key} scope="col" className={`${edge(k + 2)}whitespace-nowrap border-b border-border px-2.5 py-1.5 text-[11px] font-bold text-foreground/70 ${c.align === "r" ? "text-right" : "text-left"}`}>{c.label}</th>)}
              </tr>
              {sec.rows.map(drawRow)}
            </tbody>
          ))}
        </table>
        {footer && <div className={`${footPad} py-2.5 text-[11px] text-muted-foreground`}>{footer}</div>}
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          {groups && (
            <tr>
              {groups.map((g, i) => <th key={i} colSpan={g.span} className={`bg-background px-2.5 py-1.5 text-center text-[11px] ${headCase} text-muted-foreground ${i > 0 ? "border-l border-border/70" : ""} border-b border-border/70`}>{g.label}</th>)}
            </tr>
          )}
          <tr>
            {cols.map((c, ci) => {
              const sortable = !!onSort && !c.noSort;
              const on = sortable && sort?.key === c.key;
              return <th key={c.key} style={c.width ? { width: c.width } : undefined} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined} className={`${edge(ci)}whitespace-nowrap border-b ${frame ? `${FRAME_TH[frame]} px-2.5 py-2 text-[12px] ${headCase}` : `border-border ${on ? "bg-muted" : "bg-card"} px-2.5 py-2 text-[11px] ${headCase} text-muted-foreground`} ${c.align === "r" ? "text-right" : c.align === "c" ? "text-center" : "text-left"} ${c.sep ? "border-l border-border/70" : ""}`}>{sortable ? <button type="button" onClick={() => onSort!(c.key)} className={`font-bold ${on ? "text-foreground" : ""}`}>{c.label}{on ? (sort!.dir === "asc" ? " ▲" : " ▼") : ""}</button> : c.label}</th>;
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map(drawRow)}
        </tbody>
      </table>
      {footer && <div className={`${footPad} py-2.5 text-[11px] text-muted-foreground`}>{footer}</div>}
    </div>
  );
}

/**
 * A name cell. A TEAM (no player id) keeps its picture or initials circle, the way the
 * League home shows teams. A PLAYER (an id or a player href) is the roster's two-line
 * cell, name over badge and positions, no circle.
 */
export function PlayerCell({ id, name, team, club, sub, line, href, logo, player = false, small = false }: { id?: string; name: string; team?: string;
  /** Where a player no MLB club holds plays, as the server sends it; the badge prints it in place of the team. */ club?: string | null; sub?: string; line?: ReactNode; href?: string; logo?: string | null;
  /** A player with no FanRanked id (a synced player the host names but FanRanked has not matched): the player cell, name as text. */ player?: boolean;
  /** A smaller team circle, for a long table of teams (division standings). */ small?: boolean }) {
  const ini = name.split(" ").map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  const circle = !id && !href && !player;
  return (
    <div className="flex items-center gap-2.5">
      {circle && <div className={`flex ${small ? "h-8 w-8" : "h-10 w-10"} shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted ${small ? "text-[11px]" : "text-xs"} font-bold text-muted-foreground`}>{logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : ini}</div>}
      <div>
        <div className="font-semibold text-primary">{id ? <PlayerName id={id} name={name} /> : href ? <Link href={href}>{name}</Link> : name}</div>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{team && <TeamBadge team={team} club={club} />}{sub}</div>
        {line && <div className="mt-px text-[11px] text-muted-foreground">{line}</div>}
      </div>
    </div>
  );
}

export function LineupDot({ n }: { n: number | string }) {
  return <span className="inline-flex h-[15px] w-[15px] items-center justify-center rounded-full bg-primary align-middle text-[10px] font-bold text-primary-foreground">{n}</span>;
}

export function ProNote({ text }: { text: string }) {
  const pro = useAdFree();
  if (pro) return null;
  return (
    <GoProLink placement="league_lock" variant="note">
      <div className="mx-6 my-3 flex items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary"><Lock className="h-3.5 w-3.5" /><span className="flex-1">{text}</span><span className="text-[11px] underline">Get Pro</span></div>
    </GoProLink>
  );
}

// Radio lives in ./Radio (the row pieces draw it too, and must not import this shell).
export { Radio } from "./Radio";
