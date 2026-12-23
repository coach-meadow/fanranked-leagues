import { test } from "node:test";
import assert from "node:assert/strict";
import { WEEKS_PER_ROUND_CHOICES, ROUND_WEEKS_CHOICES, MAX_WEEKS_PER_ROUND, MAX_ROUND_WEEKS, weeksPerRoundOf, roundWeeksOf } from "./scoringPeriods";
import { sectionProblem } from "./settingsValidation";

test("the playoff week choices are the limits the validator enforces", () => {
  assert.deepEqual(WEEKS_PER_ROUND_CHOICES, [1, 2, 3]);
  assert.deepEqual(ROUND_WEEKS_CHOICES, [1, 2, 3, 4]);
  assert.equal(WEEKS_PER_ROUND_CHOICES.at(-1), MAX_WEEKS_PER_ROUND);
  assert.equal(ROUND_WEEKS_CHOICES.at(-1), MAX_ROUND_WEEKS);
  assert.equal(sectionProblem("playoffs", { teams: 6, weeksPerRound: 3 }), null);
  assert.equal(sectionProblem("playoffs", { teams: 6, weeksPerRound: 4 }), "Weeks per Playoff Round must be a whole number from 1 to 3.");
  assert.equal(sectionProblem("playoffs", { teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 4] }), null);
  assert.equal(sectionProblem("playoffs", { teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 5] }), "each playoff round is 1-4 weeks");
});

test("weeks per round reads 1 to 3, 1 when unset or not a number", () => {
  assert.equal(weeksPerRoundOf({ weeksPerRound: 2 }), 2);
  assert.equal(weeksPerRoundOf({ weeksPerRound: 9 }), 3);
  assert.equal(weeksPerRoundOf({ weeksPerRound: 0 }), 1);
  assert.equal(weeksPerRoundOf({ weeksPerRound: "x" }), 1);
  assert.equal(weeksPerRoundOf(null), 1);
  assert.equal(roundWeeksOf({ weeksPerRound: 2 }, 3), 2);
});
