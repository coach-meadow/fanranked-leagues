import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SHEET_ROWS, parseValueSheet, rankSheet } from "./valueSheet";

test("a sheet is read by its headings, whatever their order and dress", () => {
  const { rows, problems } = parseValueSheet("$ Value,Name,MLB Team,Pos\n\"$1,200\",Aaron Judge,nyy,OF\n(3),Juan Soto,,\n");
  assert.deepEqual(problems, []);
  assert.deepEqual(rows, [
    { line: 2, player: "Aaron Judge", mlbamId: null, mlbTeam: "NYY", positions: ["OF"], rank: null, dollars: 1200 },
    { line: 3, player: "Juan Soto", mlbamId: null, mlbTeam: null, positions: null, rank: null, dollars: -3 },
  ]);
});

test("a row that cannot be used says why, and the rest still count", () => {
  const { rows, problems } = parseValueSheet("Player,MLB ID,Rank,Dollars\nA,,1,\nB,12x,2,\nC,,0,\nD,,,lots\nE,,,\n,,4,\n,592450,5,\n");
  assert.deepEqual(rows.map((r) => [r.line, r.player, r.mlbamId]), [[2, "A", null], [8, "592450", 592450]]);
  assert.deepEqual(problems.map((p) => p.line), [3, 4, 5, 6, 7]);
});

test("a sheet with no players, no player column or no value column is refused", () => {
  for (const text of ["", "Player,Rank", "Rank,Dollars\n1,2", "Player,HR\nA,3", `Player,Rank\n${"A,1\n".repeat(MAX_SHEET_ROWS + 1)}`]) {
    const sheet = parseValueSheet(text);
    assert.ok(sheet.refused, text.slice(0, 20));
    assert.deepEqual(sheet.rows, []);
  }
});

test("players rank by the sheet's rank, then dollars, then as listed, numbered with no gaps or ties", () => {
  const p = (id: string, rank: number | null, dollars: number | null) => ({ id, rank, dollars });
  assert.deepEqual(rankSheet([p("d", null, 5), p("a", 3, null), p("c", null, 9), p("b", 3, 1), p("e", null, null), p("f", null, null)]).map((r) => [r.id, r.rank]),
    [["b", 1], ["a", 2], ["c", 3], ["d", 4], ["e", 5], ["f", 6]]);
});
