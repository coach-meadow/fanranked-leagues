/** A radio card: a title in the display face, an optional tag, and a line under it. The setup wizard and the stat builder use it. */
import type { ReactNode } from "react";
import { Radio } from "./DesktopShell";

/**
 * Columns by the group's own width, not the viewport (W101): the setup wizard's body is a narrow column beside its
 * step list even on a wide screen. Two across from 448px of group, three only from 720px (room for "Deep Dynasty" and
 * its tag on one line), four from 896px; one column below 448px.
 */
const PICK_COLS = { 2: "@md:grid-cols-2", 3: "@md:grid-cols-2 @[720px]:grid-cols-3", 4: "@md:grid-cols-2 @4xl:grid-cols-4" } as const;

/**
 * A group of PickCards (W107): one radio group, named by `label` (the group's visible heading when it has one), in as
 * many columns as its own width has room for.
 */
export function PickCards({ label, cols = 2, children }: { label: string; cols?: keyof typeof PICK_COLS; children: ReactNode }) {
  return <div className="@container"><div role="radiogroup" aria-label={label} className={`grid gap-2.5 ${PICK_COLS[cols]}`}>{children}</div></div>;
}

/**
 * `note` is a second line under the description; `status` a third, bold, in the brand color when `good`. No pill on the card. `disabled` is a choice this
 * league cannot make (the Keepers step's A Draft Pick in a dynasty league): a dashed card that does nothing, its
 * description saying why.
 */
export function PickCard({ on, title, tag, desc, note, status, disabled = false, onClick }: { on: boolean; title: string; tag?: string; desc: string; note?: string; status?: { text: string; good: boolean }; disabled?: boolean; onClick: () => void }) {
  const surface = disabled ? "cursor-not-allowed border-dashed border-border bg-muted/40" : on ? "border-primary bg-primary/5" : "border-border bg-background";
  return (
    // A checked radio card does nothing: re-tapping it must never reset what was picked under it (W030).
    <button type="button" role="radio" aria-checked={on && !disabled} disabled={disabled} onClick={on || disabled ? undefined : onClick} className={`flex w-full flex-col gap-1 rounded-[9px] border-2 p-3.5 text-left ${surface}`}>
      <span className="flex items-center gap-2.5"><Radio on={on} disabled={disabled} /><span className={`font-display text-[22px] leading-none${disabled ? " text-muted-foreground" : ""}`}>{title}</span>
        {tag && <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] font-bold text-muted-foreground">{tag}</span>}</span>
      <span className="text-[13px] leading-snug text-muted-foreground">{desc}</span>
      {note && <span className="text-[13px] leading-snug text-muted-foreground">{note}</span>}
      {status && <span className={`text-[13px] font-semibold leading-snug ${status.good ? "text-primary" : "text-muted-foreground"}`}>{status.text}</span>}
    </button>
  );
}
