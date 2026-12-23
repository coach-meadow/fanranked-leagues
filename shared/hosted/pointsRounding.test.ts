/**
 * P2/P3/P9: points stay unrounded through multipliers and sums and round once for
 * display, so shown rows add up to the shown total as closely as rounding allows, and the week score is unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pointsScore, pointsScoreRaw, roundPoints, sumStatLines } from "./scoringFormats";
import { dayRowPoints, dayRowScore, rowSideTotals, type DayTotalRow } from "./teamDayTotals";
import { withBoxPoints, starterPoints } from "./pointsMatchup";

const W = { IP: 1, K_P: 1, H: 1, HR: 4, R: 1, RBI: 1 }; // innings at 1 point each: a third of an inning is 0.333...
const opts = { format: "points", mlbOnly: false, multiplier: 1 };

test("P3: the multiplier applies to the unrounded points, rounded once", () => {
  assert.equal(dayRowPoints({ OUTS: 1 }, W, null, { ...opts, multiplier: 2 }), 0.67, "two thirds of a point, not 2 x 0.33");
  assert.equal(dayRowPoints({ OUTS: 7 }, W, null, { ...opts, multiplier: 1.5 }), 3.5);
  assert.deepEqual(dayRowScore({ OUTS: 1 }, W, null, { ...opts, mlbOnly: true }), { points: null, rawPoints: null });
});

test("P2: a day's total sums the rows' unrounded points", () => {
  const rows: DayTotalRow[] = [1, 2, 3].map(() => ({ slot: "P", line: { OUTS: 1 }, played: true, ...dayRowScore({ OUTS: 1 }, W, null, opts) }));
  assert.deepEqual(rows.map((r) => r.points), [0.33, 0.33, 0.33]);
  const t = rowSideTotals(rows, [], null, { startersOnly: true, mlbOnly: false });
  assert.equal(t.points, 1, "three thirds make one inning: 1, not 0.99");
  assert.equal(t.points, pointsScore(sumStatLines(rows.map((r) => r.line)), W));
});

test("P2: the days' unrounded totals add up to the week score the engine stores", () => {
  // A week of starters, the engine scoring the week's summed line.
  const days: StatLine[][] = [
    [{ OUTS: 1 }, { H: 1, R: 1 }],
    [{ OUTS: 1, K_P: 1 }],
    [{ OUTS: 1 }, { HR: 1, RBI: 2 }],
    [{ OUTS: 4 }],
    [{ OUTS: 4, K_P: 2 }, { H: 2 }],
  ];
  const dayRaw = days.map((rows) => rows.reduce((s, l) => s + (dayRowScore(l, W, null, opts).rawPoints ?? 0), 0));
  const week = sumStatLines(days.flat());
  assert.ok(Math.abs(dayRaw.reduce((s, x) => s + x, 0) - pointsScoreRaw(week, W)) < 1e-9);
  assert.equal(roundPoints(dayRaw.reduce((s, x) => s + x, 0)), pointsScore(week, W));
  // Each shown day total rounds once; together they are within half a cent per day of the week.
  const shownDays = days.map((rows) => starterPoints(rows.map((l) => ({ points: dayRowScore(l, W, null, opts).rawPoints }))));
  assert.ok(Math.abs(shownDays.reduce((s, x) => s + x, 0) - pointsScore(week, W)) <= days.length * 0.005 + 1e-9);
});

test("P9: box rows round once from the unrounded points, never cents then tenths", () => {
  // 1.249... points: cents first gives 1.25 and then 1.3; the row is 1.2.
  const box = withBoxPoints({ hitters: [], pitchers: [{ line: { OUTS: 1, K_P: 1 } as StatLine, contributed: true }] }, { IP: 0.747, K_P: 1 });
  assert.equal(box.pitchers[0].pts, 1.2);
  assert.equal(box.pitPts, 1.2);
});

type StatLine = Record<string, number>;
