import { test } from "node:test";
import assert from "node:assert/strict";
import { appDayStartUtc, appHour } from "./timezone";

test("appDayStartUtc is Pacific midnight as an instant, in daylight and standard time", () => {
  assert.equal(appDayStartUtc("2026-10-29").toISOString(), "2026-10-29T07:00:00.000Z");
  assert.equal(appDayStartUtc("2026-12-01").toISOString(), "2026-12-01T08:00:00.000Z");
});

// 14:15 UTC in daylight time, 15:15 UTC in standard time.
test("appHour reads the Pacific clock across DST", () => {
  assert.equal(appHour(new Date("2026-10-09T14:15:00Z")), 7);
  assert.equal(appHour(new Date("2026-10-09T15:15:00Z")), 8);
  assert.equal(appHour(new Date("2026-12-09T14:15:00Z")), 6);
  assert.equal(appHour(new Date("2026-12-09T15:15:00Z")), 7);
  assert.equal(appHour(new Date("2026-10-09T07:30:00Z")), 0);
});
