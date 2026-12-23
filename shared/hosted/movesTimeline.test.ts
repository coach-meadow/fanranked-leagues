/**
 * The Moves tab's calendar spacing: one scale of pixels a day, a row never higher than the bottom of the
 * row above, a break for a long gap labeled with the time that passed, month ticks clear of the dates.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { elapsedLabel, layoutTimeline, NARROW_TIMELINE, WIDE_TIMELINE, type TimelineMetrics } from "./movesTimeline";

const M: TimelineMetrics = WIDE_TIMELINE; // 3px a day, rows 44, header 52, season gap 14, break 44 past 100 days
const one = (dates: (string | null)[], heights: number[] = []) => [{ season: 2026, moves: dates.map((date, i) => ({ date, height: heights[i] ?? 0 })) }];

test("the first season's header sits at the top and its first row right under it", () => {
  const l = layoutTimeline(one(["2026-05-18"]), M);
  assert.deepEqual(l.seasons, [{ season: 2026, top: 0 }]);
  assert.deepEqual(l.rows, [[52]]);
  assert.equal(l.height, 52 + 44);
  assert.deepEqual([l.breaks, l.ticks], [[], []]);
});

test("same-day and one-day moves sit one row apart, never on top of each other", () => {
  const l = layoutTimeline(one(["2026-05-18", "2026-05-18", "2026-05-17"]), M);
  assert.deepEqual(l.rows[0], [52, 96, 140]);
});

test("a 60-day gap is drawn to scale: 3px a day, with the month ticks between", () => {
  // May 18 back to Mar 19: 60 days, 180px; Apr 1 and May 1 start inside it.
  const l = layoutTimeline(one(["2026-05-18", "2026-03-19"]), M);
  assert.deepEqual(l.rows[0], [52, 52 + 180]);
  assert.deepEqual(l.ticks, [{ top: 52 + 17 * 3, label: "May" }, { top: 52 + 47 * 3, label: "Apr" }]);
  assert.equal(l.breaks.length, 0);
});

test("weeks apart get proportionally more room than days apart", () => {
  const l = layoutTimeline(one(["2026-06-30", "2026-06-10", "2026-05-11"]), M);
  const [a, b, c] = l.rows[0];
  assert.equal(b - a, 60, "20 days");
  assert.equal(c - b, 90, "30 days");
});

test("a tick too close to a row's date is left out", () => {
  // May 2 back to Apr 20: May 1 falls 3px under May 2's row top, inside its ring and date.
  const l = layoutTimeline(one(["2026-05-02", "2026-04-20"]), M);
  assert.deepEqual(l.ticks, []);
});

test("a row whose content runs long pushes the next one down; the extra comes out of the calendar gap", () => {
  // A trade row 80px tall, then a move 20 days on (60px to scale): the next row starts under the trade row.
  const l = layoutTimeline(one(["2026-05-22", "2026-05-02", "2026-04-02"], [80, 0, 0]), M);
  assert.deepEqual(l.rows[0], [52, 52 + 80, 52 + 80 + 90]);
  // A long gap below a tall row keeps its calendar place: 30 days is 90px, more than the row.
  const k = layoutTimeline(one(["2026-05-22", "2026-04-22"], [80, 0]), M);
  assert.deepEqual(k.rows[0], [52, 52 + 90]);
});

test("a long gap inside a season is a break labeled with the time that passed", () => {
  // Dec 4 back to May 22: 196 days, past the 100-day line.
  const l = layoutTimeline(one(["2026-12-04", "2026-05-22"]), M);
  assert.deepEqual(l.breaks, [{ top: 52 + 44, height: 44, days: 196, label: "6 Months" }]);
  assert.deepEqual(l.rows[0], [52, 52 + 44 + 44]);
  assert.deepEqual(l.ticks, [], "no ticks across a break");
});

test("the offseason between two seasons is a break, then the next season's header", () => {
  const l = layoutTimeline([
    { season: 2026, moves: [{ date: "2026-03-14", height: 0 }] },
    { season: 2025, moves: [{ date: "2025-07-30", height: 0 }] },
  ], M);
  assert.deepEqual(l.breaks, [{ top: 96, height: 44, days: 227, label: "7 Months" }]);
  assert.deepEqual(l.seasons, [{ season: 2026, top: 0 }, { season: 2025, top: 140 }]);
  assert.deepEqual(l.rows, [[52], [192]]);
});

test("seasons with no moves between (2024 back to 2021) are one break: years and months", () => {
  const l = layoutTimeline([
    { season: 2024, moves: [{ date: "2024-03-23", height: 0 }] },
    { season: 2021, moves: [{ date: "2021-08-13", height: 0 }] },
  ], M);
  assert.equal(l.breaks.length, 1);
  assert.equal(l.breaks[0].label, "2 Years 7 Months");
  assert.equal(l.seasons[1].top, 96 + 44);
});

test("a short gap between seasons is drawn to scale, with room for the header", () => {
  // Jan 10 2026 back to Dec 20 2025: 21 days is 63px, less than a row, the season gap and the header (110px).
  const l = layoutTimeline([
    { season: 2026, moves: [{ date: "2026-01-10", height: 0 }] },
    { season: 2025, moves: [{ date: "2025-12-20", height: 0 }] },
  ], M);
  assert.deepEqual(l.rows, [[52], [52 + 44 + 14 + 52]]);
  assert.deepEqual(l.seasons[1], { season: 2025, top: 52 + 44 + 14 });
  assert.equal(l.breaks.length, 0);
  // 90 days back is 270px, more than that room: the header sits right above the row, on the calendar.
  const far = layoutTimeline([
    { season: 2026, moves: [{ date: "2026-03-20", height: 0 }] },
    { season: 2025, moves: [{ date: "2025-12-20", height: 0 }] },
  ], M);
  assert.deepEqual(far.rows, [[52], [52 + 270]]);
  assert.equal(far.seasons[1].top, 52 + 270 - 52);
  assert.deepEqual(far.ticks, [], "no ticks across a season's header");
});

test("a move with no date sits right under the row above, and the calendar goes on from the last dated one", () => {
  const l = layoutTimeline([
    { season: 2025, moves: [{ date: "2025-06-01", height: 0 }, { date: null, height: 0 }] },
    { season: 2024, moves: [{ date: "2024-09-01", height: 0 }] },
  ], M);
  assert.deepEqual(l.rows[0], [52, 96]);
  assert.equal(l.breaks[0].top, 140, "the break follows the undated row");
  assert.equal(l.breaks[0].label, "9 Months");
});

test("the phone keeps ticks to the space between rows", () => {
  // 60 days at 3px is 180px; the first row's content is 70px tall. May 1 (51px down) sits beside it: left out.
  const l = layoutTimeline(one(["2026-05-18", "2026-03-19"], [70, 70]), NARROW_TIMELINE);
  assert.deepEqual(l.ticks.map((t) => t.label), ["Apr"]);
  const wide = layoutTimeline(one(["2026-05-18", "2026-03-19"], [70, 70]), WIDE_TIMELINE);
  assert.deepEqual(wide.ticks.map((t) => t.label), ["May", "Apr"], "the desktop date column is free beside a row");
});

test("no moves: nothing to draw", () => {
  assert.deepEqual(layoutTimeline([], M), { seasons: [], rows: [], breaks: [], ticks: [], height: 0 });
});

test("the time that passed, in Title Case words", () => {
  assert.equal(elapsedLabel("2026-12-04", "2026-05-22"), "6 Months");
  assert.equal(elapsedLabel("2025-03-16", "2024-03-23"), "11 Months");
  assert.equal(elapsedLabel("2025-03-23", "2024-03-23"), "1 Year");
  assert.equal(elapsedLabel("2024-03-23", "2021-08-13"), "2 Years 7 Months");
  assert.equal(elapsedLabel("2026-06-01", "2026-05-29"), "3 Days");
  assert.equal(elapsedLabel("2026-06-20", "2026-05-29"), "3 Weeks");
  assert.equal(elapsedLabel("2026-05-02", "2026-04-02"), "1 Month");
});
