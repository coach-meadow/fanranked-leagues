import test from "node:test";
import assert from "node:assert/strict";
import {
  etDate, etHour, etMidnightMs, shiftIsoDay, fmtIsoDay, hhmmToMinutes, minutesToHhmm, fmtClock, fmtHhmm, hoursText, DAY_SHORT, DAY_NAMES, TIME_ZONES, ET_ZONE,
  timeZoneLabel, fmtIsoMonthDay, fmtDaySpan, fmtEtDate, zonedLocalToIso, isoToZonedLocal,
} from "./etTime";

test("today is the Eastern date, not the UTC date and not a fixed four hours behind", () => {
  // Sunday Sep 6 2026, 8:30 pm PT: 11:30 pm ET, still Sunday (UTC already says Monday).
  assert.equal(etDate(Date.parse("2026-09-07T03:30:00Z")), "2026-09-06");
  // Sunday 9:00 pm PT: midnight ET, Monday.
  assert.equal(etDate(Date.parse("2026-09-07T04:00:00Z")), "2026-09-07");
  // Standard time: Nov 15 2026, 8:30 pm PST is 11:30 pm EST, still the 15th (a fixed -4 would say the 16th).
  assert.equal(etDate(Date.parse("2026-11-16T04:30:00Z")), "2026-11-15");
  assert.equal(etDate(Date.parse("2026-11-16T05:00:00Z")), "2026-11-16");
});

test("offsets move by whole days and shiftIsoDay ignores zones", () => {
  assert.equal(etDate(Date.parse("2026-09-07T03:30:00Z"), -1), "2026-09-05");
  assert.equal(etDate(Date.parse("2026-09-07T03:30:00Z"), 2), "2026-09-08");
  assert.equal(shiftIsoDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftIsoDay("2026-03-01", -1), "2026-02-28");
});

test("offsets count calendar days across a daylight-time change, never 24-hour steps", () => {
  // Sat Mar 13 2027, 11:30 PM EST: tomorrow is Sunday the 14th (a 24-hour step lands on Monday, Sunday is 23 hours).
  assert.equal(etDate(Date.parse("2027-03-14T04:30:00Z"), 1), "2027-03-14");
  // Mon Mar 15 2027, 12:30 AM EDT: yesterday is Sunday the 14th, not Saturday.
  assert.equal(etDate(Date.parse("2027-03-15T04:30:00Z"), -1), "2027-03-14");
  // Sun Nov 7 2027, 12:30 AM EDT: tomorrow is Monday the 8th (Sunday is 25 hours, a 24-hour step stays on Sunday).
  assert.equal(etDate(Date.parse("2027-11-07T04:30:00Z"), 1), "2027-11-08");
  // Sun Nov 7 2027, 11:30 PM EST: yesterday is Saturday the 6th.
  assert.equal(etDate(Date.parse("2027-11-08T04:30:00Z"), -1), "2027-11-06");
});

test("the Eastern hour and midnight follow daylight time", () => {
  assert.equal(etHour(Date.parse("2026-09-07T13:59:00Z")), 9);
  assert.equal(etHour(Date.parse("2026-09-07T14:00:00Z")), 10);
  assert.equal(etHour(Date.parse("2026-11-16T15:00:00Z")), 10);
  assert.equal(etMidnightMs("2026-09-07"), Date.parse("2026-09-07T04:00:00Z"));
  assert.equal(etMidnightMs("2026-11-15"), Date.parse("2026-11-15T05:00:00Z"));
  assert.equal(etMidnightMs("2026-11-01"), Date.parse("2026-11-01T04:00:00Z"));
  assert.equal(etMidnightMs("2026-11-02"), Date.parse("2026-11-02T05:00:00Z"));
});

test("the end of an Eastern day is 11:59:59 PM Eastern in standard and daylight time", async () => {
  const { etEndOfDayMs, etWallMs } = await import("./etTime");
  // A Mar 1 keeper deadline is standard time: open through 04:59:59 UTC on Mar 2, not 03:59:59 (a fixed -04:00).
  assert.equal(etEndOfDayMs("2027-03-01"), Date.parse("2027-03-02T04:59:59Z"));
  assert.equal(etEndOfDayMs("2027-07-01"), Date.parse("2027-07-02T03:59:59Z"));
  // The days the clocks change: Mar 14 2027 (spring forward) and Nov 7 2027 (fall back).
  assert.equal(etEndOfDayMs("2027-03-14"), Date.parse("2027-03-15T03:59:59Z"));
  assert.equal(etEndOfDayMs("2027-11-07"), Date.parse("2027-11-08T04:59:59Z"));
  assert.equal(etEndOfDayMs("2027-03-01T10:00:00Z"), etEndOfDayMs("2027-03-01"), "a date-time reads as its date");
  assert.equal(etWallMs("2027-03-07", "19:00"), Date.parse("2027-03-08T00:00:00Z"));
  assert.equal(etWallMs("2027-03-20", "19:00"), Date.parse("2027-03-20T23:00:00Z"));
  assert.ok(Number.isNaN(etWallMs("soon", "19:00")));
});

test("an ISO date prints the way the shell prints days", () => {
  assert.equal(fmtIsoDay("2026-09-07"), "Mon, Sep 7");
  assert.equal(fmtIsoDay("2026-09-07T03:30:00Z"), "Mon, Sep 7");
  assert.equal(fmtIsoDay("soon"), "soon");
});

test("shiftIsoYears moves a date or a date-time by whole years; Feb 29 lands on Feb 28", async () => {
  const { shiftIsoYears } = await import("./etTime");
  assert.equal(shiftIsoYears("2027-07-31", 1), "2028-07-31");
  assert.equal(shiftIsoYears("2028-02-29", 1), "2029-02-28");
  assert.equal(shiftIsoYears("2027-03-10T23:00:00.000Z", -1), "2026-03-10T23:00:00.000Z");
  assert.equal(shiftIsoYears("2027-03-10", 0), "2027-03-10");
});

// W118 (Oct 2026): the shared clock, day, zone and date formatters every hosted page reads.
test("hhmmToMinutes and minutesToHhmm (moved from funDraftClock)", () => {
  assert.equal(hhmmToMinutes("23:00"), 1380);
  assert.equal(hhmmToMinutes("25:00"), null);
  assert.equal(minutesToHhmm(480), "08:00");
});

test("fmtClock and fmtHhmm print 3:00 AM style clocks", () => {
  assert.equal(fmtClock(0), "12:00 AM");
  assert.equal(fmtClock(180), "3:00 AM");
  assert.equal(fmtClock(720), "12:00 PM");
  assert.equal(fmtClock(1410), "11:30 PM");
  assert.equal(fmtHhmm("03:00"), "3:00 AM");
  assert.equal(fmtHhmm("13:05"), "1:05 PM");
  assert.equal(fmtHhmm("bad"), "bad");
});

test("hoursText says one hour and every other count in hours", () => {
  assert.equal(hoursText(1), "1 hour");
  assert.equal(hoursText(8), "8 hours");
  assert.equal(hoursText(24), "24 hours");
  assert.equal(hoursText(1.5), "1.5 hours");
  assert.equal(hoursText(0), "0 hours");
});

test("day lists, time zones and zone names", () => {
  assert.equal(DAY_SHORT[0], "Sun");
  assert.equal(DAY_NAMES[6], "Saturday");
  assert.equal(TIME_ZONES[0][0], ET_ZONE);
  assert.equal(timeZoneLabel("America/Los_Angeles"), "Pacific");
  assert.equal(timeZoneLabel(undefined), "Eastern");
});

test("fmtIsoMonthDay guards a malformed date, and fmtDaySpan", () => {
  assert.equal(fmtIsoMonthDay("2026-09-07"), "Sep 7");
  assert.equal(fmtIsoMonthDay("x"), "x");
  assert.equal(fmtDaySpan("2026-09-06", "2026-09-26"), "Sep 6 to 26");
  assert.equal(fmtDaySpan("2026-09-28", "2026-10-04"), "Sep 28 to Oct 4");
  assert.equal(fmtDaySpan("x", "2026-09-26"), "x to Sep 26");
});

test("Change time form: wall time in the draft's zone to an instant and back (moved from draftTab)", () => {
  const START = "2026-09-29T02:00:00.000Z"; // Mon Sep 28, 7:00 PM PT
  assert.equal(zonedLocalToIso("2026-09-28T19:00", "America/Los_Angeles"), START);
  assert.equal(zonedLocalToIso("2026-09-28T22:00", "America/New_York"), START);
  assert.equal(zonedLocalToIso("2026-12-01T19:00", "America/Los_Angeles"), "2026-12-02T03:00:00.000Z");
  assert.equal(zonedLocalToIso("bad", "America/New_York"), null);
  assert.equal(isoToZonedLocal(START, "America/Los_Angeles"), "2026-09-28T19:00");
  assert.equal(isoToZonedLocal(START, "UTC"), "2026-09-29T02:00");
  assert.equal(isoToZonedLocal(null, "UTC"), "");
});

test("a draft start reads in Eastern with its weekday and year (audit W020)", async () => {
  const { fmtDraftStartEt } = await import("./etTime");
  assert.equal(fmtDraftStartEt("2027-03-20T23:00:00Z"), "Sat, Mar 20, 2027, 7:00 PM ET");
  assert.equal(fmtDraftStartEt(null), "");
  // A day with its year, for the draft start checks; without the flag the shell's words are unchanged.
  assert.equal(fmtIsoDay("2027-03-25", true), "Thu, Mar 25, 2027");
  assert.equal(fmtIsoDay("2027-03-25"), "Thu, Mar 25");
  assert.equal(fmtIsoDay("soon", true), "soon");
});

test("withDraftZone keeps the wall time typed when the draft's zone changes (audit W020)", async () => {
  const { withDraftZone } = await import("./etTime");
  // 7:00 PM Eastern on Mar 1 2027 moved to Pacific is 7:00 PM Pacific, and back again.
  const eastern = { startsAt: "2027-03-02T00:00:00.000Z" as string | null, timezone: ET_ZONE };
  const pacific = withDraftZone(eastern, "America/Los_Angeles");
  assert.deepEqual(pacific, { startsAt: "2027-03-02T03:00:00.000Z", timezone: "America/Los_Angeles" });
  assert.deepEqual(withDraftZone(pacific, ET_ZONE), eastern);
  // A plan with no zone reads as Eastern; one with no start only takes the zone.
  assert.equal(withDraftZone({ startsAt: "2027-03-02T00:00:00.000Z" as string | null }, "America/Chicago").startsAt, "2027-03-02T01:00:00.000Z");
  assert.deepEqual(withDraftZone({ startsAt: null, timezone: ET_ZONE }, "UTC"), { startsAt: null, timezone: "UTC" });
});

test("fmtIsoMonthDay answers exactly as the nine copies it replaced on a real date, in any zone", () => {
  // The expression each copy wrote (calendar.ts, wizardState.ts, ChoppingBlock, PointsMatchup, OadCountdown,
  // PlayoffDraft, NewsFeed, TransactionLedger, retroMove.ts), pasted as it stood.
  const old = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const before = process.env.TZ;
  try {
    for (const tz of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      for (const d of ["2025-01-01", "2025-03-09", "2025-09-28", "2025-11-02", "2025-12-31"]) assert.equal(fmtIsoMonthDay(d), old(d), `${tz} ${d}`);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
  assert.equal(fmtIsoMonthDay("2025-09-28"), "Sep 28");
  // The guard (from the branch's fmtMonthDay, merged into this one helper): a malformed date reads as itself, not "Invalid Date".
  assert.equal(fmtIsoMonthDay("not-a-date"), "not-a-date");
});

test("fmtEtDate reads an instant's date on Eastern time, with its year", () => {
  assert.equal(fmtEtDate("2027-11-08T03:30:00Z"), "Nov 7, 2027");
});
