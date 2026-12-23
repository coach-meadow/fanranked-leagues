import { test } from "node:test";
import assert from "node:assert/strict";
import { baseballLineup, lineupWithMinors, moveSeat, seatTakes } from "./roster";

// The draft room's My Team, moved by hand. Cousin Eddie's RV Park: LF, CF, RF and 2 OF.
const slots = { LF: 1, CF: 1, RF: 1, OF: 2, UTIL: 1, BN: 2 };
const roster = [["OF", "LF"], ["OF", "CF"], ["OF", "LF", "RF"]];
const at = (seats: { slot: string; player: number }[]) => seats.filter((s) => s.player !== -1).map((s) => [s.slot, s.player]);

test("no pins: the room's own lineup", () => {
  assert.deepEqual(baseballLineup(roster, slots, []), baseballLineup(roster, slots));
  assert.deepEqual(at(baseballLineup(roster, slots)), [["LF", 0], ["CF", 1], ["RF", 2]]);
});

test("a moved player keeps his seat and everyone else is seated around him", () => {
  const pins = moveSeat(baseballLineup(roster, slots), roster, [], 2, "LF", 0);
  assert.deepEqual(pins, [null, "CF", "LF"], "the rest keep their seats; the player he swapped with takes his old seat only if he can: player 0 has no RF");
  // Player 0 cannot play RF, so his pin does not hold and the room seats him in OF.
  assert.deepEqual(at(baseballLineup(roster, slots, pins)), [["LF", 2], ["CF", 1], ["OF", 0]]);
});

test("moving to the bench and to an open seat", () => {
  const benched = moveSeat(baseballLineup(roster, slots), roster, [], 1, "BN", -1);
  assert.deepEqual(at(baseballLineup(roster, slots, benched)), [["LF", 0], ["RF", 2], ["BN", 1]]);
  const toUtil = moveSeat(baseballLineup(roster, slots, benched), roster, benched, 1, "UTIL", -1);
  assert.deepEqual(at(baseballLineup(roster, slots, toUtil)), [["LF", 0], ["RF", 2], ["UTIL", 1]]);
});

test("moving one player out never shuffles the others", () => {
  const lineup = baseballLineup(roster, slots);
  const pins = moveSeat(lineup, roster, [], 0, "OF", -1);
  assert.deepEqual(at(baseballLineup(roster, slots, pins)), [["CF", 1], ["RF", 2], ["OF", 0]], "LF stays open; Soto stays in RF");
});

test("a new pick fills the seats left; a pin that no longer fits gives way", () => {
  const pins = ["OF", null, null];
  const withPick = [...roster, ["OF", "CF"]];
  assert.deepEqual(at(baseballLineup(withPick, slots, pins)), [["LF", 2], ["CF", 3], ["OF", 0], ["OF", 1]]);
  assert.deepEqual(at(baseballLineup(roster, slots, ["C", null, null])), [["LF", 0], ["CF", 1], ["RF", 2]], "a seat he cannot take is ignored");
});

test("seatTakes: composite seats, the bench, Minors spots", () => {
  assert.equal(seatTakes("UTIL", ["OF"]), true);
  assert.equal(seatTakes("RF", ["OF", "LF"]), false);
  assert.equal(seatTakes("MI", ["SS"]), true);
  assert.equal(seatTakes("BN", ["SP"]), true);
  assert.equal(seatTakes("MiLB", ["SS"]), false);
  assert.equal(seatTakes("MiLB", ["SS"], true), true);
});

test("Minors spots: a prospect moved up stays up, one moved down goes down", () => {
  const s = { SS: 1, BN: 1 };
  const elig = [["SS"], ["SS"]];
  const minors = { seats: 1, eligible: [false, true] };
  assert.deepEqual(at(lineupWithMinors(elig, s, minors)), [["SS", 0], ["MiLB", 1]]);
  assert.deepEqual(at(lineupWithMinors(elig, s, minors, [null, "SS"])), [["SS", 1], ["BN", 0]]);
  const both = { seats: 1, eligible: [true, true] };
  assert.deepEqual(at(lineupWithMinors(elig, s, both, [null, "MiLB"])), [["SS", 0], ["MiLB", 1]]);
});
