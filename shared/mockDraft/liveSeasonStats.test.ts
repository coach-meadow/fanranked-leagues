/**
 * The DraftMachine's 2026 Stats columns: each row's real line from the
 * last season, in the projected Stats view's stats, from the Player Values call's statsYtd (statsTable.ts
 * seasonLedgerBook). A player with no line that season is left out, so his cells read as a dash.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_HITTER_STATS, LIVE_PITCHER_STATS, liveSeasonStats } from "./liveRoom";
import { seasonLedgerBook } from "./statsTable";

test("liveSeasonStats: a hitter's and a pitcher's season lines in the Stats view's stats; no line, no entry", () => {
  const book = seasonLedgerBook({
    season: 2026,
    hitters: [{ playerId: "h1", statsYtd: { pa: 650, ab: 580, hits: 174, runs: 110, hr: 38, rbi: 101, sb: 22, bb: 62 } }],
    pitchers: [{ playerId: "p1", statsYtd: { ip: 190, so: 220, wins: 15, saves: 0, qs: 22, er: 60, bb: 45, h: 150 } }],
  });
  const out = liveSeasonStats([{ id: "h1", side: "H" }, { id: "p1", side: "P" }, { id: "rookie", side: "H" }], book);
  assert.deepEqual(Object.keys(out.get("h1") ?? {}), [...LIVE_HITTER_STATS]);
  assert.deepEqual(Object.keys(out.get("p1") ?? {}), [...LIVE_PITCHER_STATS]);
  assert.equal(out.get("h1")?.HR, 38);
  assert.equal(out.get("h1")?.PA, 650);
  assert.equal(out.get("h1")?.AVG, 174 / 580);
  assert.equal(out.get("p1")?.K_P, 220);
  assert.equal(out.get("p1")?.ERA, (27 * 60) / 570);
  assert.equal(out.has("rookie"), false, "no season line, no entry");
});

test("liveSeasonStats: a hitter row reads only the hitting line, so a pitcher-only line leaves him out", () => {
  const book = new Map([["two", { pitcher: { OUTS: 300, K_P: 100 } }]]);
  assert.equal(liveSeasonStats([{ id: "two", side: "H" }], book).has("two"), false);
  assert.equal(liveSeasonStats([{ id: "two", side: "P" }], book).has("two"), true);
});
