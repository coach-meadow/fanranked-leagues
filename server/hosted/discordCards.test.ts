import { test } from "node:test";
import assert from "node:assert/strict";
import { whoWonTally } from "./discord";

const sides = [{ id: "a", team: "Scott's Tots" }, { id: "b", team: "The Long Haul" }];

test("the who-won tally counts one vote per team by side id, changes count once, and reads plainly", () => {
  assert.equal(whoWonTally(sides, {}), "No votes yet. Cast yours.");
  assert.equal(whoWonTally(sides, { f1: "a" }), "Scott's Tots: 1\nThe Long Haul: 0\nEven: 0\n1 vote");
  assert.equal(whoWonTally(sides, { f1: "a", f2: "b", f3: "b", f4: "even" }), "Scott's Tots: 1\nThe Long Haul: 2\nEven: 1\n4 votes");
  // A manager who changes their mind is still one vote.
  assert.equal(whoWonTally(sides, { f1: "b" }), "Scott's Tots: 0\nThe Long Haul: 1\nEven: 0\n1 vote");
  // Sides without ids fall back to their position.
  assert.equal(whoWonTally([{ team: "X" }, { team: "Y" }], { f1: "1" }), "X: 0\nY: 1\nEven: 0\n1 vote");
});
