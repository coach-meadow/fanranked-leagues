/**
 * A season league's roster shape as the live draft room's slot counts, pure. The room (LiveMockDraft, via
 * client/src/lib/mockDraft/liveDraftState.ts) seats My Team and the needs meter by it, and prices Frank's dollars for
 * that shape (projectionRequestFor); the app's draft pool (server/mobile/appDraft.ts) prices the same dollars from it.
 * Moved here from the client unchanged so both read one copy.
 */

/** The room's baseball slot keys in My Team's order (shared/mockDraft/needs.ts). LF, CF and RF are seats of their own. */
const ROOM_ORDER = ["C", "1B", "2B", "3B", "SS", "MI", "CI", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P"];
const ROOM_SLOTS = new Set(ROOM_ORDER);
/** League slots the room has no seat for, and the seat they count as. */
const ROOM_SEAT_FOR: Record<string, string> = { IF: "UTIL" };
/** Reserve spots never score and nobody is drafted into IL: the room leaves them out. */
const ROOM_SKIPS = new Set(["BN", "IR", "IR60", "NA", "TAXI", "MiLB"]);

/**
 * A season league's roster shape as the room's slot counts, for My Team and the needs meter: its starting
 * slots, IF counted as UTIL (the room has no such seat), custom slots as UTIL, reserve spots left out, and the bench
 * padded so the slots add up to the draft's rounds. Null when the league has no slots. LF, CF and RF keep their own
 * seats; the pool then lists each player's earned
 * LF, CF and RF (server/hosted/eligibility.ts withLeagueOutfield).
 */
export function liveRoomSlots(leagueSlots: Readonly<Record<string, number>> | null | undefined, custom: readonly { count?: number | null }[] | null | undefined, rounds: number): Record<string, number> | null {
  if (!leagueSlots) return null;
  const out: Record<string, number> = {};
  const add = (k: string, n: number) => { if (n > 0) out[k] = (out[k] ?? 0) + n; };
  for (const [k, raw] of Object.entries(leagueSlots)) {
    const n = Math.max(0, Math.floor(Number(raw) || 0));
    if (!n || ROOM_SKIPS.has(k)) continue;
    if (ROOM_SLOTS.has(k)) add(k, n);
    else if (ROOM_SEAT_FOR[k]) add(ROOM_SEAT_FOR[k], n);
  }
  for (const c of custom ?? []) add("UTIL", Math.max(0, Math.floor(Number(c?.count) || 0)));
  const starters = Object.values(out).reduce((a, b) => a + b, 0);
  if (!starters) return null;
  // My Team lays seats out in the record's key order, so the keys go in the room's order, not the order they were saved in.
  const ordered: Record<string, number> = {};
  for (const k of ROOM_ORDER) if (out[k]) ordered[k] = out[k];
  ordered.BN = Math.max(0, rounds - starters);
  return ordered;
}
