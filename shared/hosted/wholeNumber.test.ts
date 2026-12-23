import { test } from "node:test";
import assert from "node:assert/strict";
import { wholeNumberProblem } from "./wholeNumber";

test("wholeNumberProblem: a whole number in range passes, anything else is refused in words with the range", () => {
  assert.equal(wholeNumberProblem("FAAB Budget", 100, 0, 10000, "dollars"), null);
  assert.equal(wholeNumberProblem("FAAB Budget", 0, 0, 10000, "dollars"), null);
  assert.equal(wholeNumberProblem("FAAB Budget", 10000, 0, 10000, "dollars"), null);
  assert.equal(wholeNumberProblem("FAAB Budget", 1.5, 0, 10000, "dollars"), "FAAB Budget must be a whole number of dollars from 0 to 10,000.");
  assert.equal(wholeNumberProblem("FAAB Budget", 10001, 0, 10000, "dollars"), "FAAB Budget must be a whole number of dollars from 0 to 10,000.");
  assert.equal(wholeNumberProblem("Rounds", -1, 1, 60), "Rounds must be a whole number from 1 to 60.");
  assert.equal(wholeNumberProblem("Rounds", NaN, 1, 60), "Rounds must be a whole number from 1 to 60.");
});

test("wholeNumberProblem: a missing value passes; a numeric string does not", () => {
  assert.equal(wholeNumberProblem("Rounds", null, 1, 60), null);
  assert.equal(wholeNumberProblem("Rounds", undefined, 1, 60), null);
  assert.equal(wholeNumberProblem("Rounds", "5", 1, 60), "Rounds must be a whole number from 1 to 60.");
});
