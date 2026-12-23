import { test } from "node:test";
import assert from "node:assert/strict";
import { panelShift } from "./usePopover";

test("a panel inside the window stays where it is", () => {
  assert.equal(panelShift(51, 651, 768), 0);
  assert.equal(panelShift(16, 752, 768), 0);
});

test("a panel past the right edge slides left to 16px inside", () => {
  assert.equal(panelShift(588, 808, 800), -24);
});

test("a panel past the left edge slides right to 16px inside", () => {
  assert.equal(panelShift(-273, 327, 768), 289);
});

test("a panel wider than the window keeps its left edge in view", () => {
  assert.equal(panelShift(100, 700, 500), -84);
});
