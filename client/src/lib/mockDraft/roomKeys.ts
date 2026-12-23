/**
 * Pure helpers behind the draft room's ergonomics (spec item 9): keyboard
 * intent mapping, list highlight movement, queue reordering (drag and
 * keyboard), and the "auto-pick from my queue" fallback. No DOM, no React,
 * so node:test covers them directly.
 */

export type RoomKeyAction =
  | "search"   // "/" focuses the player search
  | "up"       // move highlight up
  | "down"     // move highlight down
  | "confirm"  // Enter: arm or confirm the draft of the highlighted row
  | "queue"    // Q: queue / unqueue the highlighted row
  | "skip"     // Space: skip to my pick
  | "help"     // ?: shortcut sheet
  | "view"     // B: Command Center / Board switch (baseball mock room)
  | "escape";  // Esc: pause reveal / cancel confirm / close sheets

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** Lower-cased tag name of the event target ("input", "button", ...). */
  targetTag?: string;
  /** contentEditable target. */
  editable?: boolean;
}

/** Map a keydown to a room action. Typing fields keep their keys, except
 *  Escape (always) so a search box can be left with the same key that
 *  pauses the reveal. Modifier chords are never intercepted. */
export function keyIntent(e: KeyLike): RoomKeyAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const tag = e.targetTag ?? "";
  const typing = e.editable || tag === "input" || tag === "textarea" || tag === "select";
  if (e.key === "Escape") return "escape";
  if (typing) return null;
  // A focused button or link keeps its native Enter/Space activation.
  if ((tag === "button" || tag === "a") && (e.key === "Enter" || e.key === " " || e.key === "Spacebar")) return null;
  switch (e.key) {
    case "/": return "search";
    case "ArrowUp": return "up";
    case "ArrowDown": return "down";
    case "Enter": return "confirm";
    case "q": case "Q": return "queue";
    case " ": case "Spacebar": return "skip";
    case "?": return "help";
    // Command Center / Board switch (baseball mock room); other rooms ignore it.
    case "b": case "B": return "view";
    default: return null;
  }
}

/** Next highlight index after moving `delta` rows in a list of `length`.
 *  From "nothing highlighted" (-1) the first move lands on row 0 either way;
 *  the ends clamp instead of wrapping so a held key parks at the edge. */
export function moveHighlight(current: number, delta: number, length: number): number {
  if (length <= 0) return -1;
  if (current < 0 || current >= length) return 0;
  return Math.max(0, Math.min(length - 1, current + delta));
}

/** Move `list[from]` to index `to` (positions in the same list). */
export function reorder<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return [...list];
  const clampedTo = Math.max(0, Math.min(list.length - 1, to));
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(clampedTo, 0, item);
  return next;
}

/** Given the vertical extents of the rows (in order) and a pointer y, which
 *  row index the dragged item should land on. Past the last row lands last;
 *  above the first lands first. */
export function dropIndexForY(rows: readonly { top: number; bottom: number }[], y: number): number {
  if (rows.length === 0) return 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (y < (r.top + r.bottom) / 2) return i;
  }
  return rows.length - 1;
}

/** Enter-to-draft misfire guard: the second Enter counts only after the
 *  confirm bar has been up for `minMs` (a held key repeats faster than that). */
export const CONFIRM_MIN_MS = 250;
export function confirmAccepted(armedAt: number, now: number, minMs = CONFIRM_MIN_MS): boolean {
  return now - armedAt >= minMs;
}

// The queue's first usable player is the pick-choosing owner's (shared/mockDraft/strategy.ts), which the app's mock autopick reads too.
export { firstLegalQueued } from "@shared/mockDraft/strategy";
