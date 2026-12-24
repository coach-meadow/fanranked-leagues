/**
 * What a desktop roster row does and carries, shared by the two tables that draw one: DayTable (DayView.tsx) and My
 * Team's framed table (RosterTable.tsx). Where a player on the move may land, the grip or lock, the trade builder's
 * button, the badges beside his positions, his pending note and the drop.
 */
import { GripVertical, Lock } from "lucide-react";
import type { DragEvent } from "react";
import { useLeagueFrame } from "./leagueFrame";
import { useToast } from "@/hooks/use-toast";
import { slotEligible, ineligibleReason, type CustomSlot, type SlotKey } from "@shared/hosted/rosterSlots";
import { DropForButton, dropsTomorrow, type DropForControl } from "./AddFromTeam";
import type { DayRow, TradeRowControl } from "./DayView";
import { InjuryTagBadge } from "./InjuryTagBadge";
import { CantDropShield, DropDash } from "./rowMoveMarks";

export interface RowMoveProps {
  canEdit: boolean; moving: any | null; dragging: any | null; custom: CustomSlot[];
  onPick: (p: any | null) => void; setDragging: (p: any | null) => void;
  onMove: (playerId: string, slot: SlotKey | "auto", displace?: string | null) => void;
}

/** The player on the move by tap or drag, the rows that take him, and the handlers a row wears. */
export function useRowMoves({ canEdit, moving, dragging, custom, onPick, setDragging, onMove }: RowMoveProps) {
  const { toast } = useToast();
  const active = moving ?? dragging;
  // A locked player's spot is off limits too: their game has started.
  const okHere = (r: DayRow) => !!active && !active.locked && active.playerId !== r.player?.playerId && !r.player?.locked && slotEligible(active, r.slot, custom);
  // The server says why a locked player's spot is closed (lockSpotNote, from the lock's owner).
  const whyNot = (r: DayRow): string => r.player?.locked ? (r.player.lockSpotNote ?? `${r.player.name}'s game has started, so that spot is locked for today.`)
    : `${ineligibleReason(moving, r.slot, custom) ?? `${moving.name} can't go there`}.`;
  const rowHandlers = (r: DayRow, target: boolean, isMoving: boolean) => {
    const p = r.player;
    const drop = () => { if (target && active) { onMove(active.playerId, r.slot, p?.playerId ?? null); onPick(null); setDragging(null); } };
    return {
      draggable: canEdit && !!p,
      onDragStart: (e: DragEvent) => { if (!canEdit || !p) return; setDragging(p); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", p.playerId); },
      onDragEnd: () => setDragging(null),
      onDragOver: (e: DragEvent) => { if (target) e.preventDefault(); },
      onDrop: (e: DragEvent) => { e.preventDefault(); drop(); },
      // Oct 11 2026 (L11): a tap on a spot that does not light up says why instead of doing nothing.
      onClick: () => { if (moving && target) drop(); else if (moving && !isMoving) toast({ title: "Can't move there", description: whyNot(r) }); },
    };
  };
  return { active, okHere, rowHandlers };
}

/** Grip nub: drag it, or tap it to start a move and tap again to cancel. A lock once his game has started. */
export function RowGrip({ p, isMoving, onPick, effectiveOn }: { p: any; isMoving: boolean; onPick: (p: any | null) => void; effectiveOn: string | null }) {
  const lockNote = p.lockNote ?? (effectiveOn ? "Locked for the week" : "Locked: game started");
  return p.locked
    ? <span className="flex h-6 w-4 shrink-0 items-center justify-center" title={lockNote}><Lock className="h-3.5 w-3.5 text-muted-foreground/70" aria-label={lockNote} /></span>
    : <button type="button" onClick={(e) => { e.stopPropagation(); onPick(isMoving ? null : p); }} aria-label={isMoving ? "Cancel move" : `Move ${p.name}`} title={isMoving ? "Cancel" : "Drag, or tap to move"}
        className={`flex h-7 w-4 shrink-0 cursor-grab items-center justify-center rounded ${isMoving ? "bg-primary text-primary-foreground" : "text-muted-foreground/60 hover:text-foreground"}`}><GripVertical className="h-4 w-4" /></button>;
}

/** The trade builder's button on a row: Add or Give, then Added. */
export function RowTradeButton({ p, trade }: { p: any; trade: TradeRowControl }) {
  const on = trade.has(p.playerId);
  const size = useSmallText();
  return on
    ? <button type="button" onClick={(e) => { e.stopPropagation(); trade.toggle(p); }} aria-pressed aria-label={`Take ${p.name} out of the trade`} title="In the trade. Click to take him out."
        className={`flex h-7 w-[52px] shrink-0 items-center justify-center rounded-md border border-primary bg-primary ${size} font-bold leading-none text-primary-foreground`}>Added</button>
    : <button type="button" onClick={(e) => { e.stopPropagation(); trade.toggle(p); }} aria-pressed={false} aria-label={`${trade.label} ${p.name} in the trade`} title={`${trade.label} ${p.name} to the trade`}
        className={`flex h-7 w-[52px] shrink-0 items-center justify-center rounded-md border border-primary/50 ${size} font-bold leading-none text-primary hover:bg-primary/10`}>{trade.label}</button>;
}

const TAG = "inline-flex h-4 shrink-0 items-center justify-center rounded font-bold leading-none text-white";
/** The desktop league page prints nothing under 11px; */
const useSmallText = () => (useLeagueFrame() ? "text-[11px]" : "text-[10px]");
/** A commissioner's injury status or the IL, then a prospect's P or a minor leaguer's M. */
export function RowTags({ p }: { p: any }) {
  const tag = `${TAG} ${useSmallText()}`;
  return <>
    {p.injuryTag ? <InjuryTagBadge tag={p.injuryTag} /> : p.onIl && <span className={`${tag} bg-destructive px-1`} title="On the injured list" aria-label="On the injured list">IL</span>}
    {p.prospect && <span className={`${tag} w-4 bg-orange-500`} title="Prospect" aria-label="Prospect">P</span>}
    {!p.prospect && p.inMinors && <span className={`${tag} w-4 bg-purple-600`} title="In the minors" aria-label="In the minors">M</span>}
  </>;
}

/** A claim or a move waiting on this player. */
export function RowPending({ p }: { p: any }) {
  const size = useSmallText();
  return p.pendingNote ? <div className="mt-0.5"><span className={`inline-block whitespace-normal rounded border border-orange-500/60 px-1 ${size} font-bold leading-tight text-orange-700 dark:text-orange-400`} title={p.pending === "claim" ? "A claim the waiver run decides" : "A move queued for the day boundary"}>{p.pendingNote}</span></div> : null;
}

/**
 * The drop at a row: the pick while an add waits, else a shield on the can't-drop list or the drop itself. a
 * locked player, or any player in a next-day league, still drops, effective after midnight Eastern (the label and title
 * say so). `quiet`: the framed table's outlined mark, red as the pointer reaches the row.
 */
export function RowDrop({ p, active, onDrop, dropFor, nextDay, effectiveOn, quiet = false }: { p: any; active: any | null; onDrop?: (p: any) => void; dropFor?: DropForControl; nextDay: boolean; effectiveOn: string | null; quiet?: boolean }) {
  if (dropFor) return <DropForButton p={p} control={dropFor} />;
  if (active || !onDrop) return null;
  if (p.cantDrop) return <CantDropShield name={p.name} />;
  return <DropDash quiet={quiet} onClick={() => onDrop(p)}
    ariaLabel={`Drop ${p.name}${effectiveOn ? `, effective ${effectiveOn}` : dropsTomorrow(p, nextDay) ? ", effective tomorrow" : ""}`}
    title={effectiveOn ? `Drop ${p.name}, effective ${effectiveOn} when the week's lineups reopen` : dropsTomorrow(p, nextDay) ? (p.locked && !nextDay ? `${p.name}'s game has started: drop him effective tomorrow` : `Drop ${p.name}, effective tomorrow`) : `Drop ${p.name}`} />;
}
