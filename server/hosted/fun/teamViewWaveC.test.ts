import { test } from "node:test";
import assert from "node:assert/strict";
import type { CellViewInput } from "./teamViewCells";
import { statcastView } from "./teamViewStatcast";
import type { SeasonStatcast } from "../../lib/leagueDistributions";
import { boardView } from "./teamViewBoard";
import { ownershipView } from "./teamViewOwnership";
import { BOARD_KEY } from "@shared/hosted/teamViewBoard";
import { OWN_KEY } from "@shared/hosted/teamViewOwnership";

const league = { id: "L", teamCount: 2, seasonYear: 2026, settings: { scoring: { format: "roto_5x5", categories: ["R", "HR", "W", "ERA"] } } };

function input(view: CellViewInput["view"], over: Partial<CellViewInput> = {}): CellViewInput {
  return {
    view, league, hitCats: ["R", "HR"], pitCats: ["W", "ERA"], ctx: null, points: false, startersOnly: true, stated: new Map(),
    rows: [
      { playerId: "h1", pitcher: false, slot: "C", line: {}, gp: 1 },
      { playerId: "h2", pitcher: false, slot: "BN", line: {}, gp: 0 },
      { playerId: "p1", pitcher: true, slot: "SP", line: {}, gp: 1 },
    ],
    window: { season: 2026, from: "2026-09-13", to: "2026-09-13", wholeSeason: false },
    ...over,
  };
}

test("Statcast: hitters and pitchers read their own tables for the date's season; the option picks Values or Percentiles", async () => {
  const asked: string[] = [];
  const deps = {
    seasonStatcast: async (kind: "hitter" | "pitcher", season: number, ids: string[]) => {
      asked.push(`${kind}:${season}:${ids.join(",")}`);
      return new Map<string, SeasonStatcast>(kind === "hitter"
        ? [["h1", { values: { xwoba: 0.312, kPct: 0.309 }, pct: { xwoba: 25, kPct: 5 } }]]
        : [["p1", { values: { xera: 2.94 }, pct: { xera: 89 } }]]);
    },
  };
  const val = await statcastView(input("statcast", { opt: "val" }), deps);
  assert.deepEqual(asked.sort(), ["hitter:2026:h1,h2", "pitcher:2026:p1"]);
  assert.deepEqual(val.rows.get("h1")!.xwoba, { v: 0.312, p: 25 });
  assert.deepEqual(val.rows.get("p1")!.xera, { v: 2.94, p: 89 });
  assert.equal(val.rows.has("h2"), false, "no Savant row: no cells (dashes)");
  assert.deepEqual(val.meta, { season: 2026 });
  const pct = await statcastView(input("statcast", { opt: "pct" }), deps);
  assert.deepEqual(pct.rows.get("h1")!.kPct, { p: 5 });
});

test("Board: the staff board's rank and move, the pool's ranks for everyone, and the starters' $ Earned in the Total row", async () => {
  const out = await boardView(input("board"), {
    staffBoard: async () => [{ playerId: "h1", rank: 109, delta30d: -6 }, { playerId: "x", rank: 1, delta30d: 0 }],
    dynastyPool: async () => [
      { id: "h1", dynastyRank: 108, seasonLongRank: 210, rankRange: { min: 46, max: 148 }, age: 29.9 },
      { id: "h2", dynastyRank: 420, seasonLongRank: null, rankRange: { min: 300, max: 500 }, age: 33.1 },
    ],
    earned: async () => ({ season: 2026, dollars: new Map([["h1", -4.3], ["h2", 12], ["p1", 19.4]]) }),
  });
  assert.equal(out.rows.get("h1")![BOARD_KEY.board], 109);
  assert.equal(out.rows.get("h2")![BOARD_KEY.board], null, "off the board");
  assert.equal(out.rows.get("h2")![BOARD_KEY.dynasty], 420, "still in the consensus pool");
  assert.equal(out.rows.get("p1")![BOARD_KEY.range], null);
  assert.deepEqual(out.totals.hitters, { [BOARD_KEY.earned]: -4.3 }, "the bench is not in the Total row");
  assert.deepEqual(out.totals.pitchers, { [BOARD_KEY.earned]: 19.4 });
  assert.deepEqual(out.meta, { valueSeason: 2026, board: true, points: false });
});

test("Ownership: one archive read around the date, folded per player", async () => {
  let asked: [string[], string, string] | null = null;
  const out = await ownershipView(input("own"), {
    daily: async (ids, from, to) => {
      asked = [ids, from, to];
      return [
        { playerId: "h1", sourceName: "Yahoo Ownership", day: "2026-09-06", percentOwned: 95, percentStarted: null },
        { playerId: "h1", sourceName: "Yahoo Ownership", day: "2026-09-13", percentOwned: 96, percentStarted: null },
        { playerId: "h1", sourceName: "ESPN Ownership", day: "2026-09-12", percentOwned: 85.87, percentStarted: 68.25 },
        { playerId: "h1", sourceName: "Some Board", day: "2026-09-13", percentOwned: 1, percentStarted: null },
      ];
    },
  });
  assert.deepEqual(asked, [["h1", "h2", "p1"], "2026-08-09", "2026-09-13"]);
  const h1 = out.rows.get("h1")!;
  assert.equal(h1[OWN_KEY.yahoo], 96);
  assert.equal(h1[OWN_KEY.espn], 85.87);
  assert.equal(h1[OWN_KEY.started], 68.25, "ESPN's started share on ESPN's capture day");
  assert.equal(h1[OWN_KEY.move7], 1);
  assert.equal(out.rows.has("p1"), false);
  assert.deepEqual(out.meta, { asOf: "2026-09-13" });
});
