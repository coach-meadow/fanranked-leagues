/**
 * finalSeasonRead: a roto league's season-long minimums count only in the final standings, a read
 * of a whole scored season that is over.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { finalSeasonRead } from "./seasonOver";

const LAST = { from: "2026-03-26", to: "2026-09-27" };
const CUR = { from: "2027-03-25", to: "2027-09-26" };
const read = (from: string, to: string, today: string, closed = false, windows = [CUR]) => finalSeasonRead({ from, to, windows, today, closed });

test("SC9: a whole-season read is final only once the last scored day has passed", () => {
  assert.equal(read("2027-01-01", "2027-12-31", "2027-07-01"), false, "mid-season");
  assert.equal(read("2027-01-01", "2027-12-31", "2027-09-26"), false, "the last scored day itself is not scored yet");
  assert.equal(read("2027-01-01", "2027-12-31", "2027-09-27"), true, "the day after");
  assert.equal(read("2027-03-25", "2027-09-26", "2027-10-05"), true, "Opening Day through the last day, exactly");
});

test("SC9: a closed season is final whatever the date", () => {
  assert.equal(read("2027-01-01", "2027-12-31", "2027-09-01", true), true);
});

test("SC9: a read that misses part of the season is never final", () => {
  assert.equal(read("2027-09-01", "2027-09-30", "2027-11-01"), false, "one month");
  assert.equal(read("2027-01-01", "2027-07-01", "2027-11-01"), false, "the season to July");
  assert.equal(read("2027-01-01", "2027-12-31", "2027-11-01", false, []), false, "no scored window");
});

test("SC9: last season, after the rollover, is final; this season still waits", () => {
  const both = [LAST, CUR];
  assert.equal(read("2026-01-01", "2026-12-31", "2027-04-10", false, both), true);
  assert.equal(read("2027-01-01", "2027-12-31", "2027-04-10", false, both), false);
});
