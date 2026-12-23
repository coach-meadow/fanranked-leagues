/**
 * Start over on Basics opens a blank setup, and the red box never opens on a setup nobody has typed in
 * (W024): the league name problem stays filed but waits until its box was left once. Start over resets the name boxes
 * and remounts Basics, so neither the box left before nor a type ask left open there (W043) carries over.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState, shownProblems, untouchedNameBoxes, wizardProblems } from "./wizardState";

const TODAY = "2026-10-06";

test("untouched name boxes show no problem on a blank setup, and a box left once does", () => {
  const fresh = initialState(2027, TODAY);
  const basics = wizardProblems(fresh, { today: TODAY }).filter((p) => p.step === "basics");
  assert.deepEqual(basics.map((p) => p.message), ["League name needs at least 2 characters."], "the blank setup still files its name problem");
  assert.deepEqual(shownProblems(basics, untouchedNameBoxes(), fresh), []);
  assert.equal(shownProblems(basics, { focused: null, left: new Set(["name"]) }, fresh).length, 1);
  assert.notEqual(untouchedNameBoxes().left, untouchedNameBoxes().left, "each call gives its own set");
});
