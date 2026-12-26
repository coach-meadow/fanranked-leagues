/**
 * The hosted Team tab's views sidebar. Its own file (not TeamViewBar.tsx) so it loads without the app shell.
 */
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronsLeft, ChevronsRight, Moon, Star, Sun, Table2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/lib/focusRing";
import { useLeagueFrame } from "./leagueFrame";
import { viewBarGroups } from "./teamViews";
import { ViewIcon } from "./viewIcons";
import { readSidebarPrefs, writeSidebarPrefs, toggleIn, type SidebarPrefs } from "./sidebarPrefs";

/** A view in the sidebar. `icon` names another view's drawing to use (viewIcons.tsx); `fallback` is the lucide icon for
 *  a view with no drawing. */
export interface SidebarView { key: string; label: string; icon?: string; fallback?: LucideIcon }
export interface SidebarGroup { key: string; label: string; views: readonly SidebarView[] }

/** The open list's width (the w-[216px] below). */
const OPEN_WIDTH = 216;

/**
 * The views sidebar: 216px, the views grouped under Bebas heads that fold, compact
 * 28px rows with the FanRanked duotone icons, the chosen view in a soft green tint, a Pinned group at the top
 * (hover a view, click the star), and a fold down to a 56px icon rail. Every view always shows. The panel is light
 * (white) unless the manager switches it to navy with the small moon at its foot. The pins, folds and panel color
 * stay in this browser for every league (sidebarPrefs.ts). Desktop only; the phone keeps its range dropdown.
 */
export function TeamViewSidebar({ active, onChange, hidden, needWidth, groups: given, collapsedDefault = false, slim = false }: { active: string; onChange: (key: string) => void; /** Views this team has none of. */ hidden?: ReadonlySet<string>;
  /** Another screen's views (a synced league's My Team); the hosted Team tab's own when absent. */ groups?: readonly SidebarGroup[];
  /** Opens folded to the icon rail until the manager opens it. */ collapsedDefault?: boolean;
  /** The Players tab's 46px rail in the navy frame: the views first, the list and color buttons at its foot. */ slim?: boolean;
  /** The width the content beside it needs to show without scrolling sideways; the sidebar folds to icons when the open list would leave less, unless the manager has opened or folded it himself. */ needWidth?: number }) {
  const [prefs, setPrefs] = useState<SidebarPrefs>(readSidebarPrefs);
  const framed = !!useLeagueFrame();
  const navRef = useRef<HTMLElement>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const row = navRef.current?.parentElement;
    if (!row || needWidth == null) { setTight(false); return; }
    const measure = () => setTight(row.clientWidth - OPEN_WIDTH < needWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => ro.disconnect();
  }, [needWidth]);
  const collapsed = prefs.collapsed ?? (collapsedDefault || tight);
  const save = (next: SidebarPrefs) => { setPrefs(next); writeSidebarPrefs(next); };
  const navy = prefs.navy;
  const source: readonly SidebarGroup[] = given ?? viewBarGroups();
  const groups = source.map((g) => ({ ...g, views: g.views.filter((v) => !hidden?.has(v.key)) })).filter((g) => g.views.length > 0);
  const byKey = new Map(groups.flatMap((g) => g.views.map((v) => [v.key, { view: v, group: g.label }] as const)));
  const pinned = prefs.pinned.map((k) => byKey.get(k)).filter((x): x is NonNullable<typeof x> => !!x);
  const tone = {
    panel: navy ? "border-secondary bg-secondary" : "border-border bg-background",
    head: navy ? "text-[#aebcd0]" : "text-secondary dark:text-foreground",
    quiet: navy ? "text-[#aebcd0]" : "text-muted-foreground",
    hover: navy ? "hover:bg-white/[0.08]" : "hover:bg-muted/60",
    text: navy ? "text-[#e9eff6]" : "text-foreground",
    icon: navy ? "text-[#aebcd0]" : "text-[hsl(215_18%_58%)] dark:text-muted-foreground",
    on: navy ? "bg-[rgb(124_195_90/0.22)] text-[color:var(--brand-on-navy)]" : "bg-primary/[0.12] text-primary",
  };
  const themeButton = (rail: boolean) => (
    <button type="button" onClick={() => save({ ...prefs, navy: !navy })} aria-label={navy ? "Light sidebar" : "Navy sidebar"} title={navy ? "Light sidebar" : "Navy sidebar"}
      className={cn("flex h-[26px] w-[26px] items-center justify-center rounded-md opacity-[0.55] hover:opacity-100 focus-visible:opacity-100", FOCUS, tone.quiet, tone.hover, rail && "mx-auto")}>
      {navy ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
    </button>
  );
  const row = (v: SidebarView, group: string, rowKey: string) => {
    const on = v.key === active, isPinned = prefs.pinned.includes(v.key);
    return (
      <div key={rowKey} className={cn("group relative flex items-center rounded-md", on ? tone.on : tone.hover)}>
        <button type="button" onClick={() => onChange(v.key)} aria-current={on ? "page" : undefined} title={`${group}: ${v.label}`}
          className={cn("flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md pl-2.5 pr-2 text-left text-[12.5px] leading-none", FOCUS, on ? "font-semibold" : cn("font-medium", tone.text))}>
          <ViewIcon view={v.icon ?? v.key} fallback={v.fallback ?? Table2} className={cn("h-4 w-4 shrink-0", on ? "" : tone.icon)} />
          {v.label}
        </button>
        <button type="button" onClick={() => save({ ...prefs, pinned: toggleIn(prefs.pinned, v.key) })} aria-label={isPinned ? `Unpin ${v.label}` : `Pin ${v.label} to the top`} title={isPinned ? `Unpin ${v.label}` : `Pin ${v.label} to the top`}
          className={cn("mr-1 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] focus-visible:opacity-100", FOCUS, navy ? "hover:bg-white/10" : "hover:bg-background",
            isPinned ? cn("opacity-100", navy ? "text-[#f5c443]" : "text-[#d99a06]") : cn("opacity-0 group-hover:opacity-100", tone.quiet))}>
          <Star aria-hidden className={cn("h-4 w-4", isPinned && "fill-current")} />
        </button>
      </div>
    );
  };
  const head = (key: string, label: string, count: number) => {
    const open = !prefs.shut.includes(key);
    return (
      <button type="button" onClick={() => save({ ...prefs, shut: toggleIn(prefs.shut, key) })} aria-expanded={open}
        className={cn("flex h-[26px] w-full items-center gap-1 rounded-md pl-1 pr-1.5 text-left", FOCUS, tone.hover)}>
        <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 shrink-0 transition-transform", tone.quiet, !open && "-rotate-90")} />
        <span className={cn("font-display text-[17px] leading-none", tone.head)}>{label}</span>
        {!open && <span className={cn("ml-auto text-[11px] font-semibold", tone.quiet)}>{count}</span>}
      </button>
    );
  };

  if (collapsed) {
    const showList = (
      <button type="button" onClick={() => save({ ...prefs, collapsed: false })} aria-label="Show the views list" title="Show the views list"
        className={cn("flex items-center justify-center rounded-md", slim ? "mx-auto h-[26px] w-[26px] opacity-[0.55] hover:opacity-100 focus-visible:opacity-100" : "mb-1.5 h-9 w-full border", FOCUS, slim ? cn(tone.quiet, tone.hover) : navy ? "border-white/20 text-[#aebcd0] hover:bg-white/[0.08]" : "border-border text-muted-foreground hover:bg-muted/60")}>
        <ChevronsRight aria-hidden className="h-4 w-4" />
      </button>
    );
    return (
      <nav ref={navRef} aria-label="Views" data-testid="team-view-sidebar" className={cn(slim ? "w-[46px]" : framed ? "w-[52px]" : "w-14", "shrink-0 rounded-bl-[9px] border-r", tone.panel)}>
        {/* z-[5]: a sticky box is its own stacking layer, so without a level of its own its hover labels paint under
            the table beside it wherever that table pins a column (z 1 and 2), cut off at the Player column. */}
        <div className="sticky top-[76px] z-[5] flex flex-col gap-0.5 px-1.5 pb-3.5 pt-2.5">
          {!slim && showList}
          {groups.map((g, i) => (
            <Fragment key={g.key}>
              {i > 0 && <span aria-hidden className={cn("mx-auto my-1.5 h-px w-[26px] shrink-0", navy ? "bg-white/[0.14]" : "bg-border")} />}
              {g.views.map((v) => {
                const on = v.key === active;
                return (
                  <div key={v.key} className="group relative">
                    <button type="button" onClick={() => onChange(v.key)} aria-label={v.label} aria-current={on ? "page" : undefined}
                      className={cn("flex w-full items-center justify-center rounded-md", slim ? "h-8" : "h-[38px]", FOCUS, on ? tone.on : cn(tone.icon, tone.hover))}>
                      <ViewIcon view={v.icon ?? v.key} fallback={v.fallback ?? Table2} className="h-[18px] w-[18px]" />
                    </button>
                    <span aria-hidden className="pointer-events-none absolute left-[50px] top-1/2 z-10 -translate-y-1/2 whitespace-nowrap rounded-md bg-secondary px-2.5 py-1.5 text-[12px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                      {!slim && !framed && <span className="block text-[10.5px] font-medium text-[#aebcd0]">{g.label}</span>}{v.label}
                    </span>
                  </div>
                );
              })}
            </Fragment>
          ))}
          <span aria-hidden className={cn("mx-auto my-1.5 h-px w-[26px] shrink-0", navy ? "bg-white/[0.14]" : "bg-border")} />
          {slim && showList}
          {themeButton(true)}
        </div>
      </nav>
    );
  }

  return (
    <nav ref={navRef} aria-label="Views" data-testid="team-view-sidebar" className={cn("w-[216px] shrink-0 rounded-bl-[9px] border-r", tone.panel)}>
      <div className="sticky top-[76px] flex max-h-[calc(100vh-88px)] flex-col gap-0.5 overflow-y-auto px-2.5 pb-3.5 pt-3">
        <div className="flex items-center justify-between pb-2 pl-2 pr-0.5">
          <span className={cn("font-display text-[22px] leading-none", navy ? "text-white" : "text-foreground")}>Views</span>
          <button type="button" onClick={() => save({ ...prefs, collapsed: true })} aria-label="Collapse to icons" title="Collapse to icons"
            className={cn("flex h-7 w-7 items-center justify-center rounded-md", FOCUS, tone.quiet, navy ? "hover:bg-white/[0.08] hover:text-white" : "hover:bg-muted hover:text-foreground")}>
            <ChevronsLeft aria-hidden className="h-4 w-4" />
          </button>
        </div>
        <div>
          {head("pinned", "Pinned", pinned.length)}
          {!prefs.shut.includes("pinned") && (pinned.length
            ? pinned.map((p) => row(p.view, p.group, `pin-${p.view.key}`))
            : <p className={cn("pb-1.5 pl-[22px] pr-2 pt-1 text-[11.5px] leading-snug", tone.quiet)}>Star a view to keep it here.</p>)}
        </div>
        {groups.map((g) => (
          <div key={g.key} className="mt-2">
            {head(g.key, g.label, g.views.length)}
            {!prefs.shut.includes(g.key) && g.views.map((v) => row(v, g.label, v.key))}
          </div>
        ))}
        <div className="mt-2.5 flex items-center pt-1.5">{themeButton(false)}</div>
      </div>
    </nav>
  );
}
