import test from "node:test";
import assert from "node:assert/strict";
import { longBallUnit, longBallUnitWords } from "./longBallUnit";

test("longBallUnit: feet at 1 point per foot (or no weight set), points at any other weight", () => {
  assert.equal(longBallUnit({ weights: { HR_DIST: 1 } }), "ft");
  assert.equal(longBallUnit({ weights: {} }), "ft");
  assert.equal(longBallUnit(null), "ft");
  assert.equal(longBallUnit({ weights: { HR_DIST: 0.5 } }), "pts");
  assert.equal(longBallUnit({ weights: { HR_DIST: 2 } }), "pts");
  assert.equal(longBallUnit({ weights: { HR_DIST: 0 } }), "pts");
});

test("longBallUnitWords: Title Case labels for each unit; a payload without a unit reads as feet", () => {
  assert.deepEqual(longBallUnitWords("ft"), { short: "ft", word: "feet", title: "Feet", abbr: "Ft" });
  assert.deepEqual(longBallUnitWords("pts"), { short: "pts", word: "points", title: "Points", abbr: "Pts" });
  assert.equal(longBallUnitWords(undefined).title, "Feet");
});
