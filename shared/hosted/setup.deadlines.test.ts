/**
 * The roster deadline cards (W015, W037): the wizard offers three, and each card's `moves` is the one statement of
 * when a pickup lands, which the card's description ends with.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROSTER_DEADLINES, rosterDeadlineSections } from "./setup";

test("three roster deadline cards; Once per scoring period stays a League Settings choice", () => {
  assert.deepEqual(ROSTER_DEADLINES.map((d) => d.key), ["daily_today", "daily_tomorrow", "weekly"]);
  assert.deepEqual(ROSTER_DEADLINES.map((d) => rosterDeadlineSections(d.key).lineups.cadence), ["daily", "daily", "weekly"]);
});

test("each card's description ends with when a pickup lands, word for word as before", () => {
  for (const d of ROSTER_DEADLINES) assert.ok(d.desc.endsWith(` ${d.moves}`), d.key);
});
