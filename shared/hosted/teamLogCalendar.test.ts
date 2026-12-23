import { test } from "node:test";
import assert from "node:assert/strict";
import { logCalendarFrame, logCalendarMonths, logMonthLabel, logCalendarMultiYear } from "./teamLogCalendar";
import { LOG_DAY } from "./lineupLog";

test("logCalendarMonths: whole months, Sunday first, the run's days marked and the rest no league games", () => {
  // Thu Mar 26 to Wed Apr 1 2026.
  const months = logCalendarMonths("2026-03-26", "LLB-L.L");
  assert.deepEqual(months.map((m) => [m.year, m.month, m.lead, m.days.length]), [[2026, 3, 0, 31], [2026, 4, 3, 30]]);
  const mar = months[0].days;
  assert.equal(mar[24].mark, LOG_DAY.none, "Mar 25 is before the run");
  assert.deepEqual(mar.slice(25).map((d) => d.mark), ["L", "L", "B", "-", "L", "."]);
  assert.equal(months[1].days[0].iso, "2026-04-01");
  assert.equal(months[1].days[0].mark, LOG_DAY.lineup);
  assert.equal(months[1].days[1].mark, LOG_DAY.none, "Apr 2 is after the run");
});

test("logCalendarMonths: a run across New Year, and an empty run", () => {
  assert.deepEqual(logCalendarMonths("2026-12-31", "LL").map((m) => `${m.year}-${m.month}`), ["2026-12", "2027-1"]);
  assert.deepEqual(logCalendarMonths("2026-05-01", ""), []);
});

test("logCalendarFrame: each month's length, lead and the run's index of its 1st", () => {
  assert.deepEqual(logCalendarFrame("2026-03-26", 7), [{ year: 2026, month: 3, lead: 0, length: 31, offset: -25 }, { year: 2026, month: 4, lead: 3, length: 30, offset: 6 }]);
  assert.deepEqual(logCalendarFrame("2026-03-26", 0), []);
});

test("logMonthLabel: the month, short on the phone, with its year across New Year", () => {
  const months = logCalendarMonths("2026-12-31", "LL");
  assert.equal(logCalendarMultiYear(months), true);
  assert.equal(logMonthLabel(months[0], true), "December 2026");
  assert.equal(logMonthLabel(months[1], true, true), "Jan 2027");
  assert.equal(logMonthLabel({ year: 2026, month: 6 }, false), "June");
});
