import { test } from "node:test";
import assert from "node:assert/strict";
import { livePicks, clampGroupMax } from "./groupPicks";

test("livePicks: ticks on claims that resolved drop out", () => {
  assert.deepEqual(livePicks(["a", "b", "c"], ["c", "a", "d"]), ["a", "c"]);
  assert.deepEqual(livePicks(["a", "b"], []), []);
  assert.deepEqual(livePicks([], ["a"]), []);
});

test("clampGroupMax: stays inside the group's size", () => {
  assert.equal(clampGroupMax("3", 3), "2");
  assert.equal(clampGroupMax("1", 2), "1");
  assert.equal(clampGroupMax("2", 5), "2");
  assert.equal(clampGroupMax("x", 4), "1");
  assert.equal(clampGroupMax("2", 1), "1");
});
