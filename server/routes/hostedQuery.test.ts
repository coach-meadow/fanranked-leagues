import { test } from "node:test";
import assert from "node:assert/strict";
import { queryDay, queryLimit } from "./hostedQuery";

test("queryLimit: a bad, missing, zero or negative limit takes the default; a big one is held to the most", () => {
  assert.equal(queryLimit(undefined, 100, 300), 100);
  assert.equal(queryLimit("abc", 100, 300), 100);
  assert.equal(queryLimit("-5", 100, 300), 100);
  assert.equal(queryLimit("0", 100, 300), 100);
  assert.equal(queryLimit("2.5", 100, 300), 100);
  assert.equal(queryLimit(["5", "6"], 100, 300), 100);
  assert.equal(queryLimit("25", 100, 300), 25);
  assert.equal(queryLimit("9999", 100, 300), 300);
});

test("queryDay: only a real YYYY-MM-DD day passes", () => {
  assert.equal(queryDay("2026-04-01", "x"), "2026-04-01");
  assert.equal(queryDay("2026-02-30", "x"), "x");
  assert.equal(queryDay("april", "x"), "x");
  assert.equal(queryDay("2026-04-01'; drop", "x"), "x");
  assert.equal(queryDay(undefined, "x"), "x");
});
