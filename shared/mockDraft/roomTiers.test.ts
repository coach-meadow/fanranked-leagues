/**
 * The league room's tier adapter (roomTiers.ts): a hosted pool row as the room's player, each chip's tier view, and the
 * per-board book that works each view out once.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { livePoolPlayer, roomTierBook, roomTierView } from "./roomTiers";

test("a pool row as the room's player: the board rank is both its adp and consensus rank; the market's ADP rides apart", () => {
  assert.deepEqual(livePoolPlayer({ id: "p1", rank: 4, name: "Witt", team: "KC", positions: ["SS", "3B"], posOverride: true, onIl: true, age: 26.4, adp: 3.2 }, "UTIL"), {
    id: "p1", name: "Witt", position: "SS", positions: ["SS", "3B"], posOverride: true, team: "KC", bye: null, adp: 4, adpStdev: null, consensusRank: 4, marketRank: null,
    onIl: true, prospect: false, age: 26.4, marketAdp: 3.2,
  });
  const bare = livePoolPlayer({ id: "pass:3", name: "Pick Passed", positions: [], rank: null }, "UTIL");
  assert.deepEqual([bare.position, bare.adp, bare.consensusRank, "age" in bare, "marketAdp" in bare], ["UTIL", null, null, false, false]);
});

test("a pool row's club (where a player no MLB club holds plays) rides onto the room's player; no field without one", () => {
  assert.equal(livePoolPlayer({ id: "c1", rank: 900, name: "College Bat", team: "FA", positions: ["SS"], club: "Vanderbilt" }, "UTIL").club, "Vanderbilt");
  assert.equal("club" in livePoolPlayer({ id: "p1", rank: 4, name: "Witt", team: "KC", positions: ["SS"] }, "UTIL"), false);
  assert.equal("club" in livePoolPlayer({ id: "p2", rank: 5, name: "Free Agent", team: "FA", positions: ["OF"], club: null }, "UTIL"), false);
});

test("chip views: ALL tiers the whole pool; a baseball chip every player eligible there, a football chip his one position", () => {
  const rows = [
    { id: "a", rank: 1, name: "A", positions: ["2B", "SS"] },
    { id: "b", rank: 2, name: "B", positions: ["SS"] },
    { id: "c", rank: 3, name: "C", positions: ["SP"] },
  ];
  const state = { pool: rows.map((r) => livePoolPlayer(r, "UTIL")), available: ["a", "b", "c"] };
  assert.deepEqual(roomTierView(state, "ALL", "baseball").map((t) => t.player.id), ["a", "b", "c"]);
  assert.deepEqual(roomTierView(state, "SS", "baseball").map((t) => t.player.id), ["a", "b"], "a 2B/SS is tiered under SS too");
  assert.deepEqual(roomTierView(state, "SS", "football").map((t) => t.player.id), ["b"], "one position only");
  const book = roomTierBook(state, "baseball");
  assert.equal(book("SS"), book("SS"), "each view kept once worked out");
  assert.deepEqual([...book("SS")], [["a", 1], ["b", 1]]);
});
