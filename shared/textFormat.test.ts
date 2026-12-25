import { test } from "node:test";
import assert from "node:assert/strict";
import { appDateString } from "./appDay";
import { etDate, etHour, zoneOf, isoToZonedLocal, zonedLocalToIso } from "./hosted/etTime";
import { fmtFixed } from "./hosted/numberFormats";
import { dateText, localDateText, numberText } from "./textFormat";

const outcome = (f: () => unknown) => { try { return String(f()); } catch (e: any) { return `${e.name}: ${e.message}`; } };

test("a number prints exactly as toLocaleString prints it, odd values too", () => {
  const values: any[] = [0, -0, NaN, Infinity, -Infinity, -0.04, 0.05, 2.5, 999.95, 1234.5, -1e9, 1e21, "12.345", "", null, undefined];
  for (const options of [undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, { minimumFractionDigits: 2, maximumFractionDigits: 2 }]) {
    const text = numberText("en-US", options);
    for (const v of values) assert.equal(outcome(() => text(v)), outcome(() => v.toLocaleString("en-US", options)), String(v));
  }
  for (const places of [0, 1, 3, 101]) {
    assert.equal(outcome(() => fmtFixed(1234.5678, places)), outcome(() => (1234.5678).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })));
  }
});

test("a date prints as toLocaleString prints it, and an invalid one says so instead of throwing", () => {
  const options = { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" } as const;
  const text = dateText("en-US", options);
  for (const d of [new Date(0), new Date("2026-07-04T12:00:00Z"), new Date("0001-01-01T12:00:00Z")]) assert.equal(text(d), d.toLocaleString("en-US", options));
  assert.equal(text(new Date(NaN)), "Invalid Date");
});

test("a time in the device's zone follows the device when it changes zones", () => {
  const options = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const;
  const text = localDateText("en-US", options);
  // Both sides of a daylight change, a half-hour zone, and a zone that was 44.5 minutes behind until 1972.
  const dates = ["1970-06-01T00:00:00Z", "2026-03-08T09:59:00Z", "2026-03-08T10:00:00Z", "2026-11-01T08:30:00Z", "2026-12-31T23:59:59Z", "x"].map((s) => new Date(s));
  const before = process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles", "Asia/Kolkata", "Africa/Monrovia", "Pacific/Kiritimati", "UTC"]) {
      process.env.TZ = zone;
      for (const d of dates) assert.equal(text(d), d.toLocaleString("en-US", options), `${zone} ${String(d)}`);
    }
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
});

test("the kept league, app and zone clocks read each instant and zone on its own", () => {
  assert.equal(etDate(Date.parse("2026-07-05T03:59:00Z")), "2026-07-04");
  assert.equal(etDate(Date.parse("2026-01-05T05:00:00Z")), "2026-01-05");
  assert.equal(etHour(Date.parse("2026-07-05T04:00:00Z")), 0);
  assert.equal(appDateString(new Date("2026-07-05T06:59:00Z")), "2026-07-04");
  assert.throws(() => appDateString(new Date(NaN)), RangeError);
  const at = "2026-09-28T23:00:00.000Z";
  for (let round = 0; round < 2; round++) {
    // More zones than the map keeps, so it empties itself on the way.
    for (const zone of Intl.supportedValuesOf("timeZone").slice(0, 80)) {
      assert.equal(zoneOf(zone), zone);
      assert.equal(zonedLocalToIso(isoToZonedLocal(at, zone), zone), at, zone);
    }
    assert.equal(zoneOf("Nope/Zone"), "America/New_York");
    assert.equal(isoToZonedLocal(at, "America/Los_Angeles"), "2026-09-28T16:00");
  }
});
