/**
 * Skip the Pick When the Clock Expires, as the live room reads it (DC2, Nov 22 2026; draftMath.ts pickSkipsOnExpiry):
 * the same rule as the engine's skipsOnExpiry. A first clock for a team with a manager skips; a pick already owed, an
 * open seat, a phantom team and a team on auto-draft are autopicked as in every draft.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickSkipsOnExpiry } from "./draftMath";

const draft = (options: Record<string, unknown>, currentPickNo: number | null = 5) => ({ currentPickNo, poolFilter: { options } });
const manned = { id: "f1", userId: "u1" };

test("DC2: a first clock for a team with a manager skips in a draft that skips", () => {
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true }), manned), true);
});

test("DC2: a draft that does not skip, or no pick on the clock, never skips", () => {
  assert.equal(pickSkipsOnExpiry(draft({}), manned), false);
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true }, null), manned), false);
  assert.equal(pickSkipsOnExpiry(null, manned), false);
});

test("DC2: an owed pick, an open seat, a phantom team and a team on auto-draft are autopicked", () => {
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true, owedPicks: [5] }), manned), false, "the owed pick's last clock");
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true, owedPicks: [2] }), manned), true, "another pick owed changes nothing");
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true }), { id: "f1", userId: null }), false, "an open seat");
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true }), null), false);
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true, phantoms: ["f1"] }), manned), false, "a phantom team");
  assert.equal(pickSkipsOnExpiry(draft({ skipOnExpiry: true, autoDraft: { f1: "chosen" } }), manned), false, "auto-draft");
});
