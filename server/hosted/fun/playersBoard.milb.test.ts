/**
 * The dynasty Players board's minors line (the Prospects view's "Minors <season>" columns) is read for the board's stats
 * season, not the league's own year. A league rolled over to 2027 has no minor league games yet, so reading its year
 * left every prospect's minors columns blank under a "Minors 2026" head.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const asked: number[] = [];
mock.module("../../db.ts", { namedExports: { db: {} } });
mock.module("../../lib/ilStatus.ts", { namedExports: { getIlByMlbam: async () => new Map(), getMinorsMlbamSet: async () => new Set() } });
mock.module("../frankValues.ts", { namedExports: { getValueLines: async () => ({ hitters: [], pitchers: [] }), getRangeValueLines: async () => ({ hitters: [], pitchers: [] }) } });
mock.module("../leagueViewer.ts", { namedExports: { isSample: () => false } });
mock.module("./dynastyShell.ts", {
  namedExports: {
    dynastyPoolSeason: async () => 2026,
    dynastyAvailableRows: async () => [
      { id: "made", name: "Jesus Made", team: "MIL", positions: ["SS"], prospect: true, hasLine: false, mlbamId: null },
      { id: "vet", name: "Veteran", team: "NYY", positions: ["OF"], prospect: false, hasLine: true, mlbamId: null },
    ],
  },
});
mock.module("./dynastyUniverse.ts", { namedExports: { dynastyUniverse: async () => [] } });
mock.module("./playersProjected.ts", { namedExports: { PROJ_RANGE: "proj", projectedHook: async () => ({ active: false, idx: null, capabilities: [], rangeMeta: null }), applyProjected: () => ({ rows: [], byId: new Map() }) } });
mock.module("./ownership.ts", { namedExports: { ownershipFor: async () => new Map() } });
mock.module("./milbLines.ts", {
  namedExports: {
    milbSummaries: async (_db: unknown, ids: string[], season: number) => {
      asked.push(season);
      return new Map(season === 2026 && ids.includes("made") ? [["made", { level: "AA", line: ".271/.340/.420, 14 HR, 20 SB, 558 PA", pa: 558, ip: null, hitter: true, stats: { HR: 14, AVG: 0.271 } }]] : []);
    },
  },
});
mock.module("./playersData.ts", {
  namedExports: { playersExtras: async () => ({ decorate: (row: Record<string, unknown>) => ({ ...row }), meta: { capabilities: [], rangeMeta: null, window7: null }, teamSched7: () => ({}) }) },
});
mock.module("./daySchedule.ts", { namedExports: { gamesBetween: async () => [] } });

const { dynastyPlayersBoard } = await import("./playersBoard");

test("a league rolled over to 2027: the prospects' minors line is the 2026 stats season's, the season the heads name", async () => {
  const league = { id: "lg-2027", seasonYear: 2027, settings: {} };
  const board: any = await dynastyPlayersBoard(league, { categories: ["HR", "AVG"], weights: {} }, "H", "season", "2026-12-01");
  assert.deepEqual(asked, [2026], "one minors read, for the stats season, not the league's 2027");
  assert.equal(board.statsSeason, 2026);
  const made = board.rows.find((r: any) => r.id === "made");
  assert.deepEqual(made.milb, { level: "AA", line: ".271/.340/.420, 14 HR, 20 SB, 558 PA", stats: { HR: 14, AVG: 0.271 } });
  assert.equal(board.rows.find((r: any) => r.id === "vet").milb, null, "only prospects carry a minors line");
});

test("a roster move or a starred player keeps the board; a settings change builds a new one", async () => {
  const { bumpLeague } = await import("../leagueReadCache");
  const league = (settings: Record<string, unknown>) => ({ id: "lg-keep", seasonYear: 2027, settings });
  const board = (settings: Record<string, unknown>) => dynastyPlayersBoard(league(settings), { categories: ["HR"], weights: {} }, "H", "season", "2026-12-01");
  const first = await board({ scoring: { format: "h2h" } });
  bumpLeague("lg-keep");
  assert.equal(await board({ scoring: { format: "h2h" } }), first);
  assert.equal(await board({ scoring: { format: "h2h" }, watchlists: { "team:1": ["vet"] } }), first);
  assert.notEqual(await board({ scoring: { format: "roto" } }), first);
});
