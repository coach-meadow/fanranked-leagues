import { test } from "node:test";
import assert from "node:assert/strict";
import { rankTrendRows, weekRace, weekStops } from "./rankTrend";

test("rank trend: the latest rank, the move over a week of snapshots, best first and unranked last", () => {
  const teams = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }];
  const rows = rankTrendRows(teams, {
    a: [3, 3, 3, 3, 3, 3, 3, 2, 1], // nine days: the week back is index 1 (3), now 1
    b: [1, 2, null],                // short: compares with the first day; the last rank on record is 2
  });
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c"]);
  assert.equal(rows[0].last, 1); assert.equal(rows[0].delta, 2);
  assert.equal(rows[1].last, 2); assert.equal(rows[1].delta, -1);
  assert.deepEqual(rows[2], { id: "c", name: "C", ranks: [], last: null, delta: null });
});

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10));

test("week stops: the newest day, then a week back each time, oldest first", () => {
  assert.deepEqual(weekStops(days("2026-07-01", 30)), [8, 15, 22, 29]);
  assert.deepEqual(weekStops(days("2026-07-01", 10)), [2, 9]);
  assert.deepEqual(weekStops(["2026-06-28", "2026-07-05", "2026-07-12"]), [0, 1, 2]);
  // A missed night reads the day before it; a month with no record ends the run.
  assert.deepEqual(weekStops(["2026-07-04", "2026-07-06", "2026-07-12"]), [0, 2]);
  assert.deepEqual(weekStops(["2026-05-01", "2026-07-12"]), [1]);
  assert.deepEqual(weekStops([]), []);
});

test("the week race: what each week added, places moved and points behind the day's leader", () => {
  const r = weekRace({ dates: ["2026-07-05", "2026-07-12", "2026-07-19"], series: { a: [1, 1, 2], b: [2, 2, 1], c: [3, 3, null] }, totals: { a: [100, 150.5, 200], b: [90, 140, 210.25], c: [50, 60, null] } });
  assert.deepEqual(r.weeks, { a: [50.5, 49.5], b: [50, 70.25], c: [10, null] });
  assert.deepEqual(r.moved, { a: -1, b: 1, c: null });
  assert.deepEqual(r.behind, { a: [0, 0, -10.25], b: [-10, -10.5, 0], c: [-50, -90.5, null] });
});

test("one day on record, or none, has no weeks", () => {
  const r = weekRace({ dates: ["2026-07-05"], series: { a: [1] }, totals: { a: [9] } });
  assert.deepEqual([r.dates.length, r.weeks.a, r.moved.a], [1, [], null]);
  assert.deepEqual(weekRace(undefined).dates, []);
});
