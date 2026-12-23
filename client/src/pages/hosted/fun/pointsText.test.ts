import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePoints, isPartialPoints } from "./pointsText";

test("parsePoints: commits whole numbers only, so a leading minus survives typing", () => {
  assert.equal(parsePoints("-"), null);
  assert.equal(parsePoints(""), null);
  assert.equal(parsePoints("-."), null);
  assert.equal(parsePoints("-1"), -1);
  assert.equal(parsePoints("-0.5"), -0.5);
  assert.equal(parsePoints("1."), 1);
  assert.equal(parsePoints(".5"), 0.5);
  assert.equal(parsePoints(" 2 "), 2);
  assert.equal(parsePoints("1e3"), null);
  assert.equal(parsePoints("abc"), null);
  assert.equal(parsePoints("--1"), null);
});

test("isPartialPoints: text on its way to a number stays in the box", () => {
  for (const t of ["", "-", "-.", "-0.", "1.", "12.25"]) assert.equal(isPartialPoints(t), true, t);
  for (const t of ["a", "1-", "--", "1.2.3", "1e"]) assert.equal(isPartialPoints(t), false, t);
});
