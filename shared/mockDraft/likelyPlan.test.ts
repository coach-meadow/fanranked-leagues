/**
 * The Live Draft room's plan, Gone Before Your Pick and value tiers (pickPlan.ts likelyPlan / goneBefore / valueTiers). The old plan named a top player at "1% there" for pick 24; the plan must pick people likely to come
 * back to you.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { goneBefore, likelyPlan, valueTiers, type LikelyOption } from "./pickPlan";

const opt = (playerId: string, value: number, position: string, odds: number[]): LikelyOption => ({ playerId, value, position, odds });

// TRAX10 from pick 1.01: the stars are gone by 24; Turang and McGonigle are likely there.
const board = [
  opt("pca", 381, "OF", [0.01, 0.01]),
  opt("elly", 361, "SS", [0.01, 0.01]),
  opt("caminero", 328, "3B", [0.01, 0.01]),
  opt("turang", 309, "2B", [0.88, 0.88]),
  opt("mcgonigle", 260, "SS", [0.99, 0.99]),
  opt("vargas", 240, "3B", [0.71, 0.71]),
  opt("neto", 252, "SS", [0.99, 0.99]),
];

test("likelyPlan: on the clock takes the best now, then the best likely player at each next pick", () => {
  const plan = likelyPlan(board, [24, 25], true);
  assert.deepEqual(plan.now, { playerId: "pca", value: 381 });
  assert.deepEqual(plan.slots.map((s) => [s.overall, s.playerId]), [[24, "turang"], [25, "mcgonigle"]]);
  assert.equal(plan.slots[0].odds, 0.88);
  assert.deepEqual(plan.backups.map((b) => b.playerId), ["neto", "vargas"], "likely ones only, best first");
});

test("likelyPlan: off the clock there is no now; nobody likely means the likeliest; no picks means no slots", () => {
  const off = likelyPlan(board, [24], false);
  assert.equal(off.now, null);
  assert.equal(off.slots[0].playerId, "turang");
  const thin = likelyPlan([opt("a", 10, "C", [0.2]), opt("b", 5, "C", [0.4])], [30], false);
  assert.equal(thin.slots[0].playerId, "b", "the likeliest when nobody clears the bar");
  assert.deepEqual(likelyPlan(board, [], true).slots, []);
  assert.deepEqual(likelyPlan([], [24], true), { now: null, slots: [], backups: [] });
});

test("likelyPlan: a stricter bar plans safer", () => {
  assert.equal(likelyPlan(board, [24], false, { bar: 0.9 }).slots[0].playerId, "mcgonigle");
});

test("goneBefore: players worth more than the plan pick who won't last, with the cost of waiting at their position", () => {
  const plan = likelyPlan(board, [24, 25], true);
  const gone = goneBefore(board, plan);
  assert.deepEqual(gone.map((g) => g.playerId), ["elly", "caminero"], "the now pick is left out");
  assert.equal(gone[0].waitCost, 361 - 260, "best likely SS is McGonigle");
  assert.equal(gone[0].alternative, "mcgonigle");
  assert.equal(gone[1].waitCost, 328 - 240);
  assert.deepEqual(goneBefore(board, { now: null, slots: [] }), [], "nothing to compare with");
  const noAlt = goneBefore([opt("c1", 50, "C", [0.1]), opt("x", 10, "OF", [0.9])], likelyPlan([opt("c1", 50, "C", [0.1]), opt("x", 10, "OF", [0.9])], [24], false));
  assert.equal(noAlt[0].waitCost, 50, "nobody at his position likely there: his whole value");
});

test("valueTiers: per position, a new tier at a big drop or after the size cap", () => {
  const tiers = valueTiers([
    { playerId: "s1", position: "SS", value: 360 },
    { playerId: "s2", position: "SS", value: 355 },
    { playerId: "s3", position: "SS", value: 300 },
    { playerId: "o1", position: "OF", value: 380 },
  ]);
  assert.deepEqual(tiers.get("s1"), { tier: 1, positionRank: 1 });
  assert.deepEqual(tiers.get("s2"), { tier: 1, positionRank: 2 });
  assert.deepEqual(tiers.get("s3"), { tier: 2, positionRank: 3 }, "a 55-point drop is past 6%");
  assert.deepEqual(tiers.get("o1"), { tier: 1, positionRank: 1 });
  const flat = valueTiers(Array.from({ length: 10 }, (_, i) => ({ playerId: `p${i}`, position: "OF", value: 100 - i * 0.1 })));
  assert.equal(flat.get("p8")?.tier, 2, "eight to a tier");
  const roto = valueTiers([{ playerId: "a", position: "SP", value: 6 }, { playerId: "b", position: "SP", value: 5.9 }, { playerId: "c", position: "SP", value: 5 }]);
  assert.deepEqual([roto.get("b")?.tier, roto.get("c")?.tier], [1, 2], "the same rule on roto points gained");
});
