/**
 * The per-request board steps moved out of GET /fun/available answer exactly what the route's inline
 * code did: each test runs the old expression (copied here verbatim from hostedFun.routes.ts before the move) and the
 * helper on the same board, and compares the JSON, key order included.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leagueBoardRows, boardMatches, boardAnswerBase, boardPageRows, boardPageSched, boardLeaguePool, boardRange, type PlayersBoard } from "./playersBoard";
import { parseBoardQuery, queryBoard, searchBoards, schedFor } from "./playersQuery";

const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, team: "NYY", positions: ["OF"], rank: Number(id.slice(1)), dollars: 30 - Number(id.slice(1)), lv: { mlb: true, minors: false, il: false }, inLeaguePool: true, ...extra,
});
const hitters: PlayersBoard = {
  field: true, slotCats: ["R", "HR"], categories: ["R", "HR", "ERA"], capabilities: ["range:l30", "g7"], rangeMeta: { range: "season" }, window7: { from: "2026-07-11", to: "2026-07-17" },
  teamSched7: { NYY: [{ date: "2026-07-11", games: 1 }], BOS: [{ date: "2026-07-11", games: 0 }] }, fieldTeams: ["BOS", "NYY"], statsSeason: 2026,
  rows: [row("h1", "Aaron Judge"), row("h2", "Juan Soto", { team: "BOS" }), row("h3", "Cody Bellinger", { inLeaguePool: false }), row("h4", "Ben Rice", { inLeaguePool: false }), row("h5", "Jasson Dominguez")],
};
const pitchers: PlayersBoard = { ...hitters, slotCats: ["ERA"], probablesThrough: "2026-07-15", teamSched7: { TOR: [{ date: "2026-07-11", games: 1 }] }, rows: [row("p1", "Kevin Gausman", { team: "TOR" }), row("p2", "Juan Soriano")] };

const rosteredAny = new Set(["h2", "h4"]);
const ownerOf = new Map([["h2", "Bat Flip Bros"], ["h4", "Northside Nine"]]);
const touched = new Set(["h2", "h4"]);
const lay = (r: any) => ({ owner: ownerOf.get(r.id) ?? null, addable: false, waiversUntil: null, claimRunsAt: null, injuryTag: null });

// The route's inline overlay before the move.
const oldOverlay = (rows0: any[]) => rows0
  .filter((r) => r.inLeaguePool !== false || rosteredAny.has(r.id))
  .map((r) => (touched.has(r.id) ? { ...r, owner: ownerOf.get(r.id) ?? null, addable: false, waiversUntil: null, claimRunsAt: null, injuryTag: null } : r));
const newOverlay = (rows0: any[]) => leagueBoardRows(rows0, rosteredAny, touched, lay);
const ctx = { watched: new Set<string>(), caps: new Set(hitters.capabilities), today: "2026-07-11" };

test("leagueBoardRows: the old overlay's rows, an out-of-pool free agent dropped and a held one kept", () => {
  assert.equal(JSON.stringify(newOverlay(hitters.rows)), JSON.stringify(oldOverlay(hitters.rows)));
  assert.deepEqual(newOverlay(hitters.rows).map((r) => r.id), ["h1", "h2", "h4", "h5"]);
  assert.equal("owner" in hitters.rows[1], false, "the cached board is not changed");
});

test("boardMatches: the old board, search and id branches", async () => {
  for (const query of [{ slot: "H", show: "all", page: "1", pageSize: "2" }, { slot: "H", show: "team" }, { slot: "H", q: "juan" }, { slot: "H", id: "p1" }, { slot: "P", id: "h5" }]) {
    const bq = parseBoardQuery(query);
    const board = bq.slot === "H" ? hitters : pitchers;
    const other = bq.slot === "H" ? pitchers : hitters;
    let old: any;
    if (bq.id) {
      const both = [board, other];
      const hit = both.map((b, i) => ({ b, r: b.rows.find((x: any) => x.id === bq.id), kind: i === 0 ? bq.slot : bq.slot === "H" ? "P" : "H" })).find((x) => x.r);
      old = { total: hit ? 1 : 0, players: hit ? oldOverlay([hit.r]).map((r) => ({ ...r, kind: hit.kind })) : [], page: 1, pages: 1, poolCounts: null };
    } else if (bq.q) {
      const boards = [{ slot: bq.slot, rows: oldOverlay(board.rows) }, { slot: (bq.slot === "H" ? "P" : "H") as "H" | "P", rows: oldOverlay(other.rows) }];
      old = searchBoards(boards, bq, ctx);
    } else {
      old = queryBoard(oldOverlay(board.rows), bq, ctx);
    }
    const now = await boardMatches(board, async () => other, newOverlay, bq, ctx);
    assert.equal(JSON.stringify(now), JSON.stringify(old), JSON.stringify(query));
  }
});

test("boardAnswerBase, boardPageRows and boardPageSched: the old answer's fields, key order included", async () => {
  for (const query of [{ slot: "H", show: "all" }, { slot: "P", show: "team", countOnly: "1" }, { slot: "H", q: "kevin" }]) {
    const bq = parseBoardQuery(query);
    const board = bq.slot === "H" ? hitters : pitchers;
    const other = bq.slot === "H" ? pitchers : hitters;
    const result = await boardMatches(board, async () => other, newOverlay, bq, ctx);
    const oldBase = {
      kind: "dynasty", fieldPending: false, slot: bq.slot, slotCats: board.slotCats, scope: bq.show === "all" || bq.show === "team" || bq.show === "watch" ? "all" : "fa", show: bq.show, pool: bq.level,
      total: result.total, matched: result.total, page: result.page, pages: result.pages, pageSize: bq.pageSize, poolCounts: result.poolCounts,
      capabilities: board.capabilities, rangeMeta: board.rangeMeta, window7: board.window7, ...(board.probablesThrough !== undefined ? { probablesThrough: board.probablesThrough } : {}),
    };
    assert.equal(JSON.stringify(boardAnswerBase("dynasty", board, bq, result)), JSON.stringify(oldBase));
    const locked = new Set(["h1"]);
    const oldPlayers = result.players.map(({ lv: _lv, inLeaguePool: _inLeaguePool, ...r }: any) => ({ ...r, owner: r.owner ?? null, waiversUntil: r.waiversUntil ?? null, claimRunsAt: r.claimRunsAt ?? null, ...{ injuryTag: r.injuryTag ?? null }, locked: locked.has(r.id) }));
    const players = boardPageRows(result.players, (r) => ({ ...{ injuryTag: r.injuryTag ?? null }, locked: locked.has(r.id) }));
    assert.equal(JSON.stringify(players), JSON.stringify(oldPlayers));
    const schedAll = bq.q || bq.id ? { ...other.teamSched7, ...board.teamSched7 } : board.teamSched7;
    assert.equal(JSON.stringify(await boardPageSched(board, async () => other, bq, players)), JSON.stringify(schedFor(schedAll, players)));
  }
});

test("boardLeaguePool: no chip for all of MLB, the league's pool otherwise", () => {
  assert.equal(boardLeaguePool({}), null);
  const al = boardLeaguePool({ pool: { mode: "al", crossLeague: "keep", graceDays: 14 } });
  assert.equal(al?.mode, "al");
  assert.ok(al?.short, "AL only has a chip");
  assert.equal(al?.teams?.includes("NYY"), true);
});

test("boardRange: Projected and the stat ranges as the board reads them; anything else builds the season board", () => {
  assert.equal(boardRange("proj"), "proj");
  assert.equal(boardRange("l30"), "l30");
  assert.equal(boardRange("L14"), "l14", "parseRange reads the range case-blind, so the cache key does too");
  assert.equal(boardRange("season"), "season");
  for (const junk of ["PROJ", "post", "l99", "x".repeat(200), "", undefined]) assert.equal(boardRange(junk), "season", `${String(junk).slice(0, 10)} is the season board`);
});
