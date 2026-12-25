import { test } from "node:test";
import assert from "node:assert/strict";
import { boardValueRead } from "./seasonValueRead";

test("boardValueRead: the read picked, or Gross on a points or Playoff Draft board", () => {
  assert.equal(boardValueRead("rate", { points: false, playoffDraft: false }), "rate");
  assert.equal(boardValueRead("net", { points: true, playoffDraft: false }), "gross");
  assert.equal(boardValueRead("rate", { points: false, playoffDraft: true }), "gross");
});
