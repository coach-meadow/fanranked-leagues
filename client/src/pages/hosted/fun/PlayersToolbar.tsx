/**
 * The desktop Players toolbar: a quiet Views row, then Hitters |
 * Pitchers with the position group and the Find any player search, then labeled filter buttons with More
 * Filters and, on the right, the Stats | Schedule | Trends view and Columns. Under it the applied line
 * carries the live count, a removable pill for every filter set, Clear all, and the week's adds and waivers.
 * Every row wraps on a narrow card (tablet widths) rather than running past its edge.
 */
import { useState, type ReactNode, type RefObject } from "react";
import { Search, ChevronDown, X, Check } from "lucide-react";
import { usePopover } from "./usePopover";
import { FOCUS } from "./AppShell";
import type { Pill, ViewDef, SavedView } from "./playersFilters";
import { useLeagueFrame } from "./leagueFrame";

export const SET_CLS = "border-secondary bg-secondary/[0.07] dark:bg-secondary/40";
/** A labeled toolbar button (the filter menus; the draft room's filter toggles use it with SET_CLS when on). */
export const btnBase = `inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border bg-background px-3 text-[13px] ${FOCUS}`;
/** The same button in a league page's navy frame. */
export const FRAMED_BTN = `inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] border bg-background px-3 text-[12.5px] text-foreground ${FOCUS}`;
/** The same button as a phone's 44px tap target (the draft room's phone toolbar). */
export const btnBaseTall = btnBase.replace("h-9", "h-11");

/** A connected button group: Hitters | Pitchers, the positions, Stats | Schedule | Trends. `tall`: 44px buttons, the
 *  phone's tap target (the draft room's phone toolbar). */
export function ButtonGroup<T extends string>({ items, value, onChange, label, small = false, tall = false, testId }: { items: { key: T; label: string; disabled?: boolean; note?: string; /** The button's test id. */ testId?: string }[]; value: T; onChange: (k: T) => void; label: string; small?: boolean; tall?: boolean; /** The group's test id. */ testId?: string }) {
  // In a league page's navy frame: the pages' own segmented look, 32px over.
  const framed = useLeagueFrame() === "navy";
  const size = framed ? "h-[30px] min-w-[34px] px-2.5 text-[12px]" : tall ? "h-11 min-w-11 px-3 text-[13px]" : small ? "h-[30px] px-2.5 text-[12.5px]" : "h-[34px] min-w-10 px-2.5 text-[13px]";
  return (
    <div role="group" aria-label={label} className={`inline-flex shrink-0 overflow-hidden ${framed ? "rounded-[7px]" : "rounded-lg"} border border-border bg-background`} data-testid={testId}>
      {items.map((it, i) => (
        <button key={it.key} type="button" aria-pressed={it.key === value} disabled={it.disabled} title={it.disabled ? it.note : undefined} onClick={() => onChange(it.key)} data-testid={it.testId}
          className={`${size} inline-flex items-center justify-center gap-1 whitespace-nowrap font-semibold ${i ? "border-l border-border/70" : ""} ${FOCUS} ${it.key === value ? "bg-secondary text-secondary-foreground" : framed ? "text-foreground/80 hover:bg-muted" : "text-muted-foreground hover:text-foreground"} disabled:cursor-not-allowed disabled:text-muted-foreground/50 disabled:hover:text-muted-foreground/50`}>
          {it.label}{it.disabled && it.note ? <span className="text-[10px] font-medium">{it.note}</span> : null}
        </button>
      ))}
    </div>
  );
}

export interface MenuOption<T extends string> { key: T; label: string; count?: number | null; disabled?: boolean; note?: string }

/** "Show: Free Agents": a labeled button over a single-choice menu. A value off its default gets the navy outline.
 *  `tall`: the button and its choices are 44px, the phone's tap target (the draft room's phone toolbar). */
export function FilterMenu<T extends string>({ label, value, options, onChange, isSet, valueLabel, tall = false, end = false }: { label: string; value: T; options: MenuOption<T>[]; onChange: (k: T) => void; isSet: boolean; valueLabel?: string; tall?: boolean; /** At the right edge of its row: the menu opens leftward. */ end?: boolean }) {
  const pop = usePopover();
  const chosen = options.find((o) => o.key === value);
  // In a league page's navy frame the label sits before the box, as the pages' other menus do.
  const framed = useLeagueFrame() === "navy";
  const menu = (
    <div className="relative">
      <button ref={pop.triggerRef} type="button" aria-haspopup="menu" aria-expanded={pop.open} onClick={pop.toggle} aria-label={framed ? `${label}: ${valueLabel ?? chosen?.label ?? ""}` : undefined} className={`${framed ? FRAMED_BTN : tall ? btnBaseTall : btnBase} ${isSet ? SET_CLS : "border-border"}`}>
        {!framed && <span className="text-muted-foreground">{label}:</span>}<span className={framed ? "" : "font-semibold"}>{valueLabel ?? chosen?.label ?? ""}</span><ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      {pop.open && (
        <div ref={pop.panelRef} role="menu" aria-label={label} tabIndex={-1} className={`outline-none absolute ${end ? "right-0" : "left-0"} top-full z-40 mt-1.5 max-h-[340px] min-w-[220px] overflow-y-auto rounded-xl border border-border bg-background p-1 shadow-[0_12px_32px_rgba(15,23,42,0.16)]`}>
          {options.map((o) => (
            <button key={o.key} type="button" role="menuitemradio" aria-checked={o.key === value} data-autofocus={o.key === value ? "" : undefined} disabled={o.disabled} onClick={() => { onChange(o.key); pop.close(); }}
              className={`flex ${tall ? "h-11" : "h-9"} w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-left text-[13px] ${FOCUS} ${o.key === value ? "font-semibold text-foreground" : "text-foreground"} hover:bg-muted disabled:cursor-not-allowed disabled:text-muted-foreground/60 disabled:hover:bg-transparent`}>
              <span className="flex w-4 shrink-0 justify-center">{o.key === value && <Check className="h-3.5 w-3.5 text-secondary dark:text-foreground" />}</span>
              <span className="flex-1">{o.label}</span>
              {o.count != null && <span className="tabular-nums text-muted-foreground">{o.count.toLocaleString()}</span>}
              {o.disabled && o.note && <span className="text-[11px] text-muted-foreground">{o.note}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  if (!framed) return menu;
  return <div className="inline-flex items-center gap-1.5"><span className="text-[12px] text-muted-foreground" aria-hidden>{label}</span>{menu}</div>;
}

/** The Views row: quiet underline tabs, each a preset of the filters, plus the reader's saved views. */
export function ViewsRow({ views, active, caps, onPick, saved, onPickSaved, onDeleteSaved, onSave }: {
  views: ViewDef[]; active: string | null; caps: Set<string>; onPick: (v: ViewDef) => void;
  saved: SavedView[]; onPickSaved: (v: SavedView) => void; onDeleteSaved: (name: string) => void; onSave: (name: string) => void;
}) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const framed = useLeagueFrame() === "navy";
  const tab = (key: string, label: string, on: boolean, onClick: () => void, disabled = false, extra?: ReactNode) => (
    <span key={key} className="inline-flex shrink-0 items-center gap-1">
      <button type="button" role="tab" aria-selected={on} disabled={disabled} title={disabled ? "Coming soon" : undefined} onClick={onClick}
        className={`inline-flex ${framed ? "h-[39px]" : "h-11"} items-center gap-1 whitespace-nowrap border-b-2 text-[13px] font-semibold ${FOCUS} ${on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"} disabled:cursor-not-allowed disabled:text-muted-foreground/50 disabled:hover:text-muted-foreground/50`}>
        {label}{disabled && <span className="text-[10px] font-medium">Coming Soon</span>}
      </button>
      {extra}
    </span>
  );
  const submit = () => { const n = name.trim(); if (!n) return; onSave(n); setName(""); setNaming(false); };
  return (
    <div className={framed ? "flex items-center gap-[18px] border-b border-border px-5" : "flex items-center gap-6 border-b border-border px-[18px]"}>
      {!framed && <span className="shrink-0 text-[12px] font-semibold text-muted-foreground/70">Views</span>}
      <div role="tablist" aria-label="Views" className={`flex min-w-0 flex-wrap items-center ${framed ? "gap-x-[18px]" : "gap-x-6"}`}>
        {views.map((v) => tab(v.key, v.label, active === v.key, () => onPick(v), !!v.needs && !caps.has(v.needs)))}
        {saved.map((s) => tab(`saved:${s.name}`, s.name, active === `saved:${s.name}`, () => onPickSaved(s), false,
          <button type="button" onClick={() => onDeleteSaved(s.name)} aria-label={`Delete the ${s.name} view`} title="Delete this view" className={`flex h-5 w-5 items-center justify-center rounded text-muted-foreground/60 hover:text-foreground ${FOCUS}`}><X className="h-3 w-3" /></button>))}
      </div>
      <span className="flex-1" />
      {naming ? (
        <form className="flex shrink-0 items-center gap-2 py-1.5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label className="sr-only" htmlFor="players-view-name">View Name</label>
          <input id="players-view-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setNaming(false); setName(""); } }} maxLength={40} placeholder="Name this view"
            className="h-8 w-44 rounded-lg border border-border bg-background px-2.5 text-[13px] outline-none focus:border-secondary" />
          <button type="submit" disabled={!name.trim()} className={`h-8 rounded-lg bg-secondary px-3 text-[12.5px] font-bold text-secondary-foreground disabled:opacity-50 ${FOCUS}`}>Save</button>
          <button type="button" onClick={() => { setNaming(false); setName(""); }} className={`h-8 rounded-lg px-2 text-[12.5px] font-semibold text-muted-foreground ${FOCUS}`}>Cancel</button>
        </form>
      ) : (
        <button type="button" onClick={() => setNaming(true)} className={`shrink-0 whitespace-nowrap ${framed ? "text-[12px]" : "text-[13px]"} font-semibold text-primary ${FOCUS}`}>{framed ? "" : "+ "}Save Current View</button>
      )}
    </div>
  );
}

/** Find any player: hitters and pitchers, every availability and level, whatever the filters say; clearing it brings the filters back.
 *  The draft room's search box is this box too (its own wording, width, focus ref and test id). 16px under 640px wide: iOS
 *  Safari zooms the page into any field smaller than that when it is tapped, and leaves it zoomed.
 */
export function FindPlayer({ value, onChange, placeholder = "Find any player", className = "w-[250px]", inputRef, testId }: {
  value: string; onChange: (v: string) => void; placeholder?: string; className?: string; inputRef?: RefObject<HTMLInputElement>; testId?: string;
}) {
  const framed = useLeagueFrame() === "navy";
  return (
    <label className={`flex ${framed ? "h-8" : "h-9"} ${className} shrink-0 items-center gap-2 rounded-lg border border-border bg-background px-2.5 focus-within:border-secondary`}>
      <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <input ref={inputRef} type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-[16px] outline-none sm:text-[13px]" data-testid={testId} />
      {value && <button type="button" onClick={() => onChange("")} aria-label="Clear the search" className={`flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground ${FOCUS}`}><X className="h-3.5 w-3.5" /></button>}
    </label>
  );
}

/**
 * The applied line: the live count, one pill per filter set, Clear all; the week's adds and the next waiver run on the
 * right. On a narrow card the right side drops to its own line, still on the right.
 */
export function AppliedLine({ count, note, pills, onRemove, onClearAll, right }: { count: ReactNode; /** A line after the count (a source's board). */ note?: ReactNode; pills: Pill[]; onRemove: (p: Pill) => void; onClearAll: () => void; right?: ReactNode }) {
  return (
    <div className="flex min-h-[48px] flex-wrap items-center gap-2 border-y border-border bg-card px-[18px] py-2.5 text-[13px] text-muted-foreground">
      <b className="whitespace-nowrap tabular-nums text-foreground" aria-live="polite">{count}</b>
      {note && <span>{note}</span>}
      {pills.map((p) => (
        <span key={p.id} className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-background pl-2.5 pr-1 text-[12.5px] font-semibold text-foreground">
          {p.label}
          <button type="button" onClick={() => onRemove(p)} aria-label={`Remove ${p.label}`} className={`flex h-5 w-5 items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground ${FOCUS}`}><X className="h-3 w-3" /></button>
        </span>
      ))}
      {pills.length > 0 && <button type="button" onClick={onClearAll} className={`whitespace-nowrap text-[12.5px] font-semibold underline ${FOCUS}`}>Clear All</button>}
      <div className="ml-auto">{right}</div>
    </div>
  );
}
