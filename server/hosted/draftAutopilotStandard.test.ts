/**
 * Auto-Draft After Missed Picks and Pick at Once for Managers Not in the Room (Fantrax parity, Nov 17 2026): the
 * commissioner's choice of how many missed picks in a row put a team on auto-draft, and a live draft that picks at once
 * for a team none of whose managers is in the room.
 *
 * The first test is the pin: a draft with neither key stored reads exactly as it did before the setting existed. It was
 * written and run against the engine before the change, and has not been edited since.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { autopilotThresholdOf } from "../../shared/hosted/draftMath";

test("no key stored: a live draft's first miss, a slow draft never, a draft that skips never (as before the setting)", () => {
  // Live: every clock a live draft may run, 15 seconds to 15 minutes.
  for (const clock of [15, 60, 90, 120, 900]) {
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock }), 1, `live ${clock}s, no row options`);
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, poolFilter: { kind: "universe" } }), 1, `live ${clock}s, no options bag`);
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, poolFilter: { kind: "universe", options: {} } }), 1, `live ${clock}s, empty options`);
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, poolFilter: { options: { order: "linear", reversalRound: 5, equalRosters: true } } }), 1, `live ${clock}s, other options`);
  }
  // Slow: anything over 15 minutes.
  for (const clock of [901, 1800, 3600, 8 * 3600, 48 * 3600]) {
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock }), null, `slow ${clock}s, no row options`);
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, poolFilter: { kind: "universe", options: {} } }), null, `slow ${clock}s, empty options`);
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, poolFilter: { options: { pauseDays: [0, 6], roundClocks: [{ throughRound: 2, seconds: 12 * 3600 }] } } }), null, `slow ${clock}s, other options`);
  }
  // Skip the Pick When the Clock Expires: never, live or slow.
  for (const clock of [60, 900, 3600]) {
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, poolFilter: { options: { skipOnExpiry: true } } }), null, `skip ${clock}s`);
    assert.equal(autopilotThresholdOf({ pickClockSeconds: clock, options: { skipOnExpiry: true } }), null, `skip ${clock}s, bare options`);
  }
  // The count a room or a football draft stores still wins, with or without Skip.
  assert.equal(autopilotThresholdOf({ pickClockSeconds: 60, poolFilter: { options: { autopilotAfterMisses: 2 } } }), 2);
  assert.equal(autopilotThresholdOf({ pickClockSeconds: 3600, poolFilter: { options: { autopilotAfterMisses: 10 } } }), 10);
  assert.equal(autopilotThresholdOf({ pickClockSeconds: 3600, poolFilter: { options: { autopilotAfterMisses: 2, skipOnExpiry: true } } }), 2);
  // An unset or missing clock reads as live, as it always has.
  assert.equal(autopilotThresholdOf({ pickClockSeconds: null }), 1);
  assert.equal(autopilotThresholdOf({ pickClockSeconds: undefined }), 1);
});
