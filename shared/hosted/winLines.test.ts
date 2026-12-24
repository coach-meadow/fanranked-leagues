import { test } from "node:test";
import assert from "node:assert/strict";
import { quantile, lineAt, pickTier, paceOf, linesCleared, trackRange, trackPos, winLineRow, closestCall, clearingCount, winLineShort, winLinesClearText, winLinesHalfText, winLineStatus, winLinesLead, winLinesLegend, winLinesFoot, winLinesWeekLine } from "./winLines";

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

test("quantile interpolates and ignores non-numbers", () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([3, 1, 2], 0.5), 2);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([10, 20], 0.75), 17.5);
  assert.equal(quantile([NaN, 5], 0.9), 5);
});

test("a line beats its share of the weeks: the high quantile, or the low one when lower is better", () => {
  const v = range(101).map((x) => x - 1); // 0..100
  assert.equal(lineAt(v, 0.75, false), 75);
  assert.ok(Math.abs(lineAt(v, 0.9, true)! - 10) < 1e-9, "an ERA that wins 90% of weeks sits low");
});

test("the closest tier with enough totals wins", () => {
  const tiers = [{ basis: "same", values: range(10) }, { basis: "sized", values: range(50) }, { basis: "all", values: range(500) }];
  assert.equal(pickTier(tiers, 40)!.basis, "sized");
  assert.equal(pickTier(tiers, 5)!.basis, "same");
  assert.equal(pickTier(tiers, 1000), null);
});

test("pace stretches a count to the week's end and holds a rate", () => {
  assert.equal(paceOf(2, 4, 7, false), 3.5);
  assert.equal(paceOf(0.281, 4, 7, true), 0.281);
  assert.equal(paceOf(5, 0, 7, false), 5);
  assert.equal(paceOf(null, 4, 7, false), null);
});

test("lines cleared reads in the better direction", () => {
  assert.equal(linesCleared(47, [38, 44, 51], false), 1);
  assert.equal(linesCleared(3.05, [3.8, 3.2, 2.6], true), 1);
  assert.equal(linesCleared(2.5, [3.8, 3.2, 2.6], true), 2);
  assert.equal(linesCleared(30, [38, 44, 51], false), -1);
  assert.equal(linesCleared(null, [1], false), -1);
});

test("the track holds every mark with room, and better is always to the right", () => {
  const r = trackRange([38, 44, 51, 27, 47, null]);
  assert.ok(r.lo < 27 && r.hi > 51);
  assert.ok(trackPos(51, r.lo, r.hi, false) > trackPos(38, r.lo, r.hi, false));
  assert.ok(trackPos(2.6, 2, 4.8, true) > trackPos(3.8, 2, 4.8, true));
  assert.equal(trackPos(1000, 0, 10, false), 99);
  assert.deepEqual(trackRange([]), { lo: 0, hi: 1 });
});

test("closest call: the count nearest its 50% line by share of the spread, in more than today's total", () => {
  const rows = [
    winLineRow("R", [38, 44, 51], 27, 47, 41, { lowerIsBetter: false, rate: false }),
    winLineRow("RBI", [37, 43, 50], 25, 36.5, 46, { lowerIsBetter: false, rate: false }),
    winLineRow("SB", [5, 7, 9], 2, 4, 6, { lowerIsBetter: false, rate: false }),
    winLineRow("AVG", [0.255, 0.272, 0.29], 0.2, 0.2, 0.262, { lowerIsBetter: false, rate: true }),
    winLineRow("ERA", [3.8, 3.2, 2.6], 4.5, 4.5, 3.9, { lowerIsBetter: true, rate: true }),
  ];
  // RBI is 0.5 short of 37 over a 13 spread (0.04); SB is 1 short of 5 over 4 (0.25). Rates never count.
  assert.deepEqual(closestCall(rows), { cat: "RBI", more: 12, line: 37, lineIndex: 0 });
  assert.equal(clearingCount(rows, 1), 1, "only R clears the 75% line");
});

test("closest call moves up to the second line when every count clears the first, and is null when all clear both", () => {
  const a = [winLineRow("HR", [11, 13, 16], 9, 12, 10, { lowerIsBetter: false, rate: false })];
  assert.deepEqual(closestCall(a), { cat: "HR", more: 4, line: 13, lineIndex: 1 });
  assert.equal(closestCall([winLineRow("HR", [11, 13, 16], 9, 14, 10, { lowerIsBetter: false, rate: false })]), null);
});

test("the module's words: chip, lead, week line, legend and foot, as the website printed them", () => {
  const H2H = [50, 75, 90], ROTO = [50, 70, 90];
  assert.deepEqual(winLineStatus({ pace: null, cleared: -1 }, H2H, false, false), { text: "No Total Yet", tone: "none" });
  assert.deepEqual(winLineStatus({ pace: 3, cleared: -1 }, H2H, false, false), { text: "Under 50% Line", tone: "under" });
  assert.deepEqual(winLineStatus({ pace: 3, cleared: -1 }, H2H, false, true), { text: "Under 50%", tone: "under" });
  assert.deepEqual(winLineStatus({ pace: 3, cleared: 0 }, H2H, false, false), { text: "Clears 50% Line", tone: "first" });
  assert.deepEqual(winLineStatus({ pace: 3, cleared: 2 }, ROTO, true, false), { text: "Above 90th Percentile", tone: "clear" });
  assert.deepEqual(winLineStatus({ pace: 3, cleared: 1 }, ROTO, true, true), { text: "Above 70th", tone: "clear" });

  const h2h = { kind: "h2h" as const, shares: H2H, rows: [1, 2, 3, 4], clearing: 2, closest: { cat: "SB", more: 4, line: 9, lineIndex: 0 }, week: { week: 15, endsOn: "2026-07-12", day: 0, days: 7 }, basis: "12-team head-to-head leagues", samples: 1250 };
  assert.equal(winLinesLead(h2h, (c) => c), "You're on pace to clear the 75% line in 2 of 4 categories. Your closest call is SB: 4 more by Sunday reaches the line that wins half of all weeks.");
  assert.equal(winLinesLead({ ...h2h, kind: "roto", shares: ROTO, closest: { cat: "HR", more: 2, line: 30, lineIndex: 1 } }, (c) => c), "You clear the 70th percentile line in 2 of 4 categories today. Your closest call is HR: 2 more reaches the 70th percentile line.");
  assert.equal(winLinesLead({ ...h2h, closest: null }, (c) => c), "You're on pace to clear the 75% line in 2 of 4 categories.");
  assert.equal(winLinesWeekLine(h2h.week), "Week 15 · Day 1 of 7");
  assert.deepEqual(winLinesLegend("h2h", H2H, "Bombers").map((l) => l.label), ["Wins 50% of Weeks", "75%", "90%", "Your Pace", "Bombers' Pace"]);
  assert.deepEqual(winLinesLegend("roto", ROTO, null).map((l) => l.label), ["50th Percentile", "70th", "90th", "You Today"]);
  assert.match(winLinesFoot(h2h), /^Lines come from 1,250 finished team weeks in 12-team head-to-head leagues on Fantasy Baseball Leagues\. Pace is/);
  assert.equal(winLinesFoot({ kind: "roto", basis: "this league", samples: 12 }), "Lines come from 12 team totals today in this league on Fantasy Baseball Leagues. Better is always to the right.");
});

test("the League tab's short words: the line a row clears, the count behind the i and each side's count", () => {
  const H2H = [50, 75, 90], ROTO = [50, 70, 90];
  assert.equal(winLineShort({ pace: null, cleared: -1 }, H2H, false), "No Total");
  assert.equal(winLineShort({ pace: 3, cleared: -1 }, H2H, false), "Under 50%");
  assert.equal(winLineShort({ pace: 3, cleared: 2 }, H2H, false), "90%");
  assert.equal(winLineShort({ pace: 3, cleared: 1 }, ROTO, true), "70th");
  const rows = [-1, 0, 1, 2].map((cleared) => ({ cleared })) as any[];
  assert.equal(winLinesClearText(rows, H2H, false), "2 of 4 categories clear the 75% line");
  assert.equal(winLinesClearText(rows, ROTO, true), "2 of 4 categories clear the 70th percentile line");
  assert.equal(winLinesHalfText(rows, H2H, false), "2 of 4 clear 75%");
});
