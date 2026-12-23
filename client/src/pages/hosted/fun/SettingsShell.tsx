/**
 * The Settings shell, fixed: one frame for My
 * Team and every League Settings step, so nothing moves when the commissioner flips between them or steps through the
 * settings. The panel is the league header's container (1176 wide at 1440) and at least one window tall; a 64px bar on
 * top holds the My Team / League Settings switch and one 420px slot (the Ask box, or a line); under it a 200px rail, the
 * content column and a 300px sheet; a 64px footer pinned to the bottom of the window. On a phone the same pieces stack
 * in the same order (switch, one slot, the content, the pinned footer and the sheet's strip over the tab bar). Below
 * 1240px the sheet is that strip on a desktop too, and opens full screen. Layout only: each screen hands in its rail,
 * its content, its footer and its sheet. The look is settingsShell.css.
 */
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import "./settingsStyles";

/** Where the footer sits over the strip, the site's tab bar and a footer ad (the strip is 40px). */
const OVER_STRIP = "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px) + 40px)";
const STRIP_AT = "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px))";

/** The My Team / League Settings switch: navy on the page on screen. */
export function ShellSeg({ value, onChange }: { value: "team" | "league"; onChange: (v: "team" | "league") => void }) {
  return (
    <div className="shf-seg" role="group" aria-label="Settings page">
      {(["team", "league"] as const).map((k) => (
        <button key={k} type="button" aria-pressed={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{k === "team" ? "My Team" : "League Settings"}</button>
      ))}
    </div>
  );
}

export interface ShellRailItem {
  key: string;
  label: string;
  /** What the circle holds: the step's number, or a mark. */
  mark: ReactNode;
  on: boolean;
  onPick: () => void;
  /** A hairline above this item. */
  ruleBefore?: boolean;
}

/** The rail: 32px rows, a hairline between its runs, then what sits under the list (the last save, Get Help). */
export function ShellRail({ label, items, under }: { label: string; items: readonly ShellRailItem[]; under?: ReactNode }) {
  return (
    <nav className="shf-rail" aria-label={label}>
      <ol>
        {items.map((it) => (
          <li key={it.key}>
            {it.ruleBefore && <div className="rule" aria-hidden />}
            <button type="button" className={it.on ? "it on" : "it"} aria-current={it.on ? "step" : undefined} onClick={it.onPick}><i aria-hidden>{it.mark}</i>{it.label}</button>
          </li>
        ))}
      </ol>
      {under && <><div className="rule" aria-hidden />{under}</>}
    </nav>
  );
}

/** The phone's dots: one per step, the one on screen green; `index` -1 marks none. */
export function ShellDots({ count, index }: { count: number; index: number }) {
  return <span className="shf-dots" aria-hidden>{Array.from({ length: count }, (_, i) => <i key={i} className={i === index ? "on" : undefined} />)}</span>;
}

export interface ShellStrip { title: string; text: string; fresh?: boolean }

export function SettingsShell({ rootRef, compact, docked, seg, slot, phoneSlot, rail, title, sub, children, footer, sheet, sheetLabel = "League Sheet", strip, sheetOpen, onSheetOpen, backTo, wide = false }: {
  rootRef?: RefObject<HTMLElement>;
  /** The phone's layout (the league page's own pick). */
  compact: boolean;
  /** The sheet sits beside the content (a desktop window 1240px or wider); otherwise it is the strip. */
  docked: boolean;
  /** The My Team / League Settings switch; none for a manager who sees My Team alone. */
  seg: ReactNode | null;
  /** The bar's right slot on a desktop. */
  slot?: ReactNode;
  /** The phone's one slot under the switch (the step line and the Ask box, or the section chips). */
  phoneSlot?: ReactNode;
  rail?: ReactNode;
  title: string;
  /** The line under the title; none draws the title alone. */
  sub?: string;
  children: ReactNode;
  /** The pinned footer's contents. None for a page that saves inside itself. */
  footer?: ReactNode;
  /** The sheet (League Sheet or Team Sheet), and its name for a screen reader. */
  sheet?: ReactNode;
  sheetLabel?: string;
  /** The strip that stands for the sheet when it is not docked. */
  strip?: ShellStrip;
  sheetOpen?: boolean;
  onSheetOpen?: (open: boolean) => void;
  /** The full-screen sheet's way back: "Back to <this>". */
  backTo?: string;
  /** One column across the panel: a page with no rail and no sheet. */
  wide?: boolean;
}) {
  const own = useRef<HTMLElement>(null);
  const ref = rootRef ?? own;
  const stripShown = !!sheet && !!strip && !docked;
  // The strip is fixed over the tab bar; the panel keeps room for it under its last line.
  useEffect(() => {
    if (!stripShown || !sheetOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onSheetOpen?.(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stripShown, sheetOpen, onSheetOpen]);
  const bodyCls = wide ? "shf-body wide" : docked && sheet && !compact ? "shf-body" : "shf-body nosheet";
  return (
    <section ref={ref as RefObject<HTMLElement>} id="settings-page" className={compact ? "shf phone" : "shf"} style={{ scrollMarginTop: 65, ...(stripShown ? { paddingBottom: 52 } : {}) }}>
      <div className="shf-bar">
        {seg}
        {compact ? (phoneSlot ? <div className="shf-slot">{phoneSlot}</div> : null) : <div className="shf-slot">{slot}</div>}
      </div>
      <div className={bodyCls}>
        {!compact && !wide && rail}
        <div className="shf-col">
          <div className="shf-head">
            <h2 className="shf-h1">{title}</h2>
            {sub ? <p className="shf-sub">{sub}</p> : null}
          </div>
          {children}
          {footer && <div className="shf-foot" style={stripShown ? { bottom: OVER_STRIP } : compact ? { bottom: STRIP_AT } : undefined}>{footer}</div>}
        </div>
        {docked && !compact && !wide && sheet && <aside className="shf-sheet" aria-label={sheetLabel}>{sheet}</aside>}
      </div>
      {stripShown && (
        <button type="button" className="shf-strip" aria-label={`Open the ${sheetLabel}`} onClick={() => onSheetOpen?.(true)} style={{ bottom: STRIP_AT }}>
          <span className="shf-d">{strip.title}</span>
          <span className={strip.fresh ? "fresh" : undefined}>{strip.text}</span>
        </button>
      )}
      {stripShown && sheetOpen && (
        <div role="dialog" aria-label={sheetLabel} className="shf-full fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top,0px)]">
          {sheet}
          <button type="button" onClick={() => onSheetOpen?.(false)} className="h-[52px] shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom,0px)] text-[14px] font-bold text-primary">Back to {backTo}</button>
        </div>
      )}
    </section>
  );
}
