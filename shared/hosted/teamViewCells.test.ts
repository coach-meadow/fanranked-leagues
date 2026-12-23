import { test } from "node:test";
import assert from "node:assert/strict";
import { cellViewAnswers, parseTeamCellOpt, parseTeamCellView, perGameUnit, perGameCells, plateAppearances, rankBy, sumCells, zCell, CELL_KEY } from "./teamViewCells";

test("a team-day view key: the built cell views, else none", () => {
  assert.equal(parseTeamCellView("z"), "z");
  assert.equal(parseTeamCellView("pergame"), "pergame");
  assert.equal(parseTeamCellView("ranks"), "ranks");
  assert.equal(parseTeamCellView("board"), "board");
  assert.equal(parseTeamCellView("statcast"), "statcast");
  assert.equal(parseTeamCellView("own"), "own");
  assert.equal(parseTeamCellView("lineup"), null, "a view not built asks for the scored line");
  assert.equal(parseTeamCellView(undefined), null);
});

test("Per Game divides a hitter by games played, a starter by starts, a reliever by appearances", () => {
  assert.deepEqual(perGameUnit({ AB: 40 }, 11, false), { n: 11, starts: false });
  assert.deepEqual(perGameUnit({ OUTS: 99, GS: 6, G_P: 6 }, 6, true), { n: 6, starts: true });
  assert.deepEqual(perGameUnit({ OUTS: 30, GS: 0 }, 12, true), { n: 12, starts: false }, "a reliever: his appearances");
  assert.deepEqual(perGameUnit({ OUTS: 45, GS: 2, G_P: 9 }, 9, true), { n: 9, starts: false }, "two spot starts among nine outings: a reliever");
  assert.deepEqual(perGameUnit({ OUTS: 60, GS: 4 }, 5, true), { n: 4, starts: true }, "no G_P: the range's games count");
});

test("Per Game cells: counts per game to two places, rates as they stand, a stated rate wins", () => {
  const line = { AB: 40, H: 12, HR: 3, R: 8, RBI: 9, SB: 1, BB: 4, HBP: 1, SF: 1, PA: 46 };
  const cells = perGameCells(line, 11, false, ["R", "HR", "RBI", "SB", "AVG"], { stated: { AVG: 0.3 } })!;
  assert.equal(cells[CELL_KEY.games], 11);
  assert.equal(cells[CELL_KEY.pa], 4.18);
  assert.equal(cells.R, 0.73);
  assert.equal(cells.HR, 0.27);
  assert.equal(cells.AVG, 0.3, "the stated rate, not divided");
  const p = perGameCells({ OUTS: 99, GS: 6, G_P: 6, W: 3, K_P: 41, ER: 12, BB_P: 10, H_P: 28 }, 6, true, ["W", "K_P", "ERA"], { points: 120 })!;
  assert.equal(p[CELL_KEY.games], 6);
  assert.equal(p[CELL_KEY.ip], 5.5, "33 innings over six starts");
  assert.equal(p.W, 0.5);
  assert.equal(p.K_P, 6.83);
  assert.ok(Math.abs((p.ERA as number) - 12 * 9 / 33) < 1e-9);
  assert.equal(p[CELL_KEY.points], 20);
  assert.equal(perGameCells(line, 0, false, ["R"]), null, "no games: no cells");
});

test("plate appearances: the line's own, else its parts", () => {
  assert.equal(plateAppearances({ PA: 46, AB: 40 }), 46);
  assert.equal(plateAppearances({ AB: 40, BB: 4, HBP: 1, SF: 1 }), 46);
  // The ledger's PA covers only some days of a range: the parts win (TJ Rumfield, Aug 17 to 30 2026: 29 stated, 55 parts).
  assert.equal(plateAppearances({ PA: 29, AB: 41, BB: 14 }), 55);
});

test("ranks: best first by the category's direction, ties share a rank, no value is not ranked", () => {
  const hr = rankBy(new Map([["a", 10], ["b", 30], ["c", 10], ["d", null], ["e", 5]]), false);
  assert.deepEqual(Object.fromEntries(hr), { b: 1, a: 2, c: 2, e: 4 });
  const era = rankBy(new Map([["a", 3.1], ["b", 2.2], ["c", 4.0]]), true);
  assert.deepEqual(Object.fromEntries(era), { b: 1, a: 2, c: 3 });
});

test("a Total row adds each key over the rows that count; a key nobody has is null", () => {
  assert.deepEqual(sumCells([{ R: 1.214, TOTAL: 2 }, { R: -0.5, TOTAL: null }, null], ["R", "TOTAL", "HR"]), { R: 0.71, TOTAL: 2, HR: null });
  assert.equal(zCell(1.23456), 1.23);
  assert.equal(zCell(Number.NaN), null);
});

test("a view's own choice rides as opt=: short lowercase words only", () => {
  assert.equal(parseTeamCellOpt("vl"), "vl");
  assert.equal(parseTeamCellOpt("percentiles"), "percentiles");
  for (const bad of [undefined, "", "VL", "v l", "a".repeat(17), ["vl"], 3]) assert.equal(parseTeamCellOpt(bad), null, String(bad));
});

test("the ranges each cell view answers; any other range shows the scored line", () => {
  const day = { kind: "stats", span: 1 } as const, l14 = { kind: "stats", span: 14 } as const, season = { kind: "stats", span: "season" } as const;
  const past = { kind: "past", season: 2025 } as const, proj = { kind: "proj", proj: "ros" } as const;
  assert.deepEqual([day, l14, season, past, proj].map((r) => cellViewAnswers("pergame", r)), [false, true, true, true, false]);
  for (const v of ["z", "ranks"] as const) assert.deepEqual([day, l14, season, past, proj].map((r) => cellViewAnswers(v, r)), [false, true, true, false, false], v);
  for (const v of ["statcast", "board", "own"] as const) assert.deepEqual([day, l14, season, past, proj].map((r) => cellViewAnswers(v, r)), [true, false, false, false, false], v);
});
