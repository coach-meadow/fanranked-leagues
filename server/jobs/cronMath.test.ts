import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCron, previousFire, nextFire, cronPeriodMs } from "./cronMath";

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const HOUR = 3_600_000;

test("daily: the same day's fire once it has passed, else yesterday's", () => {
  assert.equal(iso(previousFire("0 8 * * *", at("2026-10-03T09:15:00Z"))), "2026-10-03T08:00:00.000Z");
  assert.equal(iso(previousFire("0 8 * * *", at("2026-10-03T07:59:50Z"))), "2026-10-02T08:00:00.000Z");
  // The fire minute itself counts (node-cron fires at :00 of that minute).
  assert.equal(iso(previousFire("0 8 * * *", at("2026-10-03T08:00:30Z"))), "2026-10-03T08:00:00.000Z");
  assert.equal(iso(previousFire("30 10 * * *", at("2026-10-03T10:29:59Z"))), "2026-10-02T10:30:00.000Z");
});

test("UTC boundary: a fire late in the UTC day seen just after midnight UTC is yesterday's", () => {
  assert.equal(iso(previousFire("37 23 * * *", at("2026-10-04T00:05:00Z"))), "2026-10-03T23:37:00.000Z");
  // And across a month and year end.
  assert.equal(iso(previousFire("17 3 * * *", at("2027-01-01T02:00:00Z"))), "2026-12-31T03:17:00.000Z");
  // Hosts on Pacific time read the same UTC answer (everything here is UTC math).
  assert.equal(iso(previousFire("0 8 * * *", at("2026-11-01T07:30:00Z"))), "2026-10-31T08:00:00.000Z");
});

test("weekly: weekday fields, names and 7 as Sunday", () => {
  // Oct 3 2026 is a Saturday.
  assert.equal(iso(previousFire("0 9 * * 1", at("2026-10-03T12:00:00Z"))), "2026-09-28T09:00:00.000Z");
  assert.equal(iso(previousFire("0 9 * * mon", at("2026-10-03T12:00:00Z"))), "2026-09-28T09:00:00.000Z");
  assert.equal(iso(previousFire("0 14 * * 7", at("2026-10-03T12:00:00Z"))), "2026-09-27T14:00:00.000Z");
  assert.equal(iso(previousFire("0 14 * * 0", at("2026-10-04T15:00:00Z"))), "2026-10-04T14:00:00.000Z");
  assert.equal(iso(previousFire("15 11 * * 1,2", at("2026-10-03T12:00:00Z"))), "2026-09-29T11:15:00.000Z");
  assert.equal(cronPeriodMs("0 9 * * 1", at("2026-10-03T12:00:00Z")), 7 * 24 * HOUR);
});

test("minute lists, hour ranges and steps", () => {
  assert.equal(iso(previousFire("9,29,49 0-3,11-23 * * *", at("2026-10-03T11:30:00Z"))), "2026-10-03T11:29:00.000Z");
  // Between 03:49 and 11:09 nothing fires, so the answer is 03:49.
  assert.equal(iso(previousFire("9,29,49 0-3,11-23 * * *", at("2026-10-03T08:00:00Z"))), "2026-10-03T03:49:00.000Z");
  assert.equal(iso(previousFire("*/15 * * * *", at("2026-10-03T08:44:59Z"))), "2026-10-03T08:30:00.000Z");
  assert.equal(iso(previousFire("15 */6 * * 3,4,5,6,0", at("2026-10-03T13:00:00Z"))), "2026-10-03T12:15:00.000Z");
  assert.equal(cronPeriodMs("*/15 * * * *", at("2026-10-03T08:44:59Z")), 15 * 60_000);
  assert.equal(cronPeriodMs("0 8 * * *", at("2026-10-03T09:00:00Z")), 24 * HOUR);
});

test("monthly and yearly expressions", () => {
  assert.equal(iso(previousFire("10 17 1 * *", at("2026-10-03T12:00:00Z"))), "2026-10-01T17:10:00.000Z");
  // Jan 1 is outside the default 32-day lookback in October.
  assert.equal(previousFire("0 0 1 1 *", at("2026-10-03T12:00:00Z")), null);
});

test("six-field (seconds) expressions are read on the minute", () => {
  assert.equal(iso(previousFire("0 0 8 * * *", at("2026-10-03T09:00:00Z"))), "2026-10-03T08:00:00.000Z");
});

test("unsupported or invalid expressions parse to null", () => {
  for (const bad of ["", "not a cron", "61 * * * *", "* 24 * * *", "0 8 * *", "0 8 L * *", "0 8 * * 1#2", "*/0 * * * *", "5-1 * * * *"]) {
    assert.equal(parseCron(bad), null, bad);
    assert.equal(previousFire(bad, at("2026-10-03T12:00:00Z")), null, bad);
  }
});

test("the next fire is the first minute at or after the instant, across hours, days and months", () => {
  assert.equal(iso(nextFire("*/15 * * * *", at("2026-10-03T08:30:00Z"))), "2026-10-03T08:30:00.000Z");
  assert.equal(iso(nextFire("*/15 * * * *", at("2026-10-03T08:30:00.001Z"))), "2026-10-03T08:45:00.000Z");
  assert.equal(iso(nextFire("30 6 * * *", at("2026-10-31T07:00:00Z"))), "2026-11-01T06:30:00.000Z");
  assert.equal(iso(nextFire("0 9 * * 1", at("2026-10-06T00:00:00Z"))), "2026-10-12T09:00:00.000Z");
  assert.equal(nextFire("not a cron", at("2026-10-03T12:00:00Z")), null);
  assert.equal(nextFire("0 0 1 1 *", at("2026-02-01T00:00:00Z")), null);
});
