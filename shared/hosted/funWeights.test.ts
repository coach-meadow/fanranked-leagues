/**
 * P8: the fun-league default weights have one home, and an inning is worth 1 point
 * (a third of a point per out), as the spec now says.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { OAD_PITCHER_WEIGHTS } from "./funWeights";
import { pointsScore } from "./scoringFormats";

test("a full inning scores 1 point under the default pitcher map", () => {
  assert.equal(pointsScore({ OUTS: 3 }, OAD_PITCHER_WEIGHTS), 1);
  assert.equal(pointsScore({ OUTS: 18 }, OAD_PITCHER_WEIGHTS), 6);
});
