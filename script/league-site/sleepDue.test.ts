/** The Eastern wall times the sleeping site wakes for, on ordinary days and the two daylight-saving Sundays. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextEtTime } from "../../league-site/server/sleep/due";

const HOUR = 3_600_000;

test("a wall time after the clocks change lands on that wall time, not an hour off", () => {
  // Sun Mar 14 2027: 2 AM EST becomes 3 AM EDT. 3 AM EDT is 07:00 UTC.
  assert.equal(nextEtTime(Date.UTC(2027, 2, 14, 5), [3 * 60]), Date.UTC(2027, 2, 14, 7));
  // Sun Nov 7 2027: 2 AM EDT becomes 1 AM EST. 3 AM EST is 08:00 UTC.
  assert.equal(nextEtTime(Date.UTC(2027, 10, 7, 4), [3 * 60]), Date.UTC(2027, 10, 7, 8));
  // An ordinary day: 2:35 AM EDT is 06:35 UTC, and one already past rolls to the next day.
  assert.equal(nextEtTime(Date.UTC(2027, 3, 9, 4), [2 * 60 + 35]), Date.UTC(2027, 3, 9, 6, 35));
  assert.equal(nextEtTime(Date.UTC(2027, 3, 9, 7), [2 * 60 + 35]), Date.UTC(2027, 3, 9, 6, 35) + 24 * HOUR);
  assert.equal(nextEtTime(Date.UTC(2027, 3, 9, 7), [0, 23 * 60 + 59]), Date.UTC(2027, 3, 10, 3, 59));
});
