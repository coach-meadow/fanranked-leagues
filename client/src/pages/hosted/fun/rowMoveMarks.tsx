/**
 * The add and drop marks on a player row: "make sure the drop is just a small red dash" and "make the
 * add button just a green plus sign. If the player is on waivers, make it an orange plus sign". Icons only, so the
 * stats keep their room; when the move takes effect, and why one is off, is in each mark's label and title, and the
 * sheet it opens says it again.
 *
 *  - DropDash: the drop on a desktop roster row (the Team tab's table), standing or picking who goes for an add.
 *  - CantDropShield: a player on the league's can't-drop list, in the dash's place.
 *  - AddPlus: the add on a Players row, desktop and phone: green, orange for a waiver claim, gray when it is off.
 *  - CompactPlus: the add on the phone's compact (38px) Players row, a small outlined plus.
 */
import { CircleMinus, Minus, Plus, ShieldCheck } from "lucide-react";
import { FOCUS, HIT } from "./AppShell";

/** `picked`: the player picked to go for an add, solid red. `quiet`: My Team's framed table, a gray outline at the end of the row that turns red with the pointer on it. */
export function DropDash({ onClick, ariaLabel, title, picked, quiet = false }: { onClick: () => void; ariaLabel: string; title?: string; picked?: boolean; quiet?: boolean }) {
  return (
    <button type="button" data-no-touch-target="" onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={ariaLabel} title={title} aria-pressed={picked}
      className={`${HIT} ${FOCUS} flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${picked ? "bg-destructive text-white" : quiet ? "text-[#B4BECB] hover:bg-destructive/10 focus-visible:text-destructive group-hover/row:text-destructive dark:text-muted-foreground/60" : "text-destructive hover:bg-destructive/10"}`}>
      {quiet && !picked ? <CircleMinus aria-hidden className="h-[15px] w-[15px]" strokeWidth={1.8} /> : <Minus aria-hidden className="h-4 w-4" strokeWidth={3} />}
    </button>
  );
}

export function CantDropShield({ name }: { name: string }) {
  return (
    <span title={`${name} is on the league's can't-drop list`} aria-label={`${name} is on the can't-drop list`} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground">
      <ShieldCheck className="h-3.5 w-3.5" />
    </span>
  );
}

/** "add": a free agent (green); "claim": a player on waivers (orange); "off": the add is not open (gray, disabled). */
export type AddTone = "add" | "claim" | "off";

const TONE: Record<AddTone, string> = {
  add: "text-primary hover:bg-primary/10",
  claim: "text-orange-600 hover:bg-orange-500/10 dark:text-orange-400",
  off: "cursor-not-allowed text-muted-foreground/50",
};

/** `phone`: the phone row's 44 by 40 target; else a 32px square beside the desktop row's star. */
export function AddPlus({ tone, onClick, ariaLabel, title, phone = false }: { tone: AddTone; onClick?: () => void; ariaLabel: string; title?: string; phone?: boolean }) {
  const off = tone === "off";
  return (
    <button type="button" data-no-touch-target="" disabled={off} aria-disabled={off || undefined} onClick={off ? undefined : (e) => { e.stopPropagation(); onClick?.(); }}
      aria-label={ariaLabel} title={title}
      className={`${HIT} ${FOCUS} flex shrink-0 items-center justify-center rounded-lg ${phone ? "h-10 w-11" : "h-8 w-8"} ${TONE[tone]}`}>
      <Plus aria-hidden className={phone ? "h-6 w-6" : "h-5 w-5"} strokeWidth={3} />
    </button>
  );
}

/** The phone's compact Players row: a 20px outlined plus, green for an add and amber for a waiver claim. */
export function CompactPlus({ claim = false, onClick, ariaLabel, title }: { claim?: boolean; onClick: () => void; ariaLabel: string; title?: string }) {
  return (
    <button type="button" data-no-touch-target="" onClick={onClick} aria-label={ariaLabel} title={title}
      className={`${HIT} flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded border text-[14px] font-bold leading-none ${claim ? "border-amber-500 text-amber-700" : "border-primary text-primary"}`}>+</button>
  );
}
