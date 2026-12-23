/** The radio dot every list of choices draws. Its own file: both the site shell and the setting rows use it. */

/** `disabled` greys the ring for a choice that cannot be picked (a PickCard that is off). */
export function Radio({ on, disabled = false }: { on: boolean; disabled?: boolean }) {
  return <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 ${disabled ? "border-border bg-muted" : on ? "border-primary" : "border-border"}`}>{on && !disabled && <span className="h-[9px] w-[9px] rounded-full bg-primary" />}</span>;
}
