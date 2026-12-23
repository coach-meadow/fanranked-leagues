/**
 * The one frame of the setup wizard, which League Settings draws in too: the step list on the left, the step in the middle over a footer that stays in view, and the League
 * Sheet on the right. Nothing in the frame moves between steps. Below 1240px, and on a phone, the sheet is a bar over
 * the tab bar that opens it full screen. Layout only: each screen hands in its step list, its step, its footer and its
 * sheet.
 */
import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { ChevronUp } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { DeskButton } from "./DesktopShell";

/** From this width the League Sheet sits beside the step; narrower, it is the bar that opens it full screen. */
const SHEET_DOCKED = "(min-width: 1240px)";
/** Where the sheet bar sits: over the site's tab bar and a footer ad, when there is one. */
const BAR_OFFSET = "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px))";
/** The sticky footer's place over the sheet bar, whose height (it wraps to two lines) the frame measures into --setup-bar-h. */
const OVER_BAR = "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px) + var(--setup-bar-h, 56px))";

/** The frame footer's desktop button (W099): the desktop shell's button at the footer's 40px height. */
export function FootButton(p: ComponentProps<typeof DeskButton>) {
  return <DeskButton h={40} {...p} />;
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const read = () => setOn(mql.matches);
    read();
    mql.addEventListener("change", read);
    return () => mql.removeEventListener("change", read);
  }, [query]);
  return on;
}

/** Whether the League Sheet sits beside the step (a wide desktop window), or is the bar that opens it. */
export function useSheetDocked(): boolean {
  const isMobile = useIsMobile();
  const wide = useMedia(SHEET_DOCKED);
  return wide && !isMobile;
}

export function StepFrame({ rootRef, docked, head, children, footer, sheet, sheetOpen, onSheetOpen, barTitle, bar, backTo, stickyTop, after }: {
  /** The frame's own element: the screen scrolls to it and looks for its rows inside it. */
  rootRef: RefObject<HTMLDivElement>;
  docked: boolean;
  /** The step list (desktop) or the phone's step line. */
  head: ReactNode;
  /** The step. */
  children: ReactNode;
  footer: ReactNode;
  sheet: ReactNode;
  sheetOpen: boolean;
  onSheetOpen: (open: boolean) => void;
  /** The sheet bar: the league's name over one line. */
  barTitle: string;
  bar: { text: string; fresh: boolean };
  /** The full-screen sheet's way back: "Back to <this>". */
  backTo: string;
  /** Where the step list and the sheet stick, in px from the top, when something else sticks above them. 80 by default. */
  stickyTop?: number;
  /** Anything else the screen mounts inside the frame (a dialog, a portal). */
  after?: ReactNode;
}) {
  // The sheet bar's own height, so the footer sits right on it and the step's last lines clear both.
  const barRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = barRef.current, host = rootRef.current;
    if (!el || !host) return;
    const set = () => host.style.setProperty("--setup-bar-h", `${el.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(el);
    return () => { ro?.disconnect(); host.style.removeProperty("--setup-bar-h"); };
  });
  const top = stickyTop == null ? undefined : { top: stickyTop };
  // One element tree on both sides of the breakpoints (W129): the layout follows Tailwind's md (768px, useIsMobile's
  // breakpoint) and the sheet's 1240px, and the screen only picks content, so the step keeps its place and its state
  // when a phone turns or a window is resized.
  return (
    <div ref={rootRef} className={`grid min-w-0 scroll-mt-[72px] gap-4 px-4 pt-2 md:grid-cols-[190px_minmax(0,1fr)] md:items-start md:gap-x-5 md:px-8 md:pt-[26px] ${docked ? "min-[1240px]:grid-cols-[190px_minmax(0,1fr)_376px]" : ""}`} style={docked ? undefined : { paddingBottom: "calc(var(--setup-bar-h, 56px) + 12px)" }}>
      <div className="md:sticky md:top-[80px]" style={top}>{head}</div>
      <div className="flex min-w-0 flex-col md:min-h-[calc(100dvh-180px)]">
        <div className="min-w-0 flex-1">{children}</div>
        {/* The footer stays in view on every step: its buttons never move (the approved frame). */}
        <div className="sticky z-[5] -mx-4 mt-[18px] border-t border-border bg-background px-4 pb-3 pt-3 md:mx-0 md:px-0 md:pb-4 md:pt-3.5" style={{ bottom: docked ? 0 : OVER_BAR }}>
          {footer}
        </div>
      </div>
      {docked && <aside aria-label="League Sheet" className="sticky top-[80px] mb-6 min-w-0" style={top}>{sheet}</aside>}
      {!docked && (
        <button ref={barRef} type="button" aria-label="Open the League Sheet" onClick={() => onSheetOpen(true)} className="fixed inset-x-0 z-30 mx-auto flex min-h-14 w-full items-center gap-2.5 border-t border-border bg-[hsl(100_38%_96%)] px-4 py-2 text-left dark:bg-card md:max-w-none" style={{ bottom: BAR_OFFSET }}>
          <span className="min-w-0 flex-1"><span className="block font-display text-[18px] leading-none">{barTitle}</span><span className={`mt-[3px] block text-[12.5px] ${bar.fresh ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{bar.text}</span></span>
          <ChevronUp className="h-5 w-5 shrink-0 text-primary" aria-hidden />
        </button>
      )}
      {!docked && sheetOpen && (
        <div role="dialog" aria-label="League Sheet" className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top,0px)]">
          {sheet}
          <button type="button" onClick={() => onSheetOpen(false)} className="h-[52px] shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom,0px)] text-[14px] font-bold text-primary">Back to {backTo}</button>
        </div>
      )}
      {after}
    </div>
  );
}

/** A step's head: its name, one line about it, and the wizard's way to put the step back to standard. */
export function StepHead({ title, sub, onReset, children }: { title: string; sub: string; onReset?: () => void; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-[1_1_320px]">
        {children}
        <h2 className="font-display text-[30px] font-normal leading-none">{title}</h2>
        <div className="mt-1.5 text-[13px] text-muted-foreground">{sub}</div>
      </div>
      {onReset && <button type="button" onClick={onReset} className="min-h-11 shrink-0 text-[12.5px] font-bold text-primary md:min-h-0 md:py-2">Put This Step Back to Standard</button>}
    </div>
  );
}
