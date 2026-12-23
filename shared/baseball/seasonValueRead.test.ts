import { test } from "node:test";
import assert from "node:assert/strict";
import { boardValueRead, seasonValueRead } from "./seasonValueRead";

test("boardValueRead: the read picked, or Gross on a points or Playoff Draft board", () => {
  assert.equal(boardValueRead("rate", { points: false, playoffDraft: false }), "rate");
  assert.equal(boardValueRead("net", { points: true, playoffDraft: false }), "gross");
  assert.equal(boardValueRead("rate", { points: false, playoffDraft: true }), "gross");
});

test("seasonValueRead: each read's rank and dollars, Gross where the view has none", () => {
  const v = { rank: 4, dollars: 30, rate: 33, rateRank: 2, net: 31, netRank: 3 };
  assert.deepEqual(seasonValueRead(v, "rate"), { rank: 2, overall: null, dollars: 33 });
  assert.deepEqual(seasonValueRead(v, "gross"), { rank: 4, overall: null, dollars: 30 });
  assert.deepEqual(seasonValueRead(null, "net"), { rank: null, overall: null, dollars: null });
});
