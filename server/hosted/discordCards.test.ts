import { test } from "node:test";
import assert from "node:assert/strict";
import { whoWonTally } from "./discord";

const sides = [{ id: "a", team: "Scott's Tots" }, { id: "b", team: "The Long Haul" }];

test("the who-won tally counts one vote per team by side id, changes count once, and reads plainly", () => {
  assert.equal(whoWonTally(sides, {}), "No votes yet. Cast yours.");
  assert.equal(whoWonTally(sides, { f1: "a" }), "Scott's Tots: 1\nThe Long Haul: 0\nEven: 0\n1 vote");
  assert.equal(whoWonTally(sides, { f1: "a", f2: "b", f3: "b", f4: "even" }), "Scott's Tots: 1\nThe Long Haul: 2\nEven: 1\n4 votes");
  // Sides without ids fall back to their position.
  assert.equal(whoWonTally([{ team: "X" }, { team: "Y" }], { f1: "1" }), "X: 0\nY: 1\nEven: 0\n1 vote");
});

test("the trade vote card closes and says what happened: passed and held, executed, vetoed by the league or the commissioner", async () => {
  const { tradeVoteCardWords } = await import("./discord");
  const now = Date.parse("2027-05-10T18:00:00Z");
  const open = tradeVoteCardWords({ status: "accepted", closesAt: null });
  assert.equal(open.open, true);
  assert.equal(open.title, "Trade vote open");
  const passed = tradeVoteCardWords({ status: "passed", by: "league", effectiveOn: "2027-05-11", at: now });
  assert.equal(passed.open, false, "no buttons once the vote passed and the trade waits for midnight");
  assert.equal(passed.title, "Trade approved");
  assert.equal(passed.line, "The vote passed. The trade goes through at 12:05 AM ET tonight.");
  const approved = tradeVoteCardWords({ status: "passed", by: "commissioner", effectiveOn: "2027-05-11", at: now });
  assert.equal(approved.line, "The commissioner approved it. The trade goes through at 12:05 AM ET tonight.");
  assert.equal(tradeVoteCardWords({ status: "executed", by: "league" }).line, "The vote passed and the trade went through.");
  assert.equal(tradeVoteCardWords({ status: "executed" }).line, "The trade went through.");
  const vetoed = tradeVoteCardWords({ status: "vetoed", by: "commissioner" });
  assert.equal(vetoed.open, false);
  assert.equal(vetoed.title, "Trade vetoed");
  assert.equal(vetoed.line, "The commissioner vetoed it. The trade is dead.");
  assert.equal(tradeVoteCardWords({ status: "vetoed", by: "league" }).line, "The vote failed. The trade is dead.");
});
