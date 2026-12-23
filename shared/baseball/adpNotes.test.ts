import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAdpNotes } from "./adpNotes";

test("parseAdpNotes: NFBC notes carry the range, window and draft count", () => {
  assert.deepEqual(parseAdpNotes("ADP: 1.45 (1-3) [2026-10-05 to 2026-11-03] picks 11"), { adp: 1.45, min: 1, max: 3, picks: 11 });
});

test("parseAdpNotes: older NFBC rows have no draft count, CBS rows may carry Hi/Lo, ESPN only the average", () => {
  assert.deepEqual(parseAdpNotes("ADP: 1.32 (1-3) [2026-03-23 to 2026-03-29]"), { adp: 1.32, min: 1, max: 3, picks: null });
  assert.deepEqual(parseAdpNotes("ADP: 41.5 (30-58)"), { adp: 41.5, min: 30, max: 58, picks: null });
  assert.deepEqual(parseAdpNotes("ADP: 100.0"), { adp: 100, min: null, max: null, picks: null });
});

test("parseAdpNotes: no ADP, no reading", () => {
  assert.equal(parseAdpNotes(null), null);
  assert.equal(parseAdpNotes("Tier 3"), null);
});
