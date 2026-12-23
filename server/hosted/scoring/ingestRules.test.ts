import test from "node:test";
import assert from "node:assert/strict";
import { wantsBoxScore, qualityStart } from "./ingestRules";

test("shortened and suspended games get their box scores fetched", () => {
  assert.equal(wantsBoxScore({ detailedState: "Final" }), true);
  assert.equal(wantsBoxScore({ detailedState: "Final: Tied" }), true);
  assert.equal(wantsBoxScore({ detailedState: "Game Over" }), true);
  assert.equal(wantsBoxScore({ detailedState: "In Progress" }), true);
  assert.equal(wantsBoxScore({ detailedState: "Completed Early: Rain" }), true);
  assert.equal(wantsBoxScore({ detailedState: "Suspended: Rain" }), true);
  assert.equal(wantsBoxScore({ detailedState: "Delayed Start: Rain", abstractGameState: "Live" }), true);
  assert.equal(wantsBoxScore({ detailedState: "Scheduled", abstractGameState: "Preview" }), false);
  assert.equal(wantsBoxScore({ detailedState: "Postponed" }), false);
  assert.equal(wantsBoxScore(null), false);
});

test("a quality start needs a start", () => {
  assert.equal(qualityStart({ gamesStarted: 1, earnedRuns: 3 }, 18), 1);
  assert.equal(qualityStart({ gamesStarted: 1, earnedRuns: 4 }, 18), 0);
  assert.equal(qualityStart({ gamesStarted: 1, earnedRuns: 0 }, 17), 0);
  assert.equal(qualityStart({ gamesStarted: 0, earnedRuns: 0 }, 21), 0);
  assert.equal(qualityStart({ qualityStarts: 1, gamesStarted: 0 }, 0), 1);
  assert.equal(qualityStart(null, 27), 0);
});
