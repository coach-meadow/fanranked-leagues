import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScheduleScores, rememberScores, scoreFor, refreshScores, inningLabel, inningOf } from "./daySchedule";

test("inning label: half and ordinal from the linescore, null without one", () => {
  assert.equal(inningLabel({ currentInningOrdinal: "7th", inningState: "Bottom" }), "Bot 7th");
  assert.equal(inningLabel({ currentInningOrdinal: "5th", inningState: "Top" }), "Top 5th");
  assert.equal(inningLabel({ currentInningOrdinal: "3rd", inningState: "Middle" }), "Mid 3rd");
  assert.equal(inningLabel({ currentInningOrdinal: "9th", inningState: "End" }), "End 9th");
  assert.equal(inningLabel(undefined), null);
  assert.equal(inningLabel({ currentInningOrdinal: "1st" }), null);
});

test("inning as data: the number and where in it the game stands, nulls without both", () => {
  assert.deepEqual(inningOf({ currentInning: 5, inningState: "Top" }), { half: "top", inningNo: 5 });
  assert.deepEqual(inningOf({ currentInning: 9, inningState: "Bottom" }), { half: "bottom", inningNo: 9 });
  assert.deepEqual(inningOf({ currentInning: 3, inningState: "Middle" }), { half: "middle", inningNo: 3 });
  assert.deepEqual(inningOf({ currentInning: 7, inningState: "End" }), { half: "end", inningNo: 7 });
  assert.deepEqual(inningOf({ currentInningOrdinal: "2nd", inningState: "Top" }), { half: null, inningNo: null });
  assert.deepEqual(inningOf(undefined), { half: null, inningNo: null });
});

test("schedule scores: a started game carries both scores and its inning, a scheduled game none", () => {
  const blob = { dates: [{ date: "2026-09-08", games: [
    { gamePk: 1, status: { detailedState: "In Progress" }, linescore: { currentInning: 7, currentInningOrdinal: "7th", inningState: "Bottom", outs: 2, balls: 3, strikes: 1, offense: { batter: { id: 9 }, first: { id: 1 }, third: { id: 3 } } }, teams: { home: { score: 5, team: { id: 147 } }, away: { score: 1, team: { id: 115 } } } },
    { gamePk: 2, status: { detailedState: "Scheduled" }, teams: { home: { team: { id: 137 } }, away: { team: { id: 138 } } } },
    { gamePk: 3, status: { detailedState: "In Progress" }, teams: { home: { score: 0, team: { id: 111 } }, away: { score: 2, team: { id: 108 } } } },
  ] }] };
  const scores = parseScheduleScores(blob);
  const one = { home: 5, away: 1, inning: "Bot 7th", half: "bottom", inningNo: 7, outs: 2, balls: 3, strikes: 1, runners: { first: true, second: false, third: true } };
  assert.deepEqual(scores.get(1), one);
  assert.equal(scores.has(2), false);
  assert.deepEqual(scores.get(3), { home: 0, away: 2, inning: null, half: null, inningNo: null, outs: null, balls: null, strikes: null, runners: null });
  rememberScores(scores);
  assert.deepEqual(scoreFor(1), one);
  assert.equal(scoreFor(2), null);
});

test("refreshScores: one fetch per window, a failed fetch keeps the last scores", async () => {
  let calls = 0;
  const ok = async () => { calls++; return { dates: [{ games: [{ gamePk: 9, linescore: { currentInningOrdinal: "2nd", inningState: "Top" }, teams: { home: { score: 2 }, away: { score: 3 } } }] }] }; };
  await refreshScores("2026-09-08", 0, ok);
  assert.deepEqual(scoreFor(9), { home: 2, away: 3, inning: "Top 2nd", half: null, inningNo: null, outs: null, balls: null, strikes: null, runners: null });
  await refreshScores("2026-09-08", 60_000, ok);
  assert.equal(calls, 1);
  await refreshScores("2026-09-08", 0, async () => { throw new Error("feed down"); });
  assert.deepEqual(scoreFor(9), { home: 2, away: 3, inning: "Top 2nd", half: null, inningNo: null, outs: null, balls: null, strikes: null, runners: null });
});

test("refreshScores: each date keeps its own clock, so yesterday's finals do not hold today's scores back", async () => {
  let calls = 0;
  const ok = async () => { calls++; return { dates: [{ games: [{ gamePk: 11, teams: { home: { score: 1 }, away: { score: 0 } } }] }] }; };
  await refreshScores("2026-09-06", 60_000, ok);
  await refreshScores("2026-09-07", 60_000, ok);
  assert.equal(calls, 2);
  await refreshScores("2026-09-07", 60_000, ok);
  assert.equal(calls, 2);
});
