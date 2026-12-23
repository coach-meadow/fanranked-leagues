import { test } from "node:test";
import assert from "node:assert/strict";
import { etMidnightMs } from "./etTime";
import { dayBoundaryRunAt } from "./waivers";
import { acceptBarNote, acceptNextSteps, acceptNote, TRADE_GOES_THROUGH_AT } from "./transactions";

const commissioner = { trades: { review: "commissioner", reviewHours: 48 } };
const vote = { trades: { review: "vote", votesToVeto: 4, windowHours: 48 } };

test("What Happens Next follows the league's review, then the drops", () => {
  const next = acceptNextSteps(commissioner, [], ["Geraldo Perdomo"]);
  assert.deepEqual(next.steps, ["The commissioner has up to 2 days to review it.", "Once approved, it goes through at 12:05 AM ET.", "Geraldo Perdomo is dropped when it goes through, not before."]);
  assert.equal(next.line, "The commissioner has up to 2 days. Once approved it goes through at 12:05 AM ET, and Geraldo Perdomo is dropped then. Accepting can't be undone.");
  assert.deepEqual(acceptNextSteps({}, [], []).steps, ["It goes through at 12:05 AM ET."]);
  assert.match(acceptNextSteps({ trades: { review: "window", windowHours: 36 } }, [], []).steps[0], /^The commissioner has 36 hours to stop it\.$/);
});

test("the teams still to accept come first", () => {
  assert.equal(acceptNextSteps(vote, ["Rusty Nine"], []).steps[0], "Rusty Nine still has to accept.");
  assert.match(acceptNote(vote, ["A", "B"]), /^A and B still have to accept too\. /);
});

test("the vote uses the server's veto count when the league has fewer voters than the setting", () => {
  assert.match(acceptNextSteps(vote, [], [], 2).steps[0], /\. 2 vetoes stop it\.$/);
  assert.match(acceptNextSteps(vote, [], [], 1).steps[0], /\. 1 veto stops it\.$/);
  assert.match(acceptNextSteps(vote, [], [], null).steps[0], /\. 4 vetoes stop it\.$/);
});

test("the phone bar's note says what accepting starts", () => {
  assert.equal(acceptBarNote(commissioner), "Accepting sends it to the commissioner. It can't be undone.");
  assert.equal(acceptBarNote(vote), "Accepting sends it to a league vote. It can't be undone.");
  assert.equal(acceptBarNote({}), "Accepting means it goes through at 12:05 AM ET. It can't be undone.");
});

test("12:05 AM ET is the day boundary's run", () => {
  const day = "2026-12-15";
  const minutes = (dayBoundaryRunAt(day) - etMidnightMs(day)) / 60_000;
  assert.equal(TRADE_GOES_THROUGH_AT, `12:${String(minutes).padStart(2, "0")} AM ET`);
});
