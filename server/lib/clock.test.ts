import { test } from "node:test";
import assert from "node:assert/strict";
import { clockNow, runWithClock, frozenMsFor } from "./clock";
import { etDate } from "../../shared/hosted/etTime";

test("frozen clock: only inside runWithClock, nested async work included, parsing from settings.sample", async () => {
  const before = Date.now();
  assert.ok(Math.abs(clockNow() - before) < 1000);
  const frozen = frozenMsFor({ sample: { today: "2026-07-10" } })!;
  assert.equal(etDate(frozen), "2026-07-10");
  assert.equal(new Date(frozen).toISOString(), "2026-07-10T22:30:00.000Z"); // 18:30 EDT
  assert.equal(frozenMsFor({ sample: { today: "2026-12-01", time: "09:15" } }), Date.parse("2026-12-01T09:15:00-05:00"));
  // Daylight time starts Mar 8 2026: a sample day after it reads -04:00 (a month guess said -05:00), one before it -05:00.
  assert.equal(frozenMsFor({ sample: { today: "2026-03-20", time: "18:30" } }), Date.parse("2026-03-20T18:30:00-04:00"));
  assert.equal(frozenMsFor({ sample: { today: "2026-03-01", time: "18:30" } }), Date.parse("2026-03-01T18:30:00-05:00"));
  assert.equal(frozenMsFor({ sample: { today: "not a date" } }), null);
  assert.equal(frozenMsFor({}), null);
  const seen = await runWithClock(frozen, async () => {
    await new Promise((r) => setTimeout(r, 5));
    const inner = await Promise.resolve().then(() => clockNow());
    return { direct: clockNow(), inner };
  });
  assert.equal(seen.direct, frozen);
  assert.equal(seen.inner, frozen);
  assert.ok(Math.abs(clockNow() - Date.now()) < 1000);
});
