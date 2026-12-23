import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_OPEN, DEFAULT_PANELS, parsePanels, serializePanels } from "./roomPanels";

test("panels: unreadable storage takes the default; only changes from the default round-trip", () => {
  assert.deepEqual(parsePanels(null), DEFAULT_PANELS);
  assert.deepEqual(parsePanels("{not json"), DEFAULT_PANELS);
  assert.deepEqual(parsePanels('{"meter":"yes","bogus":true}'), DEFAULT_PANELS);
  const s = { ...DEFAULT_PANELS, impact: true, queue: true };
  assert.equal(serializePanels(s), '{"impact":true,"queue":true}');
  assert.deepEqual(parsePanels(serializePanels(s)), s);
});

test("panels: the Draft Board drawer starts closed, and opening it sticks", () => {
  // Picks under 1440px wide (picksSm) starts as its one line too, so My Team and the Queue keep the short column.
  assert.deepEqual(DEFAULT_PANELS, { ...ALL_OPEN, drawer: true, picksSm: true });
  // Storage written before Oct 28 2026 held only collapsed keys, so a drawer
  // left open there reads as closed now.
  assert.equal(parsePanels('{"pop":true}').drawer, true);
  const opened = { ...DEFAULT_PANELS, drawer: false };
  assert.equal(serializePanels(opened), '{"drawer":false}');
  assert.equal(parsePanels(serializePanels(opened)).drawer, false);
  assert.equal(serializePanels(DEFAULT_PANELS), "{}");
});
