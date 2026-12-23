/** Set a Team's Lineup's Saved line, the moved rows' notes and Undo. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineupMoveResult, lineupSavedLine, lineupSavedRowNote } from "./lineupMoveSaved";

const NAMES: Record<string, string> = { judge: "Aaron Judge", duran: "Jarren Duran", tucker: "Kyle Tucker", skenes: "Paul Skenes" };
const name = (id: string) => NAMES[id] ?? id;
const slot = (s: string) => (s === "IR" ? "IL" : s);
const DAY = "Thu, Apr 9";

test("a swap: both seats change, the mover first, and Undo swaps them back with the same move", () => {
  const r = lineupMoveResult({ judge: "BN", duran: "OF", tucker: "OF" }, { judge: "OF", duran: "BN", tucker: "OF" }, "judge");
  assert.deepEqual(r.changes, [{ playerId: "judge", from: "BN", to: "OF" }, { playerId: "duran", from: "OF", to: "BN" }]);
  assert.deepEqual(r.undo, [{ playerId: "judge", slot: "BN", displace: "duran" }]);
});

test("a move to an open spot: one seat changes, and Undo moves him back alone", () => {
  const r = lineupMoveResult({ judge: "BN", tucker: "OF" }, { judge: "UTIL", tucker: "OF" }, "judge");
  assert.deepEqual(r.changes, [{ playerId: "judge", from: "BN", to: "UTIL" }]);
  assert.deepEqual(r.undo, [{ playerId: "judge", slot: "BN", displace: null }]);
});

test("Activate from the IL puts him back on the IL", () => {
  assert.deepEqual(lineupMoveResult({ skenes: "IR" }, { skenes: "BN" }, "skenes").undo, [{ playerId: "skenes", slot: "IR", displace: null }]);
});

test("a starter bumped down a chain (live test, Dec 13 2026): two moves, each into a seat already freed", () => {
  // Colt Keith 3B to 2B; Marcus Semien, not a 3B, went from 2B to the bench and 3B stood empty.
  const r = lineupMoveResult({ keith: "3B", semien: "2B", lopez: "BN" }, { keith: "2B", semien: "BN", lopez: "BN" }, "keith");
  assert.deepEqual(r.undo, [{ playerId: "keith", slot: "3B", displace: null }, { playerId: "semien", slot: "2B", displace: null }]);
  const pushed = lineupMoveResult({ judge: "BN", duran: "OF" }, { judge: "OF", duran: "UTIL" }, "judge");
  assert.deepEqual(pushed.undo, [{ playerId: "judge", slot: "BN", displace: null }, { playerId: "duran", slot: "OF", displace: null }]);
});

test("a longer chain goes back from its open end", () => {
  // A to B's seat, B to C's, C to the bench: C must leave the bench last, after B has left C's seat.
  const r = lineupMoveResult({ a: "BN", b: "1B", c: "UTIL" }, { a: "1B", b: "UTIL", c: "BN" }, "a");
  assert.equal(r.undo, null, "a rotation through the bench: every old seat is held by another player still to go back");
  const open = lineupMoveResult({ a: "3B", b: "1B", c: "UTIL" }, { a: "1B", b: "UTIL", c: "BN" }, "a");
  assert.deepEqual(open.undo, [{ playerId: "a", slot: "3B", displace: null }, { playerId: "b", slot: "1B", displace: null }, { playerId: "c", slot: "UTIL", displace: null }]);
});

test("no Undo where no order puts every seat back, or the player asked for did not move", () => {
  const shuffle = lineupMoveResult({ judge: "BN", duran: "OF", tucker: "UTIL" }, { judge: "OF", duran: "UTIL", tucker: "BN" }, "judge");
  assert.equal(shuffle.changes.length, 3);
  assert.equal(shuffle.undo, null);
  const none = lineupMoveResult({ judge: "BN" }, { judge: "BN" }, "judge");
  assert.deepEqual(none, { changes: [], undo: null });
});

test("a player the lineup did not list before (a row added since) is not a change", () => {
  assert.deepEqual(lineupMoveResult({ judge: "BN" }, { judge: "OF", newGuy: "BN" }, "judge").changes, [{ playerId: "judge", from: "BN", to: "OF" }]);
});

test("the Saved line reads as drawn", () => {
  const { changes } = lineupMoveResult({ judge: "BN", duran: "OF" }, { judge: "OF", duran: "BN" }, "judge");
  assert.deepEqual(lineupSavedLine({ team: "Bronx Bombers", changes, name, slot, day: DAY }), {
    lead: "Saved for Bronx Bombers.", rest: "Aaron Judge moved from BN to OF and Jarren Duran to BN for Thu, Apr 9.",
  });
  assert.equal(lineupSavedLine({ team: "Bronx Bombers", changes: changes.slice(0, 1), name, slot, day: DAY }).rest, "Aaron Judge moved from BN to OF for Thu, Apr 9.");
  assert.equal(lineupSavedLine({ team: "X", changes: [], name, slot, day: DAY }).rest, "No spots changed for Thu, Apr 9.");
});

test("an undo says Undone and moved back", () => {
  const { changes } = lineupMoveResult({ judge: "OF", duran: "BN" }, { judge: "BN", duran: "OF" }, "judge");
  assert.deepEqual(lineupSavedLine({ team: "Bronx Bombers", changes, name, slot, day: DAY, undone: true }), {
    lead: "Undone for Bronx Bombers.", rest: "Aaron Judge moved back from OF to BN and Jarren Duran to OF for Thu, Apr 9.",
  });
});

test("the moved rows' notes, as drawn", () => {
  assert.equal(lineupSavedRowNote({ playerId: "judge", from: "BN", to: "OF" }, { mover: true, slot }), "Saved. Moved up from BN.");
  assert.equal(lineupSavedRowNote({ playerId: "duran", from: "OF", to: "BN" }, { mover: false, slot, noGameToday: true }), "Moved to BN. No game today.");
  assert.equal(lineupSavedRowNote({ playerId: "skenes", from: "IR", to: "SP" }, { mover: true, slot }), "Saved. Moved up from IL.");
  assert.equal(lineupSavedRowNote({ playerId: "tucker", from: "OF", to: "UTIL" }, { mover: true, slot }), "Saved. Moved to UTIL.");
  assert.equal(lineupSavedRowNote({ playerId: "judge", from: "OF", to: "BN" }, { mover: true, slot, undone: true }), "Undone. Moved back to BN.");
});
