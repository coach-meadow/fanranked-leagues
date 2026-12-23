/**
 * The words under a matchup's score and in its Day view, moved from the website's ScoringExtras.tsx and
 * MatchupDetail.tsx so the app prints the same: each keeps the website's exact text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gamesMinimumLine, ipMinimumLine, medianSideLine, zeroZeroLine, OPTIMAL_NOTE } from "./scoringExtras";
import { dayGamesLine } from "./teamDayTotals";
import { finalStatusLabel } from "./commishOverrides";

test("a side's game against the median reads as the website's strip", () => {
  assert.equal(medianSideLine({ kind: "points", points: 84.46, median: 71, outcome: "w" }), "Win, 84.5 to 71.0");
  assert.equal(medianSideLine({ kind: "categories", wins: 6, losses: 3, ties: 1, outcome: "w" }), "Win, categories 6-3-1");
  assert.equal(medianSideLine({ kind: "categories", wins: 2, losses: 7, ties: 0, outcome: "l" }), "Loss, categories 2-7");
  assert.equal(medianSideLine(null), null);
});

test("0-0 results not counted", () => {
  assert.equal(zeroZeroLine({ notCounted: true }), "A 0-0 matchup does not count in the standings.");
  assert.equal(zeroZeroLine({ zeroZero: 1 }), "1 0-0 category did not count.");
  assert.equal(zeroZeroLine({ zeroZero: 2 }), "2 0-0 categories did not count.");
  assert.equal(zeroZeroLine({}), null);
});

test("the minimums name the side or sides under them, in side order", () => {
  assert.equal(ipMinimumLine({ a: true, b: false }, "Aces", "Bats"), "Aces fell under the weekly innings or starts minimum and lost the pitching rate categories.");
  assert.equal(ipMinimumLine({ a: true, b: true }, "Aces", "Bats"), "Aces and Bats fell under the weekly innings or starts minimum and lost the pitching rate categories.");
  assert.equal(ipMinimumLine(undefined, "Aces", "Bats"), null);
  assert.equal(ipMinimumLine({ a: false, b: false }, "Aces", "Bats"), null);
  assert.equal(gamesMinimumLine({ a: false, b: true, need: 20 }, "Aces", "Bats"), "Bats fell under the 20-game minimum and lost the hitting rate categories.");
  assert.equal(gamesMinimumLine(null, "Aces", "Bats"), null);
  assert.ok(OPTIMAL_NOTE.startsWith("Optimal is the best legal lineup"));
});

test("a day's games and a final's status word", () => {
  assert.equal(dayGamesLine(null), "-");
  assert.equal(dayGamesLine({ left: 4, live: 1, final: 2 }), "4 left, 1 live");
  assert.equal(dayGamesLine({ left: 3, live: 0, final: 0 }), "3 left");
  assert.equal(dayGamesLine({ left: 0, live: 0, final: 5 }), "Done");
  assert.equal(dayGamesLine({ left: 0, live: 0, final: 0 }), "None");
  assert.equal(finalStatusLabel({ adjusted: { a: 2, b: 0, reason: "Stat fix" } as any }), "Final, Adjusted");
  assert.equal(finalStatusLabel({}), "Final");
  assert.equal(finalStatusLabel(null), "Final");
});
