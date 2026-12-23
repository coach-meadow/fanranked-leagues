/**
 * Shared bits for the fun-format panels (dynasty build plan 2.7b): a
 * bottom sheet on the phone that centers on desktop, the input class the
 * settings screens use, a labeled field, a plain select, the number box and
 * the Advanced fold. No shadcn.
 */
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { useFooterInsetWanted } from "@/components/ads/footerInsetWanted";
import { InfoTipButton, InfoTipText, useInfoTip } from "./InfoTip";
import { SettingRow, OnOffChoice, useSettingRows, useRowTable, ChangedDot, FIELD_HINT, FIELD_LABEL, LABEL_ROW, FieldOuter, fieldWiring, type ControlAria } from "./settingsRows";
import { committedNumber, numberText } from "./numbers";

/** The one text-box class for the settings screens; import it from here (an ESLint rule flags a typed copy). */
export const inputCls = "h-10 w-full rounded-md border border-border bg-background px-3 text-sm";
/** A box the save refused: outlined in red (Round 2, Dec 13 2026), with the field's `error` line under it. */
export const inputErrCls = "border-destructive ring-[3px] ring-destructive/15";
export const smallInputCls = "h-8 rounded-md border border-border bg-background px-2 text-xs";
export { errMsg } from "@/lib/errMsg";

/** `help` names an entry in shared/hosted/settingsHelp.ts: an InfoTip button beside the label opens it below the field. */
/** Inside <SettingRows> (settingsRows.tsx) it draws as one settings row instead; `changed` marks a value off the default there. `as="div"` when the field holds more than one control. */
/** The label names its control and the hint describes it (fieldWiring in settingsRows.tsx); a one-component control must be Select or Num. */
/** `says` is the answer in words where the field draws as a closed table row (League Settings) and its control cannot say it. */
export function Field({ label, hint, help, children, className = "", changed, as = "label", says, error }: { label: string; hint?: string; help?: SettingsHelpKey; children: ReactNode; className?: string; changed?: boolean; as?: "label" | "div"; says?: string; /** What is wrong with the value, in red where the hint sits. */ error?: string }) {
  const tip = useInfoTip();
  const rows = useSettingRows();
  const baseId = useId();
  if (rows) return <SettingRow label={label} hint={hint} help={help} changed={changed} as={as} says={says}>{children}</SettingRow>;
  const w = fieldWiring(children, { as, help, hint: error ?? hint, baseId });
  return (
    <FieldOuter outer={w.outer} className={`block ${className}`}>
      <div className={`mb-1 ${LABEL_ROW}`}><ChangedDot on={changed} /><span id={w.labelId} className="min-w-0">{label}</span>{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</div>
      {w.control}
      {error ? <div id={w.hintId} className="mt-1 text-[12px] font-semibold leading-snug text-destructive">{error}</div> : hint && <div id={w.hintId} className={`mt-1 ${FIELD_HINT}`}>{hint}</div>}
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
    </FieldOuter>
  );
}

export function Select({ value, onChange, children, className = "", id, disabled, "aria-label": ariaLabel, "aria-labelledby": labelledBy, "aria-describedby": describedBy }: { value: string; onChange: (v: string) => void; children: ReactNode; className?: string; disabled?: boolean } & ControlAria) {
  return <select id={id} disabled={disabled} aria-label={ariaLabel} aria-labelledby={labelledBy} aria-describedby={describedBy} value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} ${className}`}>{children}</select>;
}

/** The number box's props. `Blank` is true for the blank mode (`nullable`). */
export type NumProps<Blank extends boolean = false> = {
  /** null (or a stored value that is not a number) shows an empty box with the placeholder. */
  value: number | null;
  /** Lowest value, 0 unless set; a negative minimum lets a minus be typed. */
  min?: number;
  max?: number;
  /** Places after the point the box takes; 0 (whole numbers) unless set. */
  decimals?: number;
  /** What an emptied box commits; `min` unless set. Not read in blank mode, where an emptied box commits null. */
  fallback?: number;
  placeholder?: string;
  className?: string;
  pre?: string;
  suf?: string;
  disabled?: boolean;
  /**
   * Blank mode, for a box whose blank means "no limit" or "off": an emptied box commits null, and `pre`
   * and `suf` show only while the value is a number, so a blank box reads only its placeholder.
   */
  nullable?: Blank;
  /** Called with the committed number when the box is left, on Enter, and on each ArrowUp or ArrowDown; null only in blank mode. */
  onChange: (n: Blank extends true ? number | null : number) => void;
} & ControlAria;

/**
 * The number box. It is a text box that keeps only what the field takes: whole numbers unless
 * `decimals` is set, a minus only when `min` is negative, and "1,000" reads 1000. The typed text stays the box's own
 * while it has focus (an emptied box stays empty) and is committed, held to `min` and `max`, when the box is left or
 * Enter is pressed, so a half-typed number never reaches the page. ArrowUp and ArrowDown step by 1. Left alone, the
 * box shows the value it was given. `className` replaces inputCls. `pre` and `suf` put text inside the box ("$", "%",
 * "seasons"); the box is then the same 40px with the input inside it. `nullable` is the blank mode (NumProps).
 */
export function Num<Blank extends boolean = false>(props: NumProps<Blank>) {
  const { value, nullable, min = 0, max, decimals = 0, fallback, placeholder, className, pre, suf, disabled, id, "aria-label": ariaLabel, "aria-labelledby": labelledBy, "aria-describedby": describedBy } = props;
  // Blank mode's onChange also takes null, and only blank mode ever sends it.
  const onChange = props.onChange as (n: number | null) => void;
  const [typed, setTyped] = useState<string | null>(null);
  const range = { min, max, decimals, fallback };
  const negative = min < 0;
  const stored = value != null && Number.isFinite(value);
  const send = (n: number | null) => { if (n !== value) onChange(n); };
  /** What the typed text commits. In blank mode committedNumber's own blank rule gives NaN for an emptied box, sent as null. */
  const committed = (text: string) => {
    const n = committedNumber(text, nullable ? { ...range, fallback: NaN } : range);
    return Number.isNaN(n) ? null : n;
  };
  const commit = () => { if (typed != null) send(committed(typed)); setTyped(null); };
  const step = (by: number) => {
    const from = typed != null ? committedNumber(typed, range) : stored ? value : committedNumber("", range);
    send(committedNumber(String(from + by), range));
    setTyped(null);
  };
  const adorned = !!(pre || suf);
  // The box keeps its wrapper while blank, so the input is never remounted (and never loses focus) as a value comes and goes.
  const affixes = !nullable || stored;
  const input = <input type="text" inputMode={negative ? "text" : decimals > 0 ? "decimal" : "numeric"} id={id} aria-label={ariaLabel} aria-labelledby={labelledBy} aria-describedby={describedBy} pattern={!negative && decimals === 0 ? "[0-9]*" : undefined} disabled={disabled} placeholder={placeholder}
    value={typed ?? (stored ? String(value) : "")}
    onChange={(e) => setTyped(numberText(e.target.value, { decimals, negative }))}
    onBlur={commit}
    onKeyDown={(e) => {
      if (e.key === "Enter") commit();
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); step(e.key === "ArrowUp" ? 1 : -1); }
    }}
    className={adorned ? "h-full w-full min-w-0 border-0 bg-transparent px-2.5 text-sm tabular-nums outline-none disabled:text-muted-foreground" : className ?? inputCls} />;
  if (!adorned) return input;
  // The input inside has no outline, so the box shows focus with AppShell's FOCUS ring tokens on focus-within, written here so the form pieces do not import the site shell.
  return (
    <div className={`flex h-10 items-center overflow-hidden rounded-md border border-border bg-background focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-1 focus-within:ring-offset-background${className ? ` ${className}` : ""}`}>
      {pre && affixes && <span className="shrink-0 pl-2.5 text-[13px] text-muted-foreground">{pre}</span>}
      {input}
      {suf && affixes && <span className="shrink-0 pr-2.5 text-[13px] text-muted-foreground">{suf}</span>}
    </div>
  );
}

/**
 * The heading over a group of controls that name themselves (the setup wizard's card groups): the field label's
 * words, an optional InfoTip, and the tip's text under it. It wraps nothing and adds no role.
 */
export function GroupLabel({ label, help }: { label: string; help?: SettingsHelpKey }) {
  const tip = useInfoTip();
  return (
    // data-setting-label: a search pick outlines the label with what follows it, such as its cards (settingFlash.ts).
    <div className="mb-1" data-setting-label="">
      <div className={LABEL_ROW}><span>{label}</span>{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</div>
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
    </div>
  );
}

/**
 * A chip that is on or off (W135): the pressed state for a screen reader and a check mark when on, so the state never
 * rests on colour alone. The scoring category chips, Eligible Positions, the waiver run days and both Days Off sets.
 */
export function ToggleChip({ on, onClick, children, disabled, title, className = "" }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean; title?: string; className?: string }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} title={title} className={`flex min-h-9 items-center justify-between gap-1 rounded-md border px-2.5 py-1 text-left text-[13px] leading-tight disabled:opacity-50 ${on ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground"} ${className}`}>
      {children}{on && <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />}
    </button>
  );
}

/** Inside a Fold the fold is the box, so a Toggle there draws no border of its own (W113: no box in a box). */
const InFoldCtx = createContext(false);

/** A closed-by-default section (a step's Advanced settings): the title, one line saying what is inside, and the body when open. */
export function Fold({ title, sub, open, onToggle, bodyClassName = "", children }: { title: string; sub: ReactNode; open: boolean; onToggle: () => void; bodyClassName?: string; children: ReactNode }) {
  const bodyId = useId();
  return (
    <div className="rounded-md border border-border bg-background">
      <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} className="flex w-full items-start justify-between gap-3 px-3.5 py-3 text-left">
        <span className="min-w-0">
          <span className="block text-[14px] font-bold">{title}</span>
          <span className="block text-[12px] text-muted-foreground">{sub}</span>
        </span>
        <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && <div id={bodyId} className={`grid min-w-0 gap-4 border-t border-border p-3.5${bodyClassName ? ` ${bodyClassName}` : ""}`}><InFoldCtx.Provider value>{children}</InFoldCtx.Provider></div>}
    </div>
  );
}

/** How a Toggle row is drawn outside a Fold: a bordered box (the default), a row under a rule, or a plain row. */
export type ToggleVariant = "box" | "rule" | "plain";
const TOGGLE_FRAME: Record<ToggleVariant, string> = { box: " rounded-md border border-border px-3", rule: " border-t border-border/70 py-2.5", plain: "" };

/**
 * The whole row toggles the box (bordered, except inside a Fold); the InfoTip button only opens its tip. `disabled`
 * locks the box where the league type decides it (the Keepers step's Team Salary Cap in a dynasty league). `variant`
 * "rule" and "plain" are the Keepers step's rows: a row under a thin rule, or none.
 */
export function Toggle({ label, hint, help, checked, onChange, changed, disabled = false, variant = "box" }: { label: string; hint?: string; help?: SettingsHelpKey; checked: boolean; onChange: (v: boolean) => void; changed?: boolean; disabled?: boolean; variant?: ToggleVariant }) {
  const tip = useInfoTip();
  const rows = useSettingRows();
  const table = useRowTable();
  const inFold = useContext(InFoldCtx);
  const baseId = useId();
  // In a table row (League Settings) an on or off setting opens to Off and On, as the setup wizard's rows do.
  if (rows && table) return <SettingRow label={label} hint={hint} help={help} changed={changed} says={checked ? "On" : "Off"}><OnOffChoice checked={checked} onChange={onChange} disabled={disabled} /></SettingRow>;
  const box = <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))] disabled:cursor-not-allowed disabled:opacity-60" />;
  if (rows) return <SettingRow label={label} hint={hint} help={help} changed={changed} narrow>{box}</SettingRow>;
  const w = fieldWiring(box, { help, hint, baseId });
  return (
    <FieldOuter outer={w.outer} className={`flex min-h-10 items-center justify-between gap-3 py-2 text-sm${inFold ? "" : TOGGLE_FRAME[variant]}`}>
      <span className="min-w-0"><span id={w.labelId} className={variant === "box" || inFold ? undefined : "font-semibold"}>{label}</span>{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}{hint && <span id={w.hintId} className={`block ${FIELD_HINT}`}>{hint}</span>}{help && tip.open && <InfoTipText k={help} id={tip.id} />}</span>
      {w.control}
    </FieldOuter>
  );
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Sheet chrome (hardening plan 1.5): the page behind stops scrolling, focus lands on the
 * close control and stays inside, Escape closes, and the sheet takes one history entry so
 * the phone's Back button closes it instead of leaving the league.
 */
export function useSheetChrome(onClose: () => void, panel: RefObject<HTMLDivElement>) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // iOS ignores overflow:hidden on the body and keeps scrolling the page behind the
    // sheet, so the body is pinned in place at its scroll position while the sheet is open and put back after.
    const body = document.body;
    const prev = { overflow: body.style.overflow, position: body.style.position, top: body.style.top, width: body.style.width };
    const scrollY = window.scrollY;
    body.style.overflow = "hidden"; body.style.position = "fixed"; body.style.top = `-${scrollY}px`; body.style.width = "100%";
    // The panel opens at its top, whatever the browser did with focus or anchoring.
    if (panel.current) panel.current.scrollTop = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close.current(); return; }
      if (e.key === "Tab" && panel.current) {
        const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    // Focus without scrolling: iOS scrolls the viewport to a focused element inside a fixed layer, which is what
    // pushed the sheet's head off screen.
    try { panel.current?.querySelector<HTMLElement>("[data-sheet-close]")?.focus({ preventScroll: true }); } catch { /* older browsers */ }
    let popped = false;
    // A sheet opened from another sheet's row (More > Invite friends) closed itself at once. The
    // first sheet's cleanup calls history.back(), and that popstate lands AFTER the second sheet has mounted and
    // pushed its own entry, so it read as the user's Back. A pop inside the first moments of a sheet's life is that
    // stale one: put the entry back and stay open.
    const mountedAt = Date.now();
    const onPop = () => {
      if (Date.now() - mountedAt < 500) { try { window.history.pushState({ sheet: true }, ""); } catch { /* no history */ } return; }
      popped = true; close.current();
    };
    try { window.history.pushState({ sheet: true }, ""); window.addEventListener("popstate", onPop); } catch { /* no history */ }
    return () => {
      body.style.overflow = prev.overflow; body.style.position = prev.position; body.style.top = prev.top; body.style.width = prev.width;
      // After the history pop below has settled, so the router's own scroll handling does not win and drop the page to the top.
      const restore = () => window.scrollTo(0, scrollY);
      restore(); setTimeout(restore, 0); setTimeout(restore, 60);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
      if (!popped) { try { if (window.history.state?.sheet) window.history.back(); } catch { /* no history */ } }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Bottom sheet on the phone, centered dialog on desktop. */
/** `wide` is a two-column sheet (672px); `wide="lg"` (576px) is a one-column sheet with room to breathe; `wide="xl"` (896px) holds a stat table the roster's width; `wide="full"` (up to 1680px, 96% of the window) holds two roster tables side by side. */
/** `tall` fills the phone screen top to bottom (the stat builder's steps); desktop is unchanged. */
/** `head` replaces the title row with the sheet's own header, edge to edge (the Welcome sheet, Oct 27 2026); it carries its own close button, marked `data-sheet-close`. */
export function Sheet({ title, onClose, children, wide = false, tall = false, head }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean | "lg" | "xl" | "full"; tall?: boolean; head?: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  useFooterInsetWanted();
  return (
    <div className="fixed inset-0 z-50 flex h-[100dvh] items-end justify-center bg-black/40 pb-[var(--fr-ad-footer-h,0px)] sm:items-center" onClick={onClose}>
      {/* Dvh so the panel fits the visible viewport under Safari's bars, and the title row stays
          pinned while the body scrolls, so the head is never cut off. Oct 1 2026: on the phone the panel stands on top of
          the sticky footer ad (RaptiveFooterInset), like the tab bar, so its last rows are never under the ad. On desktop too, centered in the room above the ad.
          */}
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} className={`${tall ? "h-[calc(100dvh_-_var(--fr-ad-footer-h,0px))] sm:h-auto sm:max-h-[calc(92dvh_-_var(--fr-ad-footer-h,0px))]" : "max-h-[92vh] max-h-[calc(92dvh_-_var(--fr-ad-footer-h,0px))] rounded-t-xl"} w-full overflow-y-auto border border-border bg-background px-5 pb-5 sm:rounded-xl ${wide === "full" ? "max-w-[min(1680px,96vw)]" : wide === "xl" ? "max-w-4xl" : wide === "lg" ? "max-w-xl" : wide ? "max-w-2xl" : "max-w-md"}`} onClick={(e) => e.stopPropagation()}>
        {head ? <div className="-mx-5">{head}</div> : (
          <div className="sticky top-0 z-20 -mx-5 flex items-center justify-between border-b border-border bg-background px-5 py-3">
            <div className="min-w-0 font-display text-[22px] leading-none">{title}</div>
            <button type="button" data-sheet-close onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
        )}
        <div className={head ? "mt-5" : "mt-3"}>{children}</div>
      </div>
    </div>
  );
}

/** Multi-pick list of players inside a bordered box. */
export function PickList({ items, selected, onToggle, empty = "Empty", label }: { items: { id: string; label: string; sub?: string; /** A row that cannot change here, with `note` under it saying why. */ disabled?: boolean; note?: string; /** The note is a warning (the keeper sheet's Under Water). */ warn?: boolean }[]; selected: Set<string>; onToggle: (id: string) => void; empty?: string; label?: string }) {
  return (
    <div>
      {label && <div className={`mb-1 ${FIELD_LABEL}`}>{label}</div>}
      <div className="max-h-44 overflow-y-auto rounded-md border border-border">
        {items.map((p) => (
          <button key={p.id} type="button" onClick={() => onToggle(p.id)} disabled={p.disabled} aria-pressed={selected.has(p.id)} className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[13px] disabled:opacity-60 ${selected.has(p.id) ? "bg-primary/10 font-semibold text-primary" : ""}`}>
            <span className="min-w-0"><span className="block break-words">{p.label}</span>{p.note && <span className={`block whitespace-normal text-[11px] ${p.warn ? "font-semibold text-destructive" : "font-normal text-muted-foreground"}`}>{p.note}</span>}</span>{p.sub && <span className="ml-2 shrink-0 text-[11px] text-muted-foreground">{p.sub}</span>}
          </button>
        ))}
        {items.length === 0 && <div className="px-2.5 py-2 text-center text-[11px] text-muted-foreground">{empty}</div>}
      </div>
    </div>
  );
}

export const when = (iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) => (iso ? new Date(iso).toLocaleString("en-US", opts) : "");
