/**
 * The points editor's count against the stats a points league may list: the status line and the full
 * state live with MAX_WEIGHT_ENTRIES, and the settings check refuses a longer list in the same words.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_WEIGHT_ENTRIES, weightsFull, weightsStatusLine } from "./scoringFormats";
import { sectionProblem } from "./settingsValidation";

const listOf = (n: number, scored: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`S${i}`, i < scored ? 1 : 0]));

test("weightsStatusLine counts the stats that score and the stats listed against the limit", () => {
  assert.equal(weightsStatusLine({ HR: 4, R: 1, K_B: 0 }), `2 stats score points. 3 of ${MAX_WEIGHT_ENTRIES} listed.`);
  assert.equal(weightsStatusLine({ HR: 4 }), `1 stat scores points. 1 of ${MAX_WEIGHT_ENTRIES} listed.`);
  assert.equal(weightsStatusLine(null), `0 stats score points. 0 of ${MAX_WEIGHT_ENTRIES} listed.`);
  assert.equal(weightsFull({ HR: 4, R: 1, K_B: 0 }), false);
});

test("at the limit the list is full, and the line says how to add another", () => {
  const full = listOf(MAX_WEIGHT_ENTRIES, 30);
  assert.equal(weightsFull(full), true);
  assert.equal(weightsStatusLine(full), `30 stats score points. ${MAX_WEIGHT_ENTRIES} of ${MAX_WEIGHT_ENTRIES} listed. Remove a stat worth 0 to add another.`);
  assert.equal(weightsFull(listOf(MAX_WEIGHT_ENTRIES - 1, 1)), false);
});

test("the settings check refuses a longer list in words, counting the stats worth 0", () => {
  assert.equal(sectionProblem("scoring", { format: "points", weights: listOf(MAX_WEIGHT_ENTRIES, 1) }), null);
  assert.equal(sectionProblem("scoring", { format: "points", weights: listOf(MAX_WEIGHT_ENTRIES + 1, 1) }), `Points can count up to ${MAX_WEIGHT_ENTRIES} stats. This league lists ${MAX_WEIGHT_ENTRIES + 1}, counting stats worth 0.`);
});
