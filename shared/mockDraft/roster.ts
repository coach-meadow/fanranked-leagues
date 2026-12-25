import type { PoolPlayer, SlotCounts } from "./types";
import { positionsOf } from "./types";
import { SPORTS } from "../constants/sports";
import { slotEligible } from "../hosted/rosterSlots";

export interface RosterCounts {
  byPosition: Record<string, number>;
  total: number;
}

export function countRoster(picks: PoolPlayer[]): RosterCounts {
  const byPosition: Record<string, number> = {};
  let total = 0;
  for (const p of picks) {
    if (p.position === "PICK") continue; // startup pick assets take no slot
    byPosition[p.position] = (byPosition[p.position] ?? 0) + 1;
    total += 1;
  }
  return { byPosition, total };
}

// ---------------------------------------------------------------------------
// Baseball roster legality — multi-position eligibility.
//
// A greedy fill is not exact here: a 2B/SS can seat at 2B, SS, MI,
// UTIL, or BN, and whether a roster fits depends on the ASSIGNMENT of
// players to slots, not position counts. Rosters are tiny (<= ~30 players,
// <= ~30 seats), so exact bipartite matching (Kuhn's augmenting paths) is
// effectively free and never wrong.

export const BASEBALL_DEDICATED = SPORTS.baseball.dedicatedPositions;
export const BASEBALL_COMPOSITE: Record<string, readonly string[]> = {
  MI: ["2B", "SS"],
  CI: ["1B", "3B"],
  UTIL: ["C", "1B", "2B", "3B", "SS", "OF", "DH"],
  P: ["SP", "RP"],
};

interface SeatDef { key: string; eligible: (positions: string[]) => boolean }

/** LF, CF and RF seats: a league's split outfield. A player carries LF, CF or RF only where his league earned it for him. */
const SPLIT_OUTFIELD_SEATS = ["LF", "CF", "RF"] as const;

/** A DH seat takes any hitter, the hosted league rule (shared/hosted/rosterSlots.ts slotEligible "DH"). */
const dhEligible = (positions: string[]) => slotEligible({ positions }, "DH");

/** Expand a slots record into individual seats. `startersOnly` drops BN.
 *  DH seats (a season league's, liveRoomSlots) come right before UTIL, the
 *  order a hosted lineup seats them (rosterSlots ACTIVE_SLOTS), so an extra
 *  bat takes a DH seat, then UTIL, then the bench. A slots record with no DH
 *  (every mock preset) seats exactly as before. */
function seatList(slots: SlotCounts, startersOnly: boolean): SeatDef[] {
  const seats: SeatDef[] = [];
  const push = (key: string, count: number, eligible: SeatDef["eligible"]) => {
    for (let i = 0; i < count; i++) seats.push({ key, eligible });
  };
  // A season league's LF / CF / RF seats (liveRoomSlots) first, so a player who earned one takes it before an OF seat.
  // No mock preset has them.
  for (const key of SPLIT_OUTFIELD_SEATS) push(key, slots[key] ?? 0, (ps) => ps.includes(key));
  for (const key of BASEBALL_DEDICATED) {
    push(key, slots[key] ?? 0, (ps) => ps.includes(key));
  }
  for (const [key, elig] of Object.entries(BASEBALL_COMPOSITE)) {
    if (key === "UTIL") push("DH", slots.DH ?? 0, dhEligible);
    push(key, slots[key] ?? 0, (ps) => ps.some((pos) => elig.includes(pos)));
  }
  if (!startersOnly) push("BN", slots.BN ?? 0, () => true);
  return seats;
}

/** Max players seatable into the given seats (Kuhn's augmenting paths). */
function maxSeating(players: string[][], seats: SeatDef[]): number {
  return seatAssignment(players, seats).seated;
}

/**
 * The matching itself: `seatOf[seatIndex]` = player index or -1. The LF / CF / RF seats are matched first, so as many of
 * them fill as can; augmenting never empties a filled seat, so the full pass after keeps them filled and still seats the
 * most players (a player with LF and RF goes to RF when an LF-only player needs LF).
 */
function seatAssignment(players: string[][], seats: SeatDef[]): { seated: number; seatOf: number[] } {
  const seatOf: number[] = new Array(seats.length).fill(-1);
  const playerSeated: boolean[] = new Array(players.length).fill(false);
  const split = seats.map((s) => (SPLIT_OUTFIELD_SEATS as readonly string[]).includes(s.key));
  const tryPlace = (pi: number, visited: boolean[], open: (si: number) => boolean): boolean => {
    for (let si = 0; si < seats.length; si++) {
      if (visited[si] || !open(si) || !seats[si].eligible(players[pi])) continue;
      visited[si] = true;
      if (seatOf[si] === -1 || tryPlace(seatOf[si], visited, open)) {
        seatOf[si] = pi;
        return true;
      }
    }
    return false;
  };
  let seated = 0;
  const pass = (open: (si: number) => boolean) => {
    for (let pi = 0; pi < players.length; pi++) {
      if (!playerSeated[pi] && tryPlace(pi, new Array(seats.length).fill(false), open)) { playerSeated[pi] = true; seated++; }
    }
  };
  if (split.some(Boolean)) pass((si) => split[si]);
  pass(() => true);
  return { seated, seatOf };
}

/**
 * One roster matched into its seats once, then asked about one more player at a time. `takes` is true when seating him
 * too would fill one more seat: the matching is already the largest there is, so that happens exactly when he can reach
 * an open seat by moving seated players along (an augmenting path), and nobody is matched again to find out.
 */
function oneMorePlayer(players: string[][], seats: SeatDef[]): { seated: number; takes: (positions: string[]) => boolean } {
  const { seated, seatOf } = seatAssignment(players, seats);
  const takes = (positions: string[]): boolean => {
    if (seated >= seats.length) return false;
    const visited: boolean[] = new Array(seats.length).fill(false);
    const toSeat = [positions];
    while (toSeat.length > 0) {
      const mover = toSeat.pop()!;
      for (let si = 0; si < seats.length; si++) {
        if (visited[si] || !seats[si].eligible(mover)) continue;
        if (seatOf[si] === -1) return true;
        visited[si] = true;
        toSeat.push(players[seatOf[si]]);
      }
    }
    return false;
  };
  return { seated, takes };
}

/** Starters seated per slot key under a maximum starters-only matching (the
 *  live needs meter). Bench is not part of it: whoever is not seated here
 *  sits on the bench. Keys follow the slot record; zero-count keys are
 *  omitted. */
export function baseballStarterFill(eligibility: string[][], slots: SlotCounts): Record<string, number> {
  const starters = seatList(slots, true);
  const { seatOf } = seatAssignment(eligibility, starters);
  const out: Record<string, number> = {};
  for (const [key, n] of Object.entries(slots)) if (key !== "BN" && n > 0) out[key] = 0;
  starters.forEach((seat, i) => {
    if (seatOf[i] !== -1) out[seat.key] = (out[seat.key] ?? 0) + 1;
  });
  return out;
}

/** Eligibility lists for a roster, PICK assets excluded (they take no seat). */
export function rosterEligibility(picks: PoolPlayer[]): string[][] {
  return picks.filter((p) => p.position !== "PICK").map((p) => positionsOf(p));
}

/** Does the whole roster (bench included) seat legally? */
export function fitsBaseballRoster(eligibility: string[][], slots: SlotCounts): boolean {
  return maxSeating(eligibility, seatList(slots, false)) === eligibility.length;
}

/** fitsBaseballRoster for one roster plus one more player, asked of many players: the roster is matched once. */
export function rosterFitter(eligibility: string[][], slots: SlotCounts): (playerPositions: string[]) => boolean {
  const { seated, takes } = oneMorePlayer(eligibility, seatList(slots, false));
  return (playerPositions) => seated === eligibility.length && takes(playerPositions);
}

/** Unfilled STARTING seats, plus every real position that could still fill
 *  one — the baseball analog of unfilledStarters. */
export function baseballUnfilledStarters(eligibility: string[][], slots: SlotCounts): { total: number; positions: Set<string> } {
  const starters = seatList(slots, true);
  const { seated, takes } = oneMorePlayer(eligibility, starters);
  const total = Math.max(0, starters.length - seated);
  const positions = new Set<string>();
  if (total > 0) {
    for (const pos of SPORTS.baseball.rosterPositions) {
      if (takes([pos])) positions.add(pos);
    }
  }
  return { total, positions };
}

/** Would this player fill a starting seat the roster can't currently fill?
 *  Drives the bots' need urgency (the analog of unfilledDedicated > 0). */
export function baseballFillsStarter(eligibility: string[][], slots: SlotCounts, playerPositions: string[]): boolean {
  const starters = seatList(slots, true);
  const seated = maxSeating(eligibility, starters);
  if (seated >= starters.length) return false;
  return maxSeating([...eligibility, playerPositions], starters) > seated;
}

/**
 * baseballFillsStarter for one roster, asked of many players: the roster is matched once, and players who play the same
 * positions share one answer.
 */
export function starterFiller(eligibility: string[][], slots: SlotCounts): (playerPositions: string[]) => boolean {
  const { takes } = oneMorePlayer(eligibility, seatList(slots, true));
  const answers = new Map<string, boolean>();
  return (playerPositions) => {
    const key = playerPositions.join("/");
    let fills = answers.get(key);
    if (fills == null) answers.set(key, (fills = takes(playerPositions)));
    return fills;
  };
}

/** One seat in the room's My Team panel: its slot key and the roster index
 *  seated there (-1 = empty). */
export interface LineupSeat { slot: string; player: number }

/**
 * Where the manager put each player in the room's My Team, by roster index: a slot key ("LF", "UTIL", "BN", "MiLB"), or null where the room seats him. A pin holds
 * only while the player can sit there and the seat is free; otherwise the room seats him as it would.
 */
export type SeatPins = readonly (string | null | undefined)[];

/** Can a player with these positions sit in this slot? The bench takes anyone; a Minors spot takes a minors-eligible
 *  player only. */
export function seatTakes(slot: string, positions: string[], minorsEligible = false): boolean {
  if (slot === "BN") return true;
  if (slot === "MiLB") return minorsEligible;
  return seatList({ [slot]: 1 }, true).some((s) => s.eligible(positions));
}

/**
 * The roster laid out seat by seat (the room's My Team panel), slot keys in
 * the order of the `slots` record, bench seats last. Pinned players (`pins`,
 * the manager's own moves) take their seats first; everyone else is matched
 * into the seats left (the same maximum matching as the needs meter), then
 * whoever is left fills the bench in roster order; players past the last seat
 * are dropped. With no pins this is the needs meter's lineup. Pass the roster
 * plus a candidate to preview where he would land.
 */
export function baseballLineup(eligibility: string[][], slots: SlotCounts, pins: SeatPins = []): LineupSeat[] {
  const starters = seatList(slots, true);
  const seatOf: number[] = new Array(starters.length).fill(-1);
  const pinned = new Set<number>();
  pins.forEach((pin, i) => {
    if (!pin || i >= eligibility.length) return;
    if (pin === "BN") { pinned.add(i); return; }
    const si = starters.findIndex((seat, k) => seat.key === pin && seatOf[k] === -1 && seat.eligible(eligibility[i]));
    if (si !== -1) { seatOf[si] = i; pinned.add(i); }
  });
  const open = starters.map((_, k) => k).filter((k) => seatOf[k] === -1);
  const rest = eligibility.map((_, i) => i).filter((i) => !pinned.has(i));
  const matched = seatAssignment(rest.map((i) => eligibility[i]), open.map((k) => starters[k]));
  matched.seatOf.forEach((p, j) => { if (p !== -1) seatOf[open[j]] = rest[p]; });
  const byKey = new Map<string, number[]>();
  starters.forEach((seat, i) => {
    const list = byKey.get(seat.key) ?? [];
    list.push(seatOf[i]);
    byKey.set(seat.key, list);
  });
  const seated = new Set(seatOf.filter((x) => x !== -1));
  const out: LineupSeat[] = [];
  for (const [key, n] of Object.entries(slots)) {
    if (key === "BN" || n <= 0) continue;
    for (const player of byKey.get(key) ?? []) out.push({ slot: key, player });
  }
  const bench = eligibility.map((_, i) => i).filter((i) => !seated.has(i));
  const benchSeats = slots.BN ?? 0;
  for (let i = 0; i < benchSeats; i++) out.push({ slot: "BN", player: bench[i] ?? -1 });
  return out;
}

/**
 * The pins after the manager moves player `mover` into a `toSlot` seat. Every player in a starting
 * seat or a Minors spot keeps the seat he is in, so one move never shuffles the rest; a player the manager benched stays
 * benched. `occupant` is the player sitting in the seat he was dropped on (-1 for an open seat): he takes the mover's
 * old seat where he can sit there, and is otherwise seated by the room. The caller offers only seats the mover can take
 * (`seatTakes`).
 */
export function moveSeat(lineup: readonly LineupSeat[], eligibility: string[][], pins: SeatPins, mover: number, toSlot: string, occupant: number, minorsEligible: readonly boolean[] = []): (string | null)[] {
  const next: (string | null)[] = eligibility.map((_, i) => (pins[i] === "BN" ? "BN" : null));
  for (const seat of lineup) if (seat.player >= 0 && seat.slot !== "BN") next[seat.player] = seat.slot;
  const from = lineup.find((s) => s.player === mover)?.slot ?? "BN";
  next[mover] = toSlot;
  if (occupant >= 0 && occupant !== mover) {
    next[occupant] = seatTakes(from, eligibility[occupant], !!minorsEligible[occupant]) ? from : null;
  }
  return next;
}

/**
 * The lineup with a league's Minors spots: up to `minors.seats` minors-eligible players, in roster order, sit in "MiLB" seats first; everyone else seats
 * as baseballLineup does. A player the manager moved to a Minors spot sits there first, and one he moved up stays up
 * (`pins`). Every seat index points into `eligibility`; an open Minors seat is -1.
 */
export function lineupWithMinors(eligibility: string[][], slots: SlotCounts, minors: { seats: number; eligible: readonly boolean[] } | null, pins: SeatPins = []): LineupSeat[] {
  if (!minors || minors.seats <= 0) return baseballLineup(eligibility, slots, pins.map((p) => (p === "MiLB" ? null : p)));
  // Moved to a Minors spot first, then every other minors-eligible player the manager has not moved up.
  const down: number[] = [];
  const take = (i: number) => { if (minors.eligible[i] && down.length < minors.seats && !down.includes(i)) down.push(i); };
  eligibility.forEach((_, i) => { if (pins[i] === "MiLB") take(i); });
  eligibility.forEach((_, i) => { if (!pins[i]) take(i); });
  const rest = eligibility.map((_, i) => i).filter((i) => !down.includes(i));
  const seats = baseballLineup(rest.map((i) => eligibility[i]), slots, rest.map((i) => (pins[i] === "MiLB" ? null : pins[i]))).map((s) => ({ slot: s.slot, player: s.player === -1 ? -1 : rest[s.player] }));
  for (let k = 0; k < minors.seats; k++) seats.push({ slot: "MiLB", player: down[k] ?? -1 });
  return seats;
}
