import { test } from "node:test";
import assert from "node:assert/strict";
import { practiceRankByOptions, practiceRanksFor } from "./draftRankBy";

const pool = [
  { id: "a", adp: 3.4, consensusRank: 1 },
  { id: "b", adp: 1.2, consensusRank: 5 },
  { id: "c", adp: 2.9, consensusRank: null },
];

test("practiceRanksFor: whole places over the pool, a player a ranking leaves out has none", () => {
  assert.deepEqual([...practiceRanksFor("adp", pool)!], [["b", 1], ["c", 2], ["a", 3]]);
  assert.deepEqual([...practiceRanksFor("season_long", pool)!], [["a", 1], ["b", 2]]);
  assert.deepEqual([...practiceRanksFor("board:x", pool, { mine: new Map([["c", 40], ["a", 12], ["zz", 1]]) })!], [["a", 1], ["c", 2]]);
  assert.equal(practiceRanksFor("board:x", pool), null, "a board still loading has no ranks yet");
});

test("practiceRanksFor: a site's ADP, the dynasty and staff boards, and the projected dollars (most first)", () => {
  const siteAdp = new Map([["NFBC", new Map([["a", 2.5], ["c", 9.1], ["zz", 1]])]]);
  assert.deepEqual([...practiceRanksFor("adp:NFBC", pool, { siteAdp })!], [["a", 1], ["c", 2]]);
  assert.equal(practiceRanksFor("adp:Fantasy Baseball Leagues", pool, { siteAdp }), null, "not loaded yet");
  assert.deepEqual([...practiceRanksFor("dynasty", pool, { dynasty: new Map([["b", 3], ["a", 8]]) })!], [["b", 1], ["a", 2]]);
  assert.deepEqual([...practiceRanksFor("staff", pool, { staff: new Map([["c", 1]]) })!], [["c", 1]]);
  assert.deepEqual([...practiceRanksFor("frank", pool, { frank: new Map([["a", 12], ["b", 30], ["c", 5]]) })!], [["b", 1], ["a", 2], ["c", 3]]);
});
