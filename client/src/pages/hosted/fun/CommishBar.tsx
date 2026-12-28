/**
 * The commissioner bar: one navy bar at the
 * top of every page a Commissioner Tools row opens, with Back to Commissioner Tools and what the page is, and on Set a
 * Team's Lineup a Team picker up front. On a phone the words come first, then Back, then the picker across the width.
 * With the picker it edits a team, so it wears Commissioner Mode's red.
 * The words and the picker's teams are shared/hosted/commishBar.ts; when it shows is commishReturn.ts.
 */
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { COMMISH_BAR_BACK, LINEUP_PICKER_HEAD, LINEUP_PICKER_LABEL, type BarTitle, type PickerTeam } from "@shared/hosted/commishBar";

export interface CommishBarPicker { teams: readonly PickerTeam[]; value: string; onPick: (id: string) => void }

/** The Team picker: the team in the bar, and a menu of every team with its record. */
function TeamPicker({ picker, compact }: { picker: CommishBarPicker; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const on = picker.teams.find((t) => t.id === picker.value) ?? null;
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div ref={box} className={compact ? "relative basis-full" : "relative shrink-0"}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open} data-testid="commish-team-picker"
        className={`flex h-9 items-center gap-2 whitespace-nowrap rounded-md bg-background px-3 text-[13px] font-semibold text-foreground ${compact ? "w-full justify-between" : ""}`}>
        <span className={`font-medium text-muted-foreground ${compact ? "mr-auto" : ""}`}>{LINEUP_PICKER_LABEL}</span>
        <span>{on?.name ?? ""}</span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div role="listbox" aria-label={LINEUP_PICKER_HEAD} className={`absolute z-40 mt-2 overflow-hidden rounded-[9px] border border-border bg-background text-foreground shadow-[0_10px_28px_rgba(19,35,57,0.2)] ${compact ? "inset-x-0" : "right-0 w-[300px]"}`}>
          <div className="border-b border-border bg-card px-3.5 py-2.5 text-[11px] font-bold text-muted-foreground">{LINEUP_PICKER_HEAD}</div>
          <div className="max-h-[70vh] overflow-y-auto">
            {picker.teams.map((t) => {
              const sel = t.id === picker.value;
              return (
                <button key={t.id} type="button" role="option" aria-selected={sel} onClick={() => { setOpen(false); if (!sel) picker.onPick(t.id); }}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 border-b border-border/70 px-3.5 text-left text-[13px] font-semibold last:border-b-0 ${sel ? "bg-primary/10 text-[color:var(--brand-ink)] dark:text-primary" : "hover:bg-card"}`}>
                  <span className="min-w-0 break-words">{t.name}</span>
                  <span className="shrink-0 text-[12px] font-medium text-muted-foreground">{t.record ?? ""}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function CommishBar({ title, onBack, picker = null, compact, sticky = false }: { title: BarTitle; onBack: () => void; picker?: CommishBarPicker | null; compact: boolean; /** Held under the site header (a League Settings section, opened low on a long step); settingsShell.css moves the frame's own sticky parts down by its height. */ sticky?: boolean }) {
  const words = <span className={compact ? "order-first basis-full text-[13.5px] leading-snug" : "min-w-0 flex-1 text-[14px]"}>{title.before}<b className="font-bold">{title.bold}</b>{title.after}</span>;
  return (
    <div className={`${picker ? "bg-destructive" : "bg-secondary"} text-white ${sticky ? "lg:sticky lg:top-[65px] lg:z-30" : ""}`} role="region" aria-label="Commissioner Tools" data-testid="commish-bar" data-commish-bar-sticky={sticky ? "" : undefined}>
      <div className={compact ? "flex flex-wrap items-center gap-2 px-4 py-2.5" : `mx-auto flex max-w-[1240px] items-center gap-4 px-8 ${sticky ? "h-[52px]" : "min-h-[52px]"}`}>
        <button type="button" onClick={onBack} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-white/10 text-[13px] font-bold text-white hover:bg-white/15 ${compact ? "h-9 pl-1 pr-2.5" : "py-1.5 pl-1 pr-2.5"}`}>
          <ChevronLeft className="h-4 w-4" aria-hidden />{COMMISH_BAR_BACK}
        </button>
        {words}
        {picker && <TeamPicker picker={picker} compact={compact} />}
      </div>
    </div>
  );
}
