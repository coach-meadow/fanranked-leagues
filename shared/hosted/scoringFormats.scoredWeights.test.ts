/**
 * The stats a points league scores: every weight but the ones set to 0. Review's Scoring row, the
 * points editor's status and the rules summary's Scoring tile all count through scoredWeightKeys.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_POINTS_WEIGHTS, scoredWeightKeys } from "./scoringFormats";

test("scoredWeightKeys keeps every stat worth points, positive or negative, and drops the ones at 0", () => {
  assert.deepEqual(scoredWeightKeys({ HR: 4, SB: 0 }), ["HR"]);
  assert.deepEqual(scoredWeightKeys({ HR: 4, K_B: -0.5, SB: 0 }), ["HR", "K_B"]);
  assert.deepEqual(scoredWeightKeys(DEFAULT_POINTS_WEIGHTS), Object.keys(DEFAULT_POINTS_WEIGHTS));
});

test("scoredWeightKeys reads a missing or empty list as nothing scored", () => {
  assert.deepEqual(scoredWeightKeys(undefined), []);
  assert.deepEqual(scoredWeightKeys(null), []);
  assert.deepEqual(scoredWeightKeys({}), []);
});
