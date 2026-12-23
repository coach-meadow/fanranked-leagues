import { test } from "node:test";
import assert from "node:assert/strict";
import { teamCellView, rankGate, type CellViewInput } from "./teamViewCells";
import { categoryZ, configFor } from "../playerValues";

const league = {
  id: "L", teamCount: 2, seasonYear: 2026,
  settings: { scoring: { format: "roto_5x5", categories: ["R", "HR", "AVG", "W", "ERA"] }, roster: { slots: { C: 1, OF: 2, UTIL: 1, SP: 2, RP: 1, BN: 3 } } },
};
const hitter = (id: string, pa: number, ab: number, hits: number, runs: number, hr: number) => ({ playerId: id, stats: { pa, ab, hits, runs, hr, rbi: 0, sb: 0, avg: ab ? hits / ab : null } });
const pitcher = (id: string, ip: number, er: number, wins: number) => ({ playerId: id, stats: { ip, er, wins, era: ip ? (er * 9) / ip : null, so: 0, saves: 0, bb: 0, h: 0, whip: 1.2 } });
const POOL = {
  hitters: [hitter("h1", 300, 270, 81, 50, 20), hitter("h2", 280, 250, 60, 30, 8), hitter("h3", 320, 290, 95, 60, 28), hitter("h4", 10, 9, 5, 3, 2), hitter("h5", 250, 230, 55, 20, 4)],
  pitchers: [pitcher("p1", 120, 40, 9), pitcher("p2", 90, 45, 4), pitcher("p3", 150, 45, 12), pitcher("p4", 6, 0, 1)],
};
const deps = { poolLines: async () => POOL as any };

function input(view: CellViewInput["view"], over: Partial<CellViewInput> = {}): CellViewInput {
  return {
    view, league, hitCats: ["R", "HR", "AVG"], pitCats: ["W", "ERA"], ctx: null, points: false, startersOnly: true, stated: new Map(),
    rows: [
      { playerId: "h1", pitcher: false, slot: "OF", line: { AB: 270, H: 81, R: 50, HR: 20, PA: 300 }, gp: 75 },
      { playerId: "h2", pitcher: false, slot: "BN", line: { AB: 250, H: 60, R: 30, HR: 8, PA: 280 }, gp: 70 },
      { playerId: "h4", pitcher: false, slot: "UTIL", line: { AB: 9, H: 5, R: 3, HR: 2, PA: 10 }, gp: 3 },
      { playerId: "p1", pitcher: true, slot: "SP", line: { OUTS: 360, ER: 40, W: 9, GS: 20, G_P: 20 }, gp: 20 },
    ],
    window: { season: 2026, from: "2026-03-26", to: "2026-09-13", wholeSeason: true },
    ...over,
  };
}

test("Per Game: the rows' own lines, a starter per start; no pool read", async () => {
  let read = false;
  const out = await teamCellView(input("pergame"), { poolLines: async () => { read = true; return POOL as any; } });
  assert.equal(read, false);
  assert.deepEqual(out.rows.get("p1"), { G: 20, IP: 6, W: 0.45, ERA: (40 * 9) / 120 });
  assert.equal(out.rows.get("h1")!.HR, 0.27);
  assert.equal(out.totals.hitters, null);
});

test("the rank gate: the season's Player Values gate, else the window's", () => {
  assert.deepEqual(rankGate({ season: 2026, from: "2026-03-26", to: "2026-09-13", wholeSeason: true }), { pa: 30, ip: 10 });
  assert.deepEqual(rankGate({ season: 2026, from: "2026-09-07", to: "2026-09-13", wholeSeason: false }), { pa: 8, ip: 3 });
});
