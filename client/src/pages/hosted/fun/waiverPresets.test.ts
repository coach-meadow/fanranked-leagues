import { test } from "node:test";
import assert from "node:assert/strict";
import { presetFor, daysFor } from "./waiverPresets";

test("run days map to a preset in either order, anything else is custom", () => {
  assert.equal(presetFor([]), "daily");
  assert.equal(presetFor([5, 3, 1]), "mwf");
  assert.equal(presetFor([0, 6]), "weekend");
  assert.equal(presetFor([1, 2]), "custom");
  assert.deepEqual(daysFor("weekdays"), [1, 2, 3, 4, 5]);
  assert.equal(daysFor("custom"), null);
  assert.equal(daysFor("nope"), null);
});
