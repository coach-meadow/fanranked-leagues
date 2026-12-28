import { test } from "node:test";
import assert from "node:assert/strict";
import { commishModeLine, commishModeShown } from "./commishMode";

test("the switch shows where it does something, and everywhere once it is on", () => {
  assert.deepEqual([commishModeShown(false, "team"), commishModeShown(false, "picks"), commishModeShown(false, "other"), commishModeShown(true, "other")], [true, true, false, true]);
});

test("its line says whose team is being edited, or that it is view only", () => {
  const hens = { name: "Mud Hens", mine: false }, own = { name: "Aces", mine: true };
  assert.equal(commishModeLine(false, "team", hens), "Mud Hens is view only");
  assert.equal(commishModeLine(true, "team", hens), "Editing Mud Hens");
  assert.equal(commishModeLine(false, "team", own), null);
  assert.equal(commishModeLine(true, "team", own), "Editing your team");
  assert.equal(commishModeLine(true, "picks", null), "Choose a pick to change its owner");
  assert.equal(commishModeLine(true, "other", null), null);
});
