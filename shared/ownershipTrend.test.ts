import { test } from "node:test";
import assert from "node:assert/strict";
import { captureAsOf, captureBack, meanShare, platformMove, shareMove } from "./ownershipTrend";

const series = (pairs: [string, number][]) => new Map(pairs);

test("captureBack: the capture nearest the target within the tolerance, never the day itself or after", () => {
  const s = series([["2026-09-05", 90], ["2026-09-06", 91], ["2026-09-07", 92], ["2026-09-13", 95], ["2026-09-14", 99]]);
  assert.equal(captureBack(s, "2026-09-13", 7, 1), 91, "Sep 6 is exactly 7 back");
  assert.equal(captureBack(series([["2026-09-05", 90], ["2026-09-07", 92]]), "2026-09-13", 7, 1), 90, "a tie goes to the earlier day");
  assert.equal(captureBack(series([["2026-09-04", 89]]), "2026-09-13", 7, 1), null, "nine days back is outside 6 to 8");
  assert.equal(captureBack(s, "2026-09-13", 0, 1), null, "never the day itself");
  assert.equal(captureBack(series([["2026-09-12", 94]]), "2026-09-13", 1, 1), 94);
});

test("captureAsOf: the latest capture on or before the date, within the freshness", () => {
  const s = series([["2026-09-10", 93], ["2026-09-12", 94], ["2026-09-15", 97]]);
  assert.deepEqual(captureAsOf(s, "2026-09-13", 3), { day: "2026-09-12", pct: 94 });
  assert.deepEqual(captureAsOf(s, "2026-09-15", 3), { day: "2026-09-15", pct: 97 });
  assert.equal(captureAsOf(series([["2026-09-01", 50]]), "2026-09-13", 3), null, "a platform that stopped is none");
});

test("moves: each platform's change to the tenth, averaged over the platforms with both ends", () => {
  assert.equal(platformMove(series([["2026-09-06", 85.49]]), "2026-09-13", 85.87, 7, 1), 0.4);
  assert.equal(platformMove(series([]), "2026-09-13", 85.87, 7, 1), null);
  const now = [
    { byDay: series([["2026-09-06", 95], ["2026-09-13", 96]]), day: "2026-09-13", pct: 96 },
    { byDay: series([["2026-09-06", 85.49], ["2026-09-13", 85.87]]), day: "2026-09-13", pct: 85.87 },
    { byDay: series([["2026-09-13", 99]]), day: "2026-09-13", pct: 99 },
  ];
  assert.equal(shareMove(now, 7, 1), 0.7, "(1 + 0.4) / 2: Fantrax has no capture a week back");
  assert.equal(shareMove(now.slice(2), 7, 1), null);
  assert.equal(meanShare([96, 85.87, 99]), 93.6);
  assert.equal(meanShare([null, undefined]), null);
});
