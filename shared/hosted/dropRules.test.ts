import { test } from "node:test";
import assert from "node:assert/strict";
import { DROP_GATES, dropPreview, dropRefusal } from "./dropRules";
import { resolveWaiverSettings, nextDayAddAt } from "./waivers";
import { etDate } from "./etTime";

/** Friday Jul 10 2026, 6:30 PM ET. */
const NOW = Date.parse("2026-07-10T22:30:00Z");
const SAME_DAY = resolveWaiverSettings({}, "dynasty");
const NEXT_DAY = resolveWaiverSettings({ waivers: { addEffective: "next_day" } }, "dynasty");
const OPEN = { locked: false, effectiveAt: null };
const base = { gates: {}, guard: null, ws: SAME_DAY, week: OPEN, gameStarted: false, nowMs: NOW };

test("dropRefusal: the first gate that refuses, in the write's order, with its code", () => {
  assert.equal(dropRefusal({}), null);
  assert.equal(dropRefusal({ tier: null, closed: null }), null);
  assert.deepEqual(dropRefusal({ alone: "a", cantDrop: "c" }), { code: "cant_drop", message: "c" });
  assert.deepEqual(dropRefusal({ alone: "a", reserve: "r", closed: "b", tier: "t" }), { code: "not_allowed", message: "t" });
  assert.deepEqual(DROP_GATES.map(([g, c]) => `${g}:${c}`), ["tier:not_allowed", "closed:moves_closed", "cantDrop:cant_drop", "reserve:reserve_spot", "alone:drop_alone"]);
});

test("dropPreview: refused by any gate or the guard; otherwise now, tomorrow for a started game, or the day the league holds it to", () => {
  assert.deepEqual(dropPreview(base), { drop: true, effectiveOn: null });
  assert.deepEqual(dropPreview({ ...base, gates: { cantDrop: "no" } }), { drop: false, effectiveOn: null });
  assert.deepEqual(dropPreview({ ...base, guard: "rookies" }), { drop: false, effectiveOn: null });
  const tomorrow = etDate(nextDayAddAt(NOW));
  assert.equal(tomorrow, "2026-07-11");
  assert.deepEqual(dropPreview({ ...base, gameStarted: true }), { drop: true, effectiveOn: tomorrow });
  assert.deepEqual(dropPreview({ ...base, ws: NEXT_DAY }), { drop: true, effectiveOn: tomorrow });
  // A locked week holds it to the next week's start, game or no game.
  const monday = Date.parse("2026-07-13T04:05:00Z");
  assert.deepEqual(dropPreview({ ...base, week: { locked: true, effectiveAt: monday } }), { drop: true, effectiveOn: "2026-07-13" });
  assert.deepEqual(dropPreview({ ...base, gameStarted: true, week: { locked: true, effectiveAt: monday } }), { drop: true, effectiveOn: "2026-07-13" });
});
