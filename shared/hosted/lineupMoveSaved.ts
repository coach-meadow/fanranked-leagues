/**
 * A lineup move the commissioner just made from Commissioner Tools' Set a Team's Lineup: which players changed seats, the
 * green Saved line and each moved row's note, and the moves that put it back.
 *
 * The seats come from the lineup as it stood before the move and the seats the move route answers with (PUT
 * fun/roster/slot's `seat`), so the line says what the server did, not what was asked. Undo is the same route with the
 * same rules (the lineup lock, eligibility, the reserve spots), one move after another: each player goes back to his
 * old seat once nobody still to go back sits in it, and two players who swapped swap back. A move that bumped a starter
 * down a chain (3B to 2B, the 2B to the bench) undoes in two moves; only a rotation no such order can untie (three
 * players each in the next one's seat) has no Undo. Pure.
 */
import { isReserveSlot } from "./rosterSlots";
import { andList } from "../words";

/** Each player's seat, by player id. */
export type Seats = Readonly<Record<string, string>>;
export interface SeatChange { playerId: string; from: string; to: string }
/** The move that puts a lineup move back: the route's own body (playerId, slot, displace). */
export interface LineupUndo { playerId: string; slot: string; displace: string | null }
/** `undo`: the moves that put every changed seat back, in the order to send them; null when no order can. */
export interface LineupMoveResult { changes: SeatChange[]; undo: LineupUndo[] | null }

/**
 * The moves that put `changes` back, in order. Each step sends one player back to his old seat once no player still to
 * go back sits in it (a seat a changed player has left is free for him, whatever else shares that slot, since the lineup
 * before held him there); where two players hold each other's old seats, one move swaps them back. Null when neither
 * frees a seat, a rotation of three or more.
 */
export function lineupUndoSteps(changes: readonly SeatChange[]): LineupUndo[] | null {
  const seat = new Map(changes.map((c) => [c.playerId, c.to]));
  let left = [...changes];
  const steps: LineupUndo[] = [];
  while (left.length) {
    const blocker = (c: SeatChange) => left.find((p) => p !== c && seat.get(p.playerId) === c.from);
    const free = left.find((c) => !blocker(c));
    if (free) {
      steps.push({ playerId: free.playerId, slot: free.from, displace: null });
      seat.set(free.playerId, free.from);
      left = left.filter((c) => c !== free);
      continue;
    }
    const swap = left.map((c) => [c, blocker(c)!] as const).find(([c, p]) => p.from === seat.get(c.playerId));
    if (!swap) return null;
    const [c, p] = swap;
    steps.push({ playerId: c.playerId, slot: c.from, displace: p.playerId });
    seat.set(c.playerId, c.from);
    seat.set(p.playerId, p.from);
    left = left.filter((x) => x !== c && x !== p);
  }
  return steps;
}

/** The players whose seats changed, the player who was moved first, and the moves that undo it, if any order can. */
export function lineupMoveResult(before: Seats, after: Seats, moverId: string): LineupMoveResult {
  const changes = Object.keys(after)
    .filter((id) => typeof before[id] === "string" && typeof after[id] === "string" && before[id] !== after[id])
    .map((id) => ({ playerId: id, from: before[id], to: after[id] }))
    .sort((a, b) => Number(b.playerId === moverId) - Number(a.playerId === moverId));
  const mover = changes.find((c) => c.playerId === moverId);
  if (!mover) return { changes, undo: null };
  return { changes, undo: lineupUndoSteps(changes) };
}

const sitting = (slot: string) => slot === "BN" || isReserveSlot(slot);

/** The green line's words: "Saved for Bronx Bombers." then "Aaron Judge moved from BN to OF and Jarren Duran to BN for
 *  Thu, Apr 9." An undo reads "Undone for ..." and "... moved back from OF to BN ...". */
export function lineupSavedLine(o: { team: string; changes: readonly SeatChange[]; name: (playerId: string) => string; slot: (slot: string) => string; day: string; undone?: boolean }): { lead: string; rest: string } {
  const lead = `${o.undone ? "Undone" : "Saved"} for ${o.team}.`;
  if (!o.changes.length) return { lead, rest: `No spots changed for ${o.day}.` };
  const [first, ...rest] = o.changes;
  const parts = [`${o.name(first.playerId)} moved ${o.undone ? "back " : ""}from ${o.slot(first.from)} to ${o.slot(first.to)}`, ...rest.map((c) => `${o.name(c.playerId)} to ${o.slot(c.to)}`)];
  return { lead, rest: `${andList(parts)} for ${o.day}.` };
}

/** A moved row's note, as drawn: the player moved gets "Saved. Moved up from BN." (or "Saved. Moved to BN."), a player
 *  it moved "Moved to BN.", and "No game today." follows for a player with no game on the day shown, when it is today. */
export function lineupSavedRowNote(c: SeatChange, o: { mover: boolean; slot: (slot: string) => string; noGameToday?: boolean; undone?: boolean }): string {
  const lead = o.mover ? (o.undone ? "Undone. " : "Saved. ") : "";
  const move = o.undone ? `Moved back to ${o.slot(c.to)}.` : sitting(c.from) && !sitting(c.to) ? `Moved up from ${o.slot(c.from)}.` : `Moved to ${o.slot(c.to)}.`;
  return `${lead}${move}${o.noGameToday ? " No game today." : ""}`;
}
