import { test } from "node:test";
import assert from "node:assert/strict";
import { leagueScoringWindow, isInScoringWindow, clampToScoringWindow, lastScoredDay } from "./seasonWindow";

test("League 2600016: a 2027 dynasty league does not score on Sep 29 2026", () => {
  const league = { seasonYear: 2027, settings: { calendar: { openingDay: "2027-03-25", seasonEnd: "2027-09-20" } } };
  assert.deepEqual(leagueScoringWindow(league), { from: "2027-03-25", to: "2027-09-20" });
  assert.equal(isInScoringWindow(league, "2026-09-29"), false);
  assert.equal(isInScoringWindow(league, "2027-04-01"), true);
  assert.equal(clampToScoringWindow(league, "2026-09-23", "2026-09-29"), null);
  assert.equal(lastScoredDay(league, "2026-09-29"), null);
});

test("after a rollover last season's days still score", () => {
  const league = { seasonYear: 2027, settings: { history: { lastRollover: { season: 2026 } } } };
  assert.equal(isInScoringWindow(league, "2026-08-01"), true);
  assert.equal(lastScoredDay(league, "2026-11-20"), "2026-09-28");
});

test("League 2600007: a championship week past Season Ends still scores", () => {
  const league = { seasonYear: 2026, settings: { calendar: { openingDay: "2026-03-26", seasonEnd: "2026-09-27" } } };
  assert.equal(isInScoringWindow(league, "2026-10-02"), false);
  assert.equal(isInScoringWindow(league, "2026-10-02", { finalDay: "2026-10-04" }), true);
  assert.equal(isInScoringWindow(league, "2026-10-05", { finalDay: "2026-10-04" }), false);
  assert.deepEqual(clampToScoringWindow(league, "2026-09-26", "2026-10-02", { finalDay: "2026-10-04" }), { from: "2026-09-26", to: "2026-10-02" });
  // A final day before Season Ends never shortens the window.
  assert.equal(isInScoringWindow(league, "2026-09-27", { finalDay: "2026-09-20" }), true);
});
