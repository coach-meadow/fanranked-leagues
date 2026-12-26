import { test } from "node:test";
import assert from "node:assert/strict";
import type { PoolPlayer } from "./types";
import { applyAdpSource, adpSourceOptions, marketRankAmongPool, rescaleAdp, type FanrankedAdpBoard } from "./adpSource";

const mk = (id: string, adp: number | null, consensusRank: number | null, marketRank: number | null = null): PoolPlayer => ({
  id, name: id, position: "RB", team: null, bye: null, adp, adpStdev: 3, consensusRank, marketRank,
});

const POOL: PoolPlayer[] = [mk("a", 1.5, 2), mk("b", 4, 1), mk("c", null, 3), mk("d", 9, null)];

const PUBLISHED: FanrankedAdpBoard = {
  mode: "redraft", published: true, humanDrafts: 40, neededDrafts: 25, windowDays: 14,
  values: [{ playerId: "b", adp: 2, timesDrafted: 12 }, { playerId: "c", adp: 7, timesDrafted: 5 }],
};

test("fanranked, unpublished or absent: the pool is returned untouched (today's board)", () => {
  assert.equal(applyAdpSource(POOL, "fanranked", { teams: 12, fanranked: { ...PUBLISHED, published: false } }), POOL);
  assert.equal(applyAdpSource(POOL, undefined, { teams: 12 }), POOL);
});

test("fanranked, published: matched players take the Fantasy Baseball Leagues number rescaled to the room; others keep the feed", () => {
  const out = applyAdpSource(POOL, "fanranked", { teams: 10, fanranked: PUBLISHED });
  const by = new Map(out.map((p) => [p.id, p]));
  assert.equal(by.get("a")!.adp, 1.5);
  assert.equal(by.get("b")!.adp, rescaleAdp(2, 10));
  assert.equal(by.get("c")!.adp, rescaleAdp(7, 10));
  assert.equal(by.get("d")!.adp, 9);
  // stdev untouched, inputs not mutated
  assert.equal(by.get("b")!.adpStdev, 3);
  assert.equal(POOL[1].adp, 4);
});

test("rescaleAdp: 12-team scale back to the room (pick 13 in 12 teams = pick 9 in 8)", () => {
  assert.equal(rescaleAdp(13, 12), 13);
  assert.equal(rescaleAdp(13, 8), 9);
  assert.equal(rescaleAdp(1, 14), 1);
  assert.equal(rescaleAdp(25, 14), 29);
});

test("ffc: the feed as-is", () => {
  assert.equal(applyAdpSource(POOL, "ffc", { teams: 12, fanranked: PUBLISHED }), POOL);
});

test("market with rows (redraft): rank among the pool by value; unlisted players get null", () => {
  const market = [
    { playerId: "zzz-not-in-pool", value: 9999, rank: 1 },
    { playerId: "c", value: 800, rank: 5 },
    { playerId: "a", value: 700, rank: 6 },
    { playerId: "b", value: 100, rank: 60 },
  ];
  assert.deepEqual([...marketRankAmongPool(POOL, market).entries()], [["c", 1], ["a", 2], ["b", 3]]);
  const out = applyAdpSource(POOL, "market", { teams: 12, market });
  assert.deepEqual(out.map((p) => [p.id, p.adp]), [["a", 2], ["b", 3], ["c", 1], ["d", null]]);
});

test("market without rows (startup): adp = the pool's own marketRank", () => {
  const startup = [mk("x", null, 4, 2), mk("pick:2027-1", null, null, 1), mk("y", null, 1, null)];
  const out = applyAdpSource(startup, "market", { teams: 12 });
  assert.deepEqual(out.map((p) => [p.id, p.adp]), [["x", 2], ["pick:2027-1", 1], ["y", null]]);
});

test("consensus (baseball): adp = consensusRank, else the player's pool ADP", () => {
  const out = applyAdpSource(POOL, "consensus", { teams: 12 });
  // d has no consensus rank (dropped by end-of-season lists): keeps ADP 9.
  assert.deepEqual(out.map((p) => [p.id, p.adp]), [["a", 2], ["b", 1], ["c", 3], ["d", 9]]);
  const none = applyAdpSource([mk("e", null, null)], "consensus", { teams: 12 });
  assert.equal(none[0].adp, null);
});

test("adpSourceOptions per page: default first, rookie has none to pick", () => {
  assert.deepEqual(adpSourceOptions("football", "redraft"), ["fanranked", "ffc", "market"]);
  assert.deepEqual(adpSourceOptions("football", "startup"), ["fanranked", "market"]);
  assert.deepEqual(adpSourceOptions("football", "rookie"), ["fanranked"]);
  assert.deepEqual(adpSourceOptions("baseball", "redraft"), ["fanranked", "consensus"]);
});

test("frank: The projected value rank is the price, never offered as a choice", () => {
  const dollars = new Map(POOL.map((p, i) => [p.id, i]));
  const out = applyAdpSource(POOL, "frank", { teams: 12, frankDollars: dollars });
  // The last pool player has the most dollars, so he is #1.
  assert.equal(out[POOL.length - 1].adp, 1);
  assert.ok(out.every((p) => p.consensusRank === null && p.adpStdev === null));
  assert.ok(!adpSourceOptions("baseball", "redraft").includes("frank"));
});
