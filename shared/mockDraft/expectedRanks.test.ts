/**
 * Expected ranks: a category is scored by how likely a team finishes ahead of each other team once
 * the open seats are drafted, so the size of a lead counts. With nothing left to draft it is the plain comparison.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { aheadChance, doubtBetween, expectedAfter, expectedRank, expectedRoom, spreadOf, type DoubtCategory, type OpenSeats } from "./expectedRanks";
import { rotoPoints } from "./standings";

const seats = (n: number): OpenSeats => ({ hitters: n, pitchers: n });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("aheadChance: with no doubt it is the plain comparison, a tie worth half, a missing total behind any number", () => {
  assert.equal(aheadChance(10, 9, false, 0), 1);
  assert.equal(aheadChance(9, 10, false, 0), 0);
  assert.equal(aheadChance(9, 9, false, 0), 0.5);
  assert.equal(aheadChance(3.2, 3.5, true, 0), 1, "lower is better for ERA");
  assert.equal(aheadChance(null, 1, false, 5), 0);
  assert.equal(aheadChance(1, null, false, 5), 1);
  assert.equal(aheadChance(null, null, false, 5), 0.5);
});

test("aheadChance: with doubt a lead is worth its share of it, so a big lead counts for more than a small one", () => {
  near(aheadChance(100, 100, false, 20), 0.5);
  const small = aheadChance(101, 100, false, 20);
  const big = aheadChance(130, 100, false, 20);
  assert.ok(small > 0.5 && small < 0.53, `a one-run lead is close to a coin flip: ${small}`);
  assert.ok(big > 0.9, `a lead of a spread and a half is close to sure: ${big}`);
  near(aheadChance(100, 130, false, 20), 1 - big);
  near(aheadChance(3.0, 3.3, true, 0.3), aheadChance(3.3, 3.0, false, 0.3));
});

test("doubtBetween: one spread per seat either team still has to draft, none when both are done", () => {
  assert.equal(doubtBetween(8, 0, 0), 0);
  near(doubtBetween(8, 2, 2), 16);
  near(doubtBetween(8, 9, 0), 24);
  assert.equal(doubtBetween(0, 9, 9), 0, "a category nothing moves has no doubt");
});

test("expectedRoom with nothing left to draft is the roto points of standings.ts, ties and all", () => {
  const values = [12, 30, 30, 7, null, 18];
  const cats: DoubtCategory[] = [
    { values, lowerIsBetter: false, side: "hitting", spread: 9 },
    { values: [3.1, 3.4, 2.9, 3.4, null, 4.0], lowerIsBetter: true, side: "pitching", spread: 0.1 },
  ];
  const room = expectedRoom(cats, values.map(() => seats(0)), 0);
  cats.forEach((cat, c) => {
    const pts = rotoPoints([...cat.values], cat.lowerIsBetter);
    room.ahead[c].forEach((ahead, t) => near(1 + ahead, pts[t]));
    assert.equal(room.unsure[c], false);
  });
  room.total.forEach((t, i) => near(t, room.ahead[0][i] + room.ahead[1][i]));
});

test("expectedRoom: level teams share the middle; one team a hair ahead gains a hair, not the whole category", () => {
  const level: DoubtCategory = { values: [100, 100, 100, 100], lowerIsBetter: false, side: "hitting", spread: 10 };
  const room = expectedRoom([level], [seats(5), seats(5), seats(5), seats(5)], 0);
  room.ahead[0].forEach((a) => near(a, 1.5));
  assert.equal(room.unsure[0], true);
  // Team 0 goes one run ahead: a plain rank would call it 1st of 4 (3 teams behind); here it is barely past level.
  const after = expectedAfter(room, [101], seats(4));
  assert.ok(after.mine[0] > 1.5 && after.mine[0] < 1.6, String(after.mine[0]));
  // Forty runs ahead is most of the way to 1st.
  const far = expectedAfter(room, [140], seats(4));
  assert.ok(far.mine[0] > 2.6, String(far.mine[0]));
  // What team 0 gains, the others lose: the room's total stays put.
  near(far.total.reduce((a, b) => a + b, 0), room.total.reduce((a, b) => a + b, 0));
  assert.equal(expectedRank(far.mine[0], 4), 1);
  assert.equal(expectedRank(after.mine[0], 4), 2, "2.5 rounds to the better place... 4 - 1.5x = 2.4x");
});

test("expectedAfter: an unchanged category keeps its numbers, and agrees with working the room again", () => {
  const cats: DoubtCategory[] = [
    { values: [80, 95, 70], lowerIsBetter: false, side: "hitting", spread: 12 },
    { values: [3.5, 3.2, 3.9], lowerIsBetter: true, side: "pitching", spread: 0.08 },
  ];
  const open = [seats(6), seats(5), seats(7)];
  const room = expectedRoom(cats, open, 0);
  const openAfter = { hitters: 5, pitchers: 6 };
  const after = expectedAfter(room, [104, undefined], openAfter);
  near(after.mine[1], room.ahead[1][0]);
  const again = expectedRoom([{ ...cats[0], values: [104, 95, 70] }, cats[1]], [openAfter, open[1], open[2]], 0);
  near(after.mine[0], again.ahead[0][0]);
  // The pitching pairs are worked with the seats before the pick (the category was not touched), so only hitting moves.
  near(after.total[1] - room.total[1], again.ahead[0][1] - room.ahead[0][1]);
});

test("expectedRank and spreadOf", () => {
  assert.equal(expectedRank(11, 12), 1);
  assert.equal(expectedRank(0, 12), 12);
  assert.equal(expectedRank(7.4, 12), 5);
  assert.equal(expectedRank(99, 12), 1, "never past first");
  assert.equal(spreadOf([]), 0);
  assert.equal(spreadOf([5]), 0);
  near(spreadOf([2, 4, 4, 4, 5, 5, 7, 9]), 2);
});
