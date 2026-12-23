import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDynastyPoolRows, draftSeason, parseEta, toBoardPlayers, type DynastySourcePlayer } from "./dynastyPool";

function src(id: string, over: Partial<DynastySourcePlayer> = {}): DynastySourcePlayer {
  return {
    id, name: id.toUpperCase(), team: "NYY", positions: ["SS"], age: 24.36, isProspect: false,
    prospectEta: null, level: null, consensusRank: null, dynastyRank: null, seasonLongRank: null,
    rankRange: null, modeSourceCount: null, ...over,
  };
}

test("parseEta takes the first four-digit year", () => {
  assert.equal(parseEta("2027"), 2027);
  assert.equal(parseEta("2027-28"), 2027);
  assert.equal(parseEta("Late 2026"), 2026);
  assert.equal(parseEta("TBD"), null);
  assert.equal(parseEta(null), null);
});

test("startup: every ranked player, best first, capped; staff-first value rank", () => {
  const rows = buildDynastyPoolRows({
    kind: "startup",
    players: [
      src("a", { consensusRank: 10, dynastyRank: 10, seasonLongRank: 4, rankRange: { min: 5, max: 20 }, modeSourceCount: 6 }),
      src("b", { consensusRank: 3, dynastyRank: 3, isProspect: true, prospectEta: "2027", level: "AA", age: 20.04 }),
      src("c"),
      src("d", { positions: [], consensusRank: 1 }),
      src("e", { consensusRank: 50 }),
      src("ohtani-p", { consensusRank: 2 }),
    ],
    staff: new Map([["a", 1], ["c", 200]]),
    fypdIds: new Set(["e"]),
    hiddenIds: new Set(["ohtani-p"]),
    horizon: { sevenYear: new Map([["a", { from: 2027, dollars: [30, 28, 26, 24, 22, 20, 18] }]]), firstSeason: 2027, rankDollarScale: 1 },
    limit: 3,
  });
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "e"]);
  const [a, b, e] = rows;
  assert.deepEqual(a.ranks, { consensus: 10, staff: 1 });
  assert.deepEqual(a.sourceRange, { min: 5, max: 20, count: 6 });
  assert.equal(a.dynastyValueRank, 1, "staff board first");
  assert.equal(a.redraftRank, 4);
  assert.equal(a.age, 24.4);
  assert.equal(b.dynastyValueRank, 3, "consensus fallback");
  assert.deepEqual([b.prospect, b.eta, b.level, b.age], [true, 2027, "AA", 20]);
  assert.equal(e.fypd, true);
  assert.deepEqual(a.horizon, { season: 2027, h1: 30, h3: 28, h5: 26, window: [30, 28, 26] }, "finished values only");
  assert.equal("sevenYear" in a, false, "raw seven-year dollars never go on a row");
  assert.ok(b.horizon && b.horizon.h1 > 0, "a prospect with no line holds his rank value");
});

test("no horizon inputs: no horizon on the rows", () => {
  const [row] = buildDynastyPoolRows({ kind: "startup", players: [src("a", { consensusRank: 1 })], staff: new Map(), fypdIds: new Set() });
  assert.equal(row.horizon, null);
});

test("prospect: prospects and the draft class only; an unranked draftee stays in", () => {
  const rows = buildDynastyPoolRows({
    kind: "prospect",
    players: [
      src("mlb", { consensusRank: 1 }),
      src("pros", { isProspect: true, consensusRank: 4 }),
      src("draftee", { isProspect: false }),
      src("nobody", { isProspect: true }),
    ],
    staff: new Map(),
    fypdIds: new Set(["draftee"]),
  });
  assert.deepEqual(rows.map((r) => r.id), ["pros", "draftee"]);
  assert.deepEqual(rows[1].ranks, {});
});

test("toBoardPlayers adds My Rankings and Dynasty ADP only where they rank him", () => {
  const rows = buildDynastyPoolRows({
    kind: "startup",
    players: [src("a", { consensusRank: 1 }), src("b", { consensusRank: 2 })],
    staff: new Map(),
    fypdIds: new Set(),
  });
  const board = toBoardPlayers(rows, { mine: new Map([["b", 1]]), adp: new Map([["a", 3.5], ["b", 0]]) });
  assert.deepEqual(board[0].ranks, { consensus: 1, adp: 3.5 });
  assert.deepEqual(board[1].ranks, { consensus: 2, mine: 1 });
  assert.deepEqual(toBoardPlayers(rows)[0].ranks, { consensus: 1 });
});

test("draftSeason: October on drafts for next season", () => {
  assert.equal(draftSeason(new Date("2026-10-05T12:00:00Z")), 2027);
  assert.equal(draftSeason(new Date("2026-09-30T12:00:00Z")), 2026);
  assert.equal(draftSeason(new Date("2027-02-01T12:00:00Z")), 2027);
});
