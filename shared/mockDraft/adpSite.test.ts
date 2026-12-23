import { test } from "node:test";
import assert from "node:assert/strict";
import { adpSiteOptions, withSiteAdp, type AdpSiteBoard } from "./adpSite";
import type { PoolPlayer } from "./types";

const player = (id: string, adp: number | null): PoolPlayer =>
  ({ id, name: id, position: "OF", positions: ["OF"], team: "SEA", bye: null, adp, adpStdev: null, consensusRank: 40, marketRank: null });
const board: AdpSiteBoard = {
  asOf: { NFBC: "2026-12-03T00:00:00.000Z", Fantrax: "2026-12-03T00:00:00.000Z" },
  players: [{ playerId: "a", bySite: { NFBC: 3.5, Fantrax: 9 } }, { playerId: "b", bySite: { Fantrax: 12 } }],
};

test("offers only the sites that count today and list someone", () => {
  assert.deepEqual(adpSiteOptions(board), ["NFBC", "Fantrax"]);
  assert.deepEqual(adpSiteOptions({ ...board, asOf: { NFBC: board.asOf.NFBC, CBS: board.asOf.NFBC } }), ["NFBC"]);
  assert.deepEqual(adpSiteOptions(null), []);
});

test("prices the pool off one site alone, leaving a player it does not list without an ADP", () => {
  const pool = [player("a", 91.2), player("b", 40), player("c", 50)];
  assert.deepEqual(withSiteAdp(pool, board, "NFBC").map((p) => p.adp), [3.5, null, null]);
  assert.deepEqual(withSiteAdp(pool, board, "Fantrax").map((p) => p.adp), [9, 12, null]);
  assert.deepEqual(pool.map((p) => p.adp), [91.2, 40, 50]);
});
