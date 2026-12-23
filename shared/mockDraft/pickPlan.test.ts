import { test } from "node:test";
import assert from "node:assert/strict";
import { betweenPicks, boardPickPlan, boardPlanCandidates, pickPlan, whoTakes } from "./pickPlan";

test("pickPlan: waits on the bigger gain when he should last, and names a backup", () => {
  const plan = pickPlan([
    { playerId: "a", gain: 5, odds: [1, 0.9] }, // lasts
    { playerId: "b", gain: 4, odds: [1, 0.1] }, // gone by the second pick
    { playerId: "c", gain: 3, odds: [1, 0.5] },
  ], [36, 45]);
  assert.ok(plan);
  assert.deepEqual(plan.first, { overall: 36, playerId: "b", odds: 1 });
  assert.deepEqual(plan.second, { overall: 45, playerId: "a", odds: 0.9 });
  assert.equal(plan.backup?.playerId, "c");
  assert.equal(plan.waits, true);
});

test("pickPlan: takes the top gain first when nobody lasts, one pick left, and empty input", () => {
  const two = pickPlan([
    { playerId: "a", gain: 5, odds: [0.8, 0.1] },
    { playerId: "b", gain: 4, odds: [0.9, 0.2] },
  ], [10, 15]);
  assert.equal(two?.first.playerId, "a");
  assert.equal(two?.second?.playerId, "b");
  assert.equal(two?.waits, false);
  assert.equal(two?.backup, null);
  const one = pickPlan([
    { playerId: "a", gain: 5, odds: [0.5] },
    { playerId: "b", gain: 4, odds: [0.9] },
  ], [10]);
  assert.equal(one?.first.playerId, "b");
  assert.equal(one?.second, null);
  assert.equal(one?.backup?.playerId, "a");
  assert.equal(pickPlan([], [10]), null);
  assert.equal(pickPlan([{ playerId: "a", gain: 1, odds: [1] }], []), null);
});

test("betweenPicks: regroups take shares by pick, drops the small ones, keeps pick order", () => {
  const rows = betweenPicks([
    { playerId: "a", shares: [{ overall: 12, teamIndex: 3, probability: 0.3 }, { overall: 11, teamIndex: 2, probability: 0.02 }] },
    { playerId: "b", shares: [{ overall: 12, teamIndex: 3, probability: 0.4 }, { overall: 11, teamIndex: 2, probability: 0.2 }] },
    { playerId: "c", shares: [{ overall: 12, teamIndex: 3, probability: 0.1 }] },
  ]);
  assert.deepEqual(rows, [
    { overall: 11, teamIndex: 2, takes: [{ playerId: "b", probability: 0.2 }] },
    { overall: 12, teamIndex: 3, takes: [{ playerId: "b", probability: 0.4 }, { playerId: "a", probability: 0.3 }] },
  ]);
  assert.deepEqual(betweenPicks([{ playerId: "a", shares: [{ overall: 3, teamIndex: 1, probability: 0.01 }] }]), []);
});

test("whoTakes: sums a team's two turn picks and sorts by chance", () => {
  const out = whoTakes([
    { overall: 11, teamIndex: 2, probability: 0.2 },
    { overall: 12, teamIndex: 3, probability: 0.25 },
    { overall: 13, teamIndex: 3, probability: 0.1 },
    { overall: 14, teamIndex: 1, probability: 0 },
  ], 0.45);
  assert.deepEqual(out, { teams: [{ teamIndex: 3, probability: 0.35 }, { teamIndex: 2, probability: 0.2 }], survival: 0.45 });
});

test("boardPlanCandidates: the queue plus the board around each of your picks, in board order", () => {
  const board = Array.from({ length: 40 }, (_, i) => `b${i}`);
  // Picks 19 and 49 away: board places 17 to 24 and 47 on (the board ends at 40), plus a queued player.
  assert.deepEqual(boardPlanCandidates(board, ["b30", "gone"], [19, 49]), ["b17", "b18", "b19", "b20", "b21", "b22", "b23", "b24", "b30"]);
  assert.deepEqual(boardPlanCandidates(board, [], [0]), ["b0", "b1", "b2", "b3", "b4", "b5"], "on the clock: the top of the board");
});

test("boardPickPlan: the best player likely to be there at each pick, never twice, with a backup", () => {
  const options = [
    { playerId: "top", odds: [0.1, 0] },
    { playerId: "near", odds: [0.6, 0.05] },
    { playerId: "safe", odds: [0.9, 0.3] },
    { playerId: "deep", odds: [1, 0.8] },
  ];
  const plan = boardPickPlan(options, [20, 50])!;
  assert.deepEqual([plan.first.playerId, plan.first.odds, plan.first.overall], ["near", 0.6, 20], "not the top (10%), not a sure thing further down");
  assert.deepEqual([plan.second?.playerId, plan.second?.overall], ["deep", 50]);
  assert.equal(plan.backup?.playerId, "safe");
  assert.equal(plan.waits, false);
  // On the clock every option is there: the best on the board.
  assert.equal(boardPickPlan(options.map((o) => ({ ...o, odds: [1, o.odds[1]] })), [20, 50])!.first.playerId, "top");
  // Nobody likely: the likeliest.
  assert.equal(boardPickPlan([{ playerId: "a", odds: [0.2] }, { playerId: "b", odds: [0.4] }], [20])!.first.playerId, "b");
  assert.equal(boardPickPlan([], [20]), null);
});
