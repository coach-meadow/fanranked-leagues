/**
 * The look of a table with one row per setting. A table is a bordered box under a head line, "<name> | Your
 * League"; a row is the setting's name, the league's answer in words and one action, and it opens in place. The setup
 * wizard's steps (setup/SetupRowTable.tsx) and League Settings' rows (settingsRows.tsx) both draw through these, so
 * the two screens cannot drift apart. Markup only: nothing here knows a setting.
 */
import type { ReactNode } from "react";
import { Radio } from "./Radio";

/** The table's three columns: name, the league's answer, the action. On a phone the answer sits under the name. */
export const ROW_COLS = "grid grid-cols-[minmax(0,1fr)_52px] gap-x-2.5 gap-y-0.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_58px] md:gap-x-3.5";
/** What an open row draws its control and help in. */
export const ROW_BODY = "grid gap-2 px-3.5 pb-3.5 pt-0.5";

/**
 * The box and its head line. `head` names what the rows are; the middle column is always the league's answers, headed
 * "Your League" for the commissioner and "This League" on the invite page (`answers`).
 */
export function RowTableFrame({ head, answers = "Your League", children }: { head: ReactNode; answers?: string; children: ReactNode }) {
  return (
    <div className="rt-box rounded-lg border border-border">
      <div className={`rt-head ${ROW_COLS} rounded-t-lg bg-card px-3.5 py-[7px] text-[11px] font-bold text-muted-foreground`}><span>{head}</span><span className="hidden md:block">{answers}</span><span /></div>
      {children}
    </div>
  );
}

/**
 * One row. `bold` marks an answer that is not the standard one; `ring` outlines a row someone was just taken to.
 * `children` is what the open row draws (inside ROW_BODY, by the caller). `attrs` are data attributes for whoever
 * needs to find the row again.
 */
export function RowShell({ id, label, labelId, value, bold = false, action, open, onToggle, ring = false, attrs, children }: {
  id?: string; label: ReactNode; labelId?: string; value: ReactNode; bold?: boolean; action: string; open: boolean; onToggle: () => void; ring?: boolean; attrs?: Record<string, string | undefined>; children?: ReactNode;
}) {
  return (
    <div id={id} data-setting-row {...attrs} className={`rt-row scroll-mt-24 border-t border-border/70 transition-shadow duration-300 ${open ? "bg-card/60" : ""} ${ring ? "bg-primary/5 shadow-[inset_0_0_0_2px_hsl(var(--primary))]" : ""}`}>
      <button type="button" aria-expanded={open} onClick={onToggle} className={`rt-btn ${ROW_COLS} min-h-12 w-full items-start px-3.5 py-2.5 text-left text-[13.5px] leading-[1.35] hover:bg-card md:min-h-0`}>
        <span id={labelId} className="rt-name font-semibold">{label}</span>
        <span className={`rt-val col-start-1 row-start-2 text-muted-foreground [overflow-wrap:anywhere] md:col-start-2 md:row-start-1 md:text-foreground ${bold ? "font-bold" : ""}`}>{value}</span>
        <span className="rt-act col-start-2 row-span-2 row-start-1 self-center text-right text-[12.5px] font-bold text-primary md:col-start-3 md:row-span-1 md:self-start">{open ? "Close" : action}</span>
      </button>
      {open && children}
    </div>
  );
}

/** A choice in an open row: a radio line with its one-line description. `off` says why it cannot be picked. */
export function RowChoice({ label, desc, off, on, onPick }: { label: string; desc?: string; off?: string; on: boolean; onPick: () => void }) {
  const disabled = !!off;
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={on || disabled ? undefined : onPick}
      className={`flex min-h-11 w-full items-start gap-2.5 rounded-md border px-3 py-2 text-left text-[13.5px] ${disabled ? "cursor-not-allowed border-dashed border-border bg-muted/40" : on ? "border-primary bg-primary/5" : "border-border bg-background"}`}>
      <span className="mt-0.5"><Radio on={on} disabled={disabled} /></span>
      <span className="min-w-0"><span className={`block font-semibold ${disabled ? "text-muted-foreground" : ""}`}>{label}</span>{(off ?? desc) && <span className="mt-0.5 block text-[12.5px] text-muted-foreground">{off ?? desc}</span>}</span>
    </button>
  );
}
