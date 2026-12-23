/**
 * The scheduled rollover (settings.rollover.auto): due on the calendar's rollover date, once, for live states only.
 * The contract parts (rookie conversion, re-signing, expiring notices) went with contracts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveContractAutomation, autoRolloverDue } from "./contractAutomation";
import { resolveCalendar } from "./calendar";

test("auto rollover reads settings.rollover.auto and is due on the date, once, for live states only", () => {
  assert.deepEqual(resolveContractAutomation({}), { autoRollover: false });
  assert.deepEqual(resolveContractAutomation({ rollover: { auto: true } }), { autoRollover: true });
  const cal = resolveCalendar({ rollover: "2027-11-01" }, 2027);
  const on = { rollover: { auto: true } };
  assert.equal(autoRolloverDue(on, "in_season", 2027, cal, "2027-10-31"), false);
  assert.equal(autoRolloverDue(on, "in_season", 2027, cal, "2027-11-01"), true);
  assert.equal(autoRolloverDue(on, "offseason", 2027, cal, "2027-11-02"), true);
  assert.equal(autoRolloverDue(on, "predraft", 2027, cal, "2027-11-02"), false);
  assert.equal(autoRolloverDue({ ...on, history: { lastRollover: { season: 2027 } } }, "offseason", 2027, cal, "2027-11-02"), false);
  assert.equal(autoRolloverDue({}, "offseason", 2027, cal, "2027-11-02"), false);
  // KE7: an undone rollover is not redone by the job; next season's rollover runs as usual.
  assert.equal(autoRolloverDue({ ...on, history: { lastRollover: { season: 2026 }, rolloverUndone: { season: 2027 } } }, "offseason", 2027, cal, "2027-11-02"), false);
  assert.equal(autoRolloverDue({ ...on, history: { rolloverUndone: { season: 2026 } } }, "offseason", 2027, cal, "2027-11-02"), true);
});
