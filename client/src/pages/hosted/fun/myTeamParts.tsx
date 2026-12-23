/**
 * My Team, direction A "Grouped Cards": The switch (40x24, green when on), the (i) tap that opens a note under its row, a card's
 * head, and one switch row. The Settings tab's My Team page (TeamSettings), its Managers card, its Discord card and
 * Leave League draw with these; nothing else on the site does, so the site's own Toggle and InfoTip keep their looks.
 */
import { useId, useState, type ReactNode, type MouseEvent } from "react";
import "./settingsStyles";

/** `label` names it for a screen reader. */
export function MtSwitch({ on, onChange, label, disabled = false }: { on: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} data-no-touch-target=""
      className={on ? "sw on" : "sw"} onClick={(e: MouseEvent) => { e.preventDefault(); onChange(!on); }}>
      <i />
    </button>
  );
}

/** Open state for one (i) tap: the button sits after a label, the note opens where the caller puts it. */
export function useTap() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return { open, id, toggle: () => setOpen((o) => !o) };
}

export function TapButton({ tap, label }: { tap: ReturnType<typeof useTap>; label: string }) {
  return (
    <button type="button" className={tap.open ? "ib on" : "ib"} aria-label={`About ${label}`} aria-expanded={tap.open} aria-controls={tap.id} data-no-touch-target=""
      onClick={(e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); tap.toggle(); }}>i</button>
  );
}

export function TapNote({ tap, children }: { tap: ReturnType<typeof useTap>; children: ReactNode }) {
  return tap.open ? <div className="tip" id={tap.id} role="note">{children}</div> : null;
}

/** A card's head: a Bebas title (with its (i) when it has a note) and the right side; the note opens under the head. */
export function MtCardHead({ title, right, note }: { title: string; right?: ReactNode; note?: ReactNode }) {
  const tap = useTap();
  return (
    <>
      <div className="cardhead"><div className="h">{title}{note ? <TapButton tap={tap} label={title} /> : null}</div>{right}</div>
      {note ? <div className="tippad"><TapNote tap={tap}>{note}</TapNote></div> : null}
    </>
  );
}

/** One switch row: the label, its (i) with the hint, and the switch (or `control` in its place). */
export function MtSwitchRow({ label, hint, on, onChange, disabled, control }: { label: string; hint?: string; on?: boolean; onChange?: (next: boolean) => void; disabled?: boolean; control?: ReactNode }) {
  const tap = useTap();
  return (
    <div className="row">
      <div className="l"><b>{label}</b>{hint ? <TapButton tap={tap} label={label} /> : null}</div>
      {control ?? <MtSwitch on={!!on} onChange={(v) => onChange?.(v)} label={label} disabled={disabled} />}
      {hint ? <TapNote tap={tap}>{hint}</TapNote> : null}
    </div>
  );
}

export const HelpMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /><path d="M5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6" /></svg>
);
export const InboxMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 13l2-8h12l2 8v6H4z" /><path d="M4 13h5l1 2h4l1-2h5" /></svg>
);
export const DownMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
);

