/**
 * The Players tab's views: GET /fun/available-view reads team-day's range and My Team's cells for the
 * page of players asked, each on the board's side, with no seat and no Total row; Projections sends each player's line
 * in the fields a projected My Team row carries.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const cellCalls: any[] = [];
const lineCalls: any[] = [];
let sel: any = { kind: "stats", span: 14 };

mock.module("./teamDay.ts", {
  namedExports: {
    nameMap: async (_db: unknown, ids: string[]) => new Map(ids.map((id, i) => [id, { id, name: id, team: "NYY", mlbamId: 1000 + i }])),
  },
});
mock.module("../../lib/ilStatus.ts", { namedExports: { getIlByMlbam: async () => new Map([[1001, { il: true }]]) } });
mock.module("./dynastyShell.ts", { namedExports: { isDynasty: (l: any) => l.kind === "dynasty", gameFor: (l: any) => l.settings.game } });
mock.module("../dayLineups.ts", { namedExports: { scoresByDay: () => false } });
mock.module("./kinds.ts", { namedExports: { dayRowMultiplier: () => 1 } });
mock.module("./roundTotals.ts", { namedExports: { withSingles: (l: any) => ({ ...l }) } });
mock.module("./playersProjected.ts", { namedExports: { projectedLeadStats: (_l: any, pitcher: boolean) => (pitcher ? { GS: 2 } : { PA: 30 }) } });
mock.module("./teamRange.ts", {
  namedExports: {
    teamRangeOf: async (_db: unknown, _league: unknown, query: any) => (query.span === "bad" ? { error: "Bad span" } : {
      asked: sel, sel, offSeasonRead: false, statsRange: sel.kind === "stats", span: sel.kind === "stats" ? sel.span : 1, windows: null, mlbOnly: false,
      lineFrom: "2026-09-01", lineTo: "2026-09-14", from: "2026-09-01", seasonYear: 2026,
      range: { kind: sel.kind === "proj" ? "proj" : "stats", span: "14", from: "2026-09-01", to: "2026-09-14", label: "Last 14 Days" },
    }),
    teamRangeLines: async (_db: unknown, _league: unknown, ids: string[]) => {
      lineCalls.push(ids);
      return {
        lines: new Map([["a", { AB: 40, H: 12, HR: 3, OUTS: 0 }]]), gpOf: new Map([["a", 12]]), statedRates: new Map(), unknownOf: new Map(),
        projAvailable: true, projRange: sel.kind === "proj" ? { from: "2026-09-15", to: "2026-09-21" } : null,
      };
    },
    cellsAnswer: (view: string, tr: any) => (view === "z" || view === "pergame" ? tr.sel.kind === "stats" && tr.sel.span !== 1 : true),
    cellWindowOf: () => ({ season: 2026, from: "2026-09-01", to: "2026-09-14", wholeSeason: false }),
  },
});
mock.module("./teamViewCells.ts", {
  namedExports: {
    teamCellView: async (input: any) => {
      cellCalls.push(input);
      return { rows: new Map(input.rows.map((r: any) => [r.playerId, { TOTAL: 1.5 }])), totals: { hitters: null, pitchers: null }, meta: { pool: { hitters: 168, pitchers: 108 } } };
    },
  },
});

const { playersViewAnswer } = await import("./playersViews");

const league = (format = "roto") => ({ id: "L", kind: "dynasty", seasonYear: 2026, settings: { game: { format, categories: ["R", "HR", "AVG", "W", "ERA"], weights: { HR: 4 } } } });
const m = (format?: string) => ({ league: league(format) } as any);

test("a cell view reads My Team's cells for the page asked, on the board's side, with no seat and no Total row", async () => {
  sel = { kind: "stats", span: 14 };
  cellCalls.length = 0;
  const out: any = await playersViewAnswer({} as any, m(), { view: "z", slot: "H", ids: "a,b", span: "14" });
  assert.equal(out.view, "z");
  assert.equal(out.answers, true);
  assert.deepEqual(out.cells, { a: { TOTAL: 1.5 }, b: { TOTAL: 1.5 } });
  assert.deepEqual(out.meta, { pool: { hitters: 168, pitchers: 108 } });
  const input = cellCalls[0];
  assert.deepEqual(input.hitCats, ["R", "HR", "AVG"]);
  assert.deepEqual(input.pitCats, ["W", "ERA"]);
  assert.equal(input.startersOnly, false);
  assert.deepEqual(input.rows.map((r: any) => [r.playerId, r.pitcher, r.slot, r.mlbamId, r.il]), [["a", false, null, 1000, false], ["b", false, null, 1001, true]]);
});

test("Z-Scores reads the pool, not each player's line; Per Game reads the lines over the range", async () => {
  sel = { kind: "stats", span: 14 };
  lineCalls.length = 0;
  await playersViewAnswer({} as any, m(), { view: "z", slot: "H", ids: "a", span: "14" });
  assert.equal(lineCalls.length, 0);
  cellCalls.length = 0;
  await playersViewAnswer({} as any, m(), { view: "pergame", slot: "P", ids: "a", span: "14" });
  assert.deepEqual(lineCalls, [["a"]]);
  assert.deepEqual(cellCalls[0].rows.map((r: any) => [r.playerId, r.pitcher, r.gp, r.line.HR]), [["a", true, 12, 3]]);
});

test("a range the view does not answer, or no players, reads nothing", async () => {
  sel = { kind: "stats", span: 1 };
  cellCalls.length = 0;
  const out: any = await playersViewAnswer({} as any, m(), { view: "z", slot: "H", ids: "a" });
  assert.equal(out.answers, false);
  assert.deepEqual(out.cells, {});
  sel = { kind: "stats", span: 14 };
  const none: any = await playersViewAnswer({} as any, m(), { view: "z", slot: "H", ids: "", span: "14" });
  assert.deepEqual(none.cells, {});
  assert.equal(cellCalls.length, 0);
});

test("Projections: each player's line in a projected My Team row's fields, blank without one, the period's own days", async () => {
  sel = { kind: "proj", proj: "n7" };
  const out: any = await playersViewAnswer({} as any, m("points"), { view: "proj", slot: "H", ids: "a,b", proj: "n7" });
  assert.equal(out.answers, true);
  assert.equal(out.projAvailable, true);
  assert.equal(out.lines.b, null, "no projection reads blank, never zero");
  assert.equal(out.lines.a.played, true);
  assert.equal(out.lines.a.pitcher, false);
  assert.deepEqual(out.lines.a.box, { H: 12, AB: 40, IP: 0 });
  assert.deepEqual(out.lines.a.lead, { PA: 30 });
  assert.equal(out.lines.a.stats.HR, 3);
  assert.equal(out.lines.a.points, 12, "a points league scores the line (HR 4 points each)");
  assert.equal(out.range.from, "2026-09-15");
  assert.equal(out.range.to, "2026-09-21");
  // A stats range is not Projections' to answer.
  sel = { kind: "stats", span: 14 };
  const off: any = await playersViewAnswer({} as any, m(), { view: "proj", slot: "H", ids: "a", span: "14" });
  assert.equal(off.answers, false);
});

test("refusals: a league that is not a season league, a bad request, a bad range", async () => {
  assert.ok("error" in await playersViewAnswer({} as any, { league: { ...league(), kind: "playoff_draft" } } as any, { view: "z", slot: "H", ids: "a" }));
  assert.ok("error" in await playersViewAnswer({} as any, m(), { view: "log", slot: "H", ids: "a" }));
  assert.ok("error" in await playersViewAnswer({} as any, m(), { view: "z", slot: "H", ids: "a", span: "bad" }));
});
