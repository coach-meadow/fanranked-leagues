/**
 * App shell for fun-league screens (spec §1.9): slim title bar, uppercase
 * section tabs (Bebas), team block, date stepper + select box, roster rows
 * aligned to a column header, bottom tab bar. Inter for
 * text, Bebas for headers, no pills (team badge excepted), nothing scrolls
 * sideways on a phone, no cards inside cards.
 */
import { usePress, PRESS_CLS } from "./usePress";
import { useChampionRing } from "./reigningChampion";
import { type ComponentType, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clientNow, sampleToday } from "@/lib/sampleMode";

import { errMsg } from "@/lib/errMsg";
import { etDate } from "@shared/hosted/etTime";
import { dateText, localDateText } from "@shared/textFormat";
import { Link, useLocation } from "wouter";
import { ChevronDown, ChevronLeft, ChevronRight, Lock, MessageSquare, X, type LucideIcon } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { useAdFree } from "@/hooks/use-subscription";
import { Header, Footer } from "@/lib/siteFrame";
import { fitFontSize } from "./fitFont";
import { LeagueViewAsBanner } from "./ViewAsBanner";
import { PageFrame } from "./PageFrame";
import { teamColorStyle } from "./teamColorStyle";
import { GoProLink } from "@/components/pro/GoProLink";
import { FOCUS } from "@/lib/focusRing";
import { TeamLine, useTeamMarks } from "@/components/leagues/look/kit";

/** Keyboard focus ring for every shell control; the string itself lives in lib/focusRing.ts. */
export { FOCUS };

/** Shrink to fit: the size that fits, measured in the element's own font, so the first paint is right. */
export function useFitFont(text: string, max: number, min: number, reserve = 0) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(max);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = document.createElement("canvas").getContext("2d"); } catch { ctx = null; }
    const family = getComputedStyle(el).fontFamily || "sans-serif";
    const fit = () => {
      const measure = (px: number) => { if (ctx) { ctx.font = `${px}px ${family}`; return ctx.measureText(text).width; } return text.length * px * 0.45; };
      // Three pixels of slack keeps the ellipsis away.
      setSize(fitFontSize(el.clientWidth - reserve - 3, measure, max, min));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, max, min, reserve]);
  return { ref, size };
}

export function TitleBar({ title, backHref = "/leagues", right, onBack, onClose }: { title: string; backHref?: string; right?: ReactNode | null; /** A screen inside the league (the matchup) closes with this instead of leaving. */ onBack?: () => void; /** A Close box at the right, drawn like Back (W094); used when `right` is not given. */ onClose?: () => void }) {
  // One 44px bar on every phone screen (was 52px), so the content below gets the room. The name
  // shrinks from 19 to a 15 floor before it truncates; the square buttons in it are 32px.
  const fit = useFitFont(title, 19, 15);
  return (
    <div className="flex h-11 items-center justify-between gap-2 border-b border-border bg-background px-3 [&_.h-9]:h-8 [&_.w-9]:w-8">
      {onBack ? (
        // The global 44px button floor made this box fill the whole bar and sit cut off at its top; it
        // draws at the bar's 32px like the Link back box, and HIT keeps the 44px tap area around it.
        <button type="button" onClick={onBack} aria-label="Back" data-no-touch-target="" className={`${HIT} flex h-9 w-9 items-center justify-center rounded-md border border-border text-foreground`}>
          <ChevronLeft className="h-[18px] w-[18px]" />
        </button>
      ) : (
      <Link href={backHref} aria-label="Back to leagues">
        <span className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-foreground">
          <ChevronLeft className="h-[18px] w-[18px]" />
        </span>
      </Link>
      )}
      <div ref={fit.ref} className="flex min-w-0 flex-1 items-center justify-center gap-1 font-display leading-none" style={{ fontSize: fit.size }}>
        <span className="truncate">{title}</span>
      </div>
      {right === undefined && onClose ? (
        // Drawn like Back so the phone's 44px button floor does not grow it past the bar's 32px boxes (W094).
        <button type="button" onClick={onClose} aria-label="Close" data-no-touch-target="" className={`${HIT} flex h-9 w-9 items-center justify-center rounded-md border border-border text-foreground`}>
          <X className="h-[18px] w-[18px]" />
        </button>
      ) : right === undefined ? <span className="flex h-9 w-9 items-center justify-center rounded-md border border-border"><MessageSquare className="h-[18px] w-[18px]" /></span> : right === null ? <span className="h-9 w-9" /> : right}
    </div>
  );
}

export function SectionTabs<T extends string>({ items, active, onChange }: { items: { key: T; label: string }[]; active: T; onChange: (k: T) => void }) {
  return (
    <div className="flex border-b border-border px-2" role="tablist">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="tab"
          aria-selected={it.key === active}
          onClick={() => onChange(it.key)}
          className={`flex-1 border-b-[3px] pb-2 pt-[11px] text-center font-display text-[19px] leading-none ${FOCUS} ${it.key === active ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Phone tab bar. Sticks to the bottom of the viewport so every tab stays within thumb reach on a long page; `badge` draws an unread dot. */
export function BottomBar({ items, active, onChange }: { items: { key: string; label: string; icon: LucideIcon | ComponentType<{ className?: string }>; href?: string; badge?: boolean }[]; active: string; onChange?: (k: string) => void }) {
  const [, navigate] = useLocation();
  // The body
  // class lets index.css lift the video clear of the bar while one is on screen.
  useEffect(() => {
    document.body.classList.add("fr-has-bottom-bar");
    return () => document.body.classList.remove("fr-has-bottom-bar");
  }, []);
  // The bar's own height as --fr-bottom-bar-h, so a bar that pins above it (the phone keepers Save) sits right on it.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--fr-bottom-bar-h", `${el.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => { ro?.disconnect(); document.documentElement.style.removeProperty("--fr-bottom-bar-h"); };
  }, []);
  return (
    // --fr-ad-footer-h is its height
    // (RaptiveFooterInset, 0 with no ad): the bar pins that far up and leaves the same room below the page.
    <nav ref={navRef} aria-label="League sections" className="sticky z-20 order-last mt-auto flex gap-1 border-t border-border bg-background px-2.5 pb-5 pt-2 safe-area-inset-bottom after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[var(--fr-ad-footer-h,0px)] after:bg-background after:content-['']" style={{ bottom: "var(--fr-ad-footer-h, 0px)", marginBottom: "var(--fr-ad-footer-h, 0px)" }}>
      {items.map((it) => {
        const a = it.key === active;
        return (
          <button
            key={it.key}
            type="button"
            onClick={() => (it.href ? navigate(it.href) : onChange?.(it.key))}
            aria-current={a ? "page" : undefined}
            className={`flex flex-1 flex-col items-center gap-[3px] rounded-md py-1.5 ${FOCUS} ${a ? "text-primary" : "text-muted-foreground"}`}
          >
            <span className="relative"><it.icon className="h-[22px] w-[22px]" />{it.badge && <span className="absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background" aria-label="Unread" />}</span>
            {/* The tab labels in Bebas; unselected labels navy, icons stay gray. */}
            <span className={`font-display text-[14px] leading-none tracking-[0.03em] ${a ? "" : "text-secondary"}`}>{it.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** `onTeamColor`: inside a colored team block, the circle takes the block's avatar fill (--tb-ava-bg) with white initials.
 *  `teamId`: the team the circle is; the reigning champion's wears a gold ring (reigningChampion.ts). */
export function Avatar({ text, size = 48, muted = false, src, title, onTeamColor = false, textSize, teamId }: { text: string; size?: number; muted?: boolean; src?: string | null; title?: string; onTeamColor?: boolean; /** The initials' size in px, when the size's own scale reads too small. */ textSize?: number; teamId?: string | null }) {
  const ring = useChampionRing(teamId, size);
  const label = ring && title ? `${title}, Reigning Champion` : title;
  return (
    <div
      title={label}
      aria-label={label}
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold ${ring ? `${ring} ` : ""}${onTeamColor ? "bg-[color:var(--tb-ava-bg)] text-white" : muted ? "bg-muted text-muted-foreground" : "bg-secondary text-secondary-foreground"}`}
      style={{ width: size, height: size, fontSize: textSize ?? Math.round(size * 0.31) }}
    >
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : text}
    </div>
  );
}

/**
 * `line`: the record under the name in green with the rank beside it, in place of the right-hand block, so the name keeps the full width.
 * `color`: the team's own color fills the block (teamColorStyle); null keeps the plain block.
 * `flush`: no gap above a colored block (the Team Settings preview, which sits in its own frame).
 * Under the synced league look's "none" marks the circle goes and `teamId`'s manager sits
 * under the name.
 */
export function TeamBlock({ teamId, name, sub, bigValue, bigLabel, initials, logo, nameText, line, color, flush = false, after }: { /** names the manager under "none" marks */ teamId?: string | null; name: ReactNode; sub: string; bigValue?: string; bigLabel?: string; initials: string; logo?: string | null; nameText?: string; line?: { value: string; sub: string }; color?: string | null; flush?: boolean;
  /** A link at the end of the points line. */
  after?: ReactNode }) {
  const { marks, managerOf } = useTeamMarks();
  const circles = marks === "avatar";
  const text = nameText ?? (typeof name === "string" ? name : "");
  // The team name shrinks from 26 to a 16 floor before it truncates; the picker's chevron keeps its room.
  const fit = useFitFont(text, 26, 16, typeof name === "string" ? 0 : 30); // the picker: 20px chevron, 6px gap, 4px padding
  const tone = teamColorStyle(color);
  const subCls = tone ? "text-[color:var(--tb-sub)]" : "text-muted-foreground";
  return (
    <div className={tone ? `flex items-center gap-3 px-4 pb-3.5 pt-3.5 ${flush ? "" : "mt-2"}` : "flex items-center gap-3 px-4 pb-2.5 pt-3.5"} style={tone ?? undefined}>
      {circles && <Avatar text={initials} src={logo} title={nameText ?? (typeof name === "string" ? name : undefined)} onTeamColor={!!tone} teamId={teamId} />}
      <div className="min-w-0 flex-1">
        {circles
          ? <div ref={fit.ref} className="truncate font-display leading-none" style={{ fontSize: fit.size }}>{name}</div>
          : <TeamLine name={<div ref={fit.ref} className="truncate font-display font-normal leading-none" style={{ fontSize: fit.size }}>{name}</div>} manager={teamId ? managerOf(teamId) : null} />}
        {line
          ? <div className="mt-[5px] flex flex-wrap items-baseline gap-x-2"><span className={`font-display text-[20px] leading-none tabular-nums ${tone ? "text-[color:var(--tb-accent)]" : "text-primary"}`}>{line.value}</span><span className={`text-xs ${subCls}`}>{line.sub}</span>{after}</div>
          : <div className={`mt-1 flex flex-wrap items-baseline gap-x-2 text-xs ${subCls}`}><span>{sub}</span>{after}</div>}
      </div>
      {bigValue != null && !line && (
        <div className="text-right">
          <div className="font-display text-[28px] leading-none tabular-nums">{bigValue}</div>
          <div className={`text-xs ${subCls}`}>{bigLabel}</div>
        </div>
      )}
    </div>
  );
}

export type StepIntent = { onPointerEnter?: () => void; onPointerDown?: () => void; onFocus?: () => void };
/** `prevIntent` / `nextIntent` (speed pass, Sep 26 2026): prefetch handlers for the step each arrow leads to. */
export function Stepper({ label, onPrev, onNext, prevIntent, nextIntent, dense = false }: { label: string; onPrev?: () => void; onNext?: () => void; prevIntent?: StepIntent; nextIntent?: StepIntent; /** The team page date row keeps the stepper, Today and the range on one line. */ dense?: boolean }) {
  const arrow = dense ? "h-8 w-7" : "h-8 w-8";
  return (
    <div className={`flex ${dense ? "h-9 min-w-0 basis-0" : "h-10"} flex-1 items-center justify-between rounded-md border border-border px-1`}>
      <button type="button" onClick={onPrev} {...prevIntent} className={`flex ${arrow} shrink-0 touch-manipulation items-center justify-center ${HIT}`} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
      <span className={`whitespace-nowrap font-semibold ${dense ? "px-1 text-[13px]" : "px-2.5 text-sm"}`}>{label}</span>
      <button type="button" onClick={onNext} {...nextIntent} className={`flex ${arrow} shrink-0 touch-manipulation items-center justify-center ${HIT}`} aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}

export function SelectBox({ label, onClick }: { label: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-10 min-w-[112px] items-center justify-between gap-1.5 rounded-md border border-border px-3 text-sm font-semibold">
      {label}<ChevronDown className="h-3.5 w-3.5" />
    </button>
  );
}

export function Controls({ children }: { children: ReactNode }) {
  return <div className="flex gap-2 px-4 pb-2.5 pt-2">{children}</div>;
}

/** Column header strip: first column is the row identity, the rest right-aligned stats. */
export function ColHead({ cols, first = 88 }: { cols: string[]; first?: number }) {
  return (
    <div className="grid border-b border-border/70 bg-card px-4 py-1.5 text-[11px] font-bold text-muted-foreground" style={{ gridTemplateColumns: `${first}px ${cols.map(() => "minmax(0,1fr)").join(" ")}` }}>
      <span />
      {cols.map((c) => <span key={c} className="text-right">{c}</span>)}
    </div>
  );
}

export function StatLine({ first, vals, boldIdx, firstW = 88 }: { first?: string; vals: (string | number)[]; boldIdx?: number; firstW?: number }) {
  return (
    <div className="grid items-center pt-0.5" style={{ gridTemplateColumns: `${firstW}px ${vals.map(() => "minmax(0,1fr)").join(" ")}` }}>
      <span className="text-[11px] text-muted-foreground">{first ?? ""}</span>
      {vals.map((v, i) => (
        <span key={i} className={`text-right text-sm tabular-nums ${i === boldIdx ? "font-bold text-primary" : ""}`}>{v}</span>
      ))}
    </div>
  );
}

export function PosBubble({ pos }: { pos: string }) {
  return <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[13px] font-bold text-primary">{pos}</div>;
}

export function Headshot({ name }: { name: string }) {
  const ini = name.split(" ").map((s) => s[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  return <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">{ini}</div>;
}

export function LineupDot({ n }: { n: number | string }) {
  return <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{n}</span>;
}

export interface RosterRowProps {
  pos: string;
  name: string;
  /** Playoff readiness A2: what renders in the name slot when it is more than text (a PlayerName that opens the card). */
  nameNode?: ReactNode;
  team?: string;
  sub?: string;
  game?: ReactNode;
  vals?: (string | number)[];
  first?: string;
  boldIdx?: number;
  right?: ReactNode;
  zebra?: boolean;
  dim?: boolean;
  onClick?: () => void;
}

export function RosterRow({ pos, name, nameNode, team, sub, game, vals, first, boldIdx, right, zebra, dim, onClick }: RosterRowProps) {
  return (
    <div onClick={onClick} className={`border-b border-border/70 px-4 pb-2 pt-2.5 ${zebra ? "bg-card" : ""} ${dim ? "opacity-50" : ""} ${onClick ? "cursor-pointer" : ""}`}>
      <div className="flex items-center gap-2.5">
        <PosBubble pos={pos} />
        <Headshot name={name} />
        <div className="min-w-0 flex-1">
          {/* AGENTS.md: never clip a player name; outside a table it wraps rather than truncating. */}
          <div className="break-words text-[15px] font-bold">{nameNode ?? name}</div>
          <div className="mt-px flex items-center gap-1.5 text-xs text-muted-foreground">{team && <TeamBadge team={team} />}{sub}</div>
          {game && <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">{game}</div>}
        </div>
        {right}
      </div>
      {vals && <StatLine first={first} vals={vals} boldIdx={boldIdx} />}
    </div>
  );
}

export function EmptyState({ title, line }: { title: string; line: string }) {
  return (
    <div className="px-4 py-7 text-center">
      <div className="font-display text-[18px] leading-none">{title}</div>
      <div className="mx-auto mt-1.5 max-w-xs text-[13px] leading-relaxed text-muted-foreground">{line}</div>
    </div>
  );
}

/** A 44 px tap target on a control drawn smaller (hardening plan 2.4): the pseudo-element takes the taps around it. */
export const HIT = "relative before:absolute before:-inset-1.5 before:content-['']";
/**
 * A tap area at least 44 px tall around a one-line name in a list row (a player name marked noTouchTarget, Keeper and
 * Dynasty Values phone pass, Nov 4 2026): 13 px above and below, so the row keeps its height.
 */
export const HIT_ROW = "relative before:absolute before:-inset-x-1 before:-inset-y-[13px] before:content-['']";

/** The phone module head (Bebas 20 since Sep 22 2026, the desktop CardHead's sibling): Title Case, one thing on the right. */
export function Section({ label, right }: { label: string; right?: ReactNode }) {
  return <div className="flex items-center justify-between border-t border-border bg-card px-4 pb-2 pt-3"><span className="font-display text-[20px] leading-none">{label}</span>{right}</div>;
}

/** One-line Pro lock (never a blurred card). */
export function ProRow({ text }: { text: string }) {
  const pro = useAdFree();
  if (pro) return null;
  return (
    <GoProLink placement="league_lock" variant="row">
      <div className="mx-4 mt-2.5 flex items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary">
        <Lock className="h-3.5 w-3.5" /><span className="flex-1">{text}</span><span className="text-[11px] underline">Get Pro</span>
      </div>
    </GoProLink>
  );
}

/** The row-level button. `size="xs"` fits a Section's right slot; `variant="ghost"` is the text-only look (hardening plan 2.3).
 *  `variant="navy"` is the secondary (navy) fill, the same look as DeskButton's navy. */
export function SmallButton({ children, onClick, disabled, variant = "primary", size = "sm", className = "" }: { children: ReactNode; onClick?: () => unknown; disabled?: boolean; variant?: "primary" | "navy" | "outline" | "ghost"; size?: "sm" | "xs"; className?: string }) {
  const { busy, press } = usePress(onClick);
  const look = variant === "primary" ? "bg-primary text-primary-foreground" : variant === "navy" ? "bg-secondary text-secondary-foreground" : variant === "outline" ? "border border-border bg-background" : "text-primary";
  const dims = size === "xs" ? "h-8 -my-1 px-2 text-[12px]" : "h-8 px-3.5 text-xs";
  return (
    <button type="button" onClick={press} disabled={disabled || busy} aria-busy={busy || undefined} className={`${HIT} ${FOCUS} ${PRESS_CLS} inline-flex items-center justify-center whitespace-nowrap rounded-md font-bold disabled:opacity-50 ${dims} ${look} ${className}`}>
      {children}
    </button>
  );
}

/** The two actions at the foot of a sheet (hardening plan 2.3): the way out on the left, the verb on the right. */
export function SheetActions({ children, className = "mt-3" }: { children: ReactNode; className?: string }) {
  return <div className={`${className} grid grid-cols-2 gap-2`}>{children}</div>;
}

/** A full-width action. Its label keeps clear of the edges and wraps to a second line when it is long. */
export function BigButton({ children, onClick, disabled, variant = "primary" }: { children: ReactNode; onClick?: () => unknown; disabled?: boolean; variant?: "primary" | "secondary" | "outline" | "destructive" }) {
  const { busy, press } = usePress(onClick);
  const cls = variant === "primary" ? "bg-primary text-primary-foreground" : variant === "secondary" ? "bg-secondary text-secondary-foreground" : variant === "destructive" ? "bg-destructive text-white" : "border border-border bg-background";
  return (
    <button type="button" onClick={press} disabled={disabled || busy} aria-busy={busy || undefined} className={`flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-center text-sm font-bold leading-tight disabled:opacity-50 ${FOCUS} ${PRESS_CLS} ${cls}`}>
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ items, value, onChange, className, dense = false, "aria-label": ariaLabel }: { items: { key: T; label: string }[]; value: T; onChange: (k: T) => void; className?: string; /** A shorter pill with the label on one line, for team names. */ dense?: boolean; /** Names the group for a screen reader when no visible label does. */ "aria-label"?: string }) {
  return (
    <div className={`${className ?? ""} flex rounded-md border border-border p-[3px]`} role="group" aria-label={ariaLabel}>
      {items.map((it) => (
        <button key={it.key} type="button" aria-pressed={it.key === value} onClick={() => onChange(it.key)} title={it.label} className={`min-w-0 flex-1 rounded font-semibold ${dense ? "line-clamp-2 px-2 py-0.5 text-[11px] leading-[1.15] [overflow-wrap:anywhere]" : "py-2 text-[13px]"} ${FOCUS} ${it.key === value ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Phone shell. On desktop the same column sits under the site header inside a bordered card. */
/** The site footer sits under every league page, phone and desktop; `footer={false}` opts a screen out. */
export function Shell({ children, desktop, footer = true, siteHeader = false }: { children: ReactNode; desktop?: boolean; footer?: boolean; /** Phone: the site header on top, for public landing pages a visitor reaches from outside. */ siteHeader?: boolean }) {
  if (desktop) {
    return (
      <div className="flex min-h-screen flex-col bg-card text-[13px]">
        <LeagueViewAsBanner />
        <Header />
        <div className="mx-auto my-8 w-full max-w-md overflow-hidden rounded-[9px] border border-border bg-background">{children}</div>
        {footer && <Footer />}
      </div>
    );
  }
  // The bottom bar carries `order-last`, so the footer lays out above it and the bar keeps sticking while the footer scrolls by.
  return <PageFrame phone siteHeader={siteHeader} footer={footer}>{children}</PageFrame>;
}


export { fmtInt, fmtPts, fmtIp, fmtStat, fmtMoney, fmtRecord, fmtCatScore, fmtPct, fmtMove, ordinal, UP, DOWN, RECORD_LEGEND, SCORE_LEGEND, ONE_WIN_SCORE_LEGEND } from "./numbers";
const timeText = localDateText("en-US", { hour: "numeric", minute: "2-digit" });
const dayText = dateText("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const dayYearText = dateText("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const fmtTime = (iso: string | Date | null | undefined) =>
  iso ? timeText(new Date(iso)) : "";
/** fmtTime plus the viewer's zone ("11:00 AM PDT"), for the lines that say when a pick locks. */
export const fmtTimeTz = (iso: string | Date | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "";
/** A clock time on the league's clock: the rule lives in shared/hosted/etTime.ts. */
export { fmtWhenEt } from "@shared/hosted/etTime";
export const fmtDay = (d: string) => dayText(new Date(d + "T12:00:00Z"));
/** fmtDay with the year, "Mon, Jun 1, 2026". The same form is still written out in KeyDates.tsx, PlayoffDraft.tsx, ScoringExtras.tsx and SeasonModePanel.tsx. */
export const fmtDayYear = (d: string) => dayYearText(new Date(d + "T12:00:00Z"));
export const shiftDay = (d: string, n: number) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const etToday = () => sampleToday() ?? etDate(clientNow());
/** Positions as shown on a player: the rule lives in shared/hosted/playerPositions.ts. */
export { posList, primaryPos } from "@shared/hosted/playerPositions";

/** A row that acts as a button (hardening plan 1.5): reachable by keyboard, Enter or Space activates it. */
export const rowKeys = (fn: () => void) => ({
  role: "button" as const,
  tabIndex: 0,
  onClick: fn,
  onKeyDown: (e: { key: string; preventDefault(): void }) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } },
});
/** A picked season still loading: the last season stays on screen, dimmed and marked busy, until the new one lands
 *, so the old season never reads as the new year's. Moved from PastSeasonHome.tsx
 *  so the Record Book can use it without loading the past-season cards.
 */
export function SeasonBody({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <div aria-busy={busy || undefined} className={`transition-opacity ${busy ? "opacity-50" : ""}`}>{children}</div>;
}
/** Hardening plan 1.4: a list says it is loading or that it failed, so an empty state never flashes on load. */
export function Loading({ pad = "px-4" }: { pad?: string }) {
  return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading.</div>;
}
export function LoadError({ error, retry, pad = "px-4" }: { error: unknown; retry?: () => void; pad?: string }) {
  return <div className={`${pad} py-3 text-[13px] text-destructive`}>This did not load. {errMsg(error)}{retry ? <> <button type="button" onClick={retry} className="underline">Try Again</button></> : null}</div>;
}
