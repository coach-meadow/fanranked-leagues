import { test } from "node:test";
import assert from "node:assert/strict";
import { closingRosterGroups, closingRosterRow, closingRosterRows } from "./closingRosters";
import type { HistoryRosterPlayer } from "./historyShapes";

const p = (name: string, position: string | null, slot: string | null = "BN"): HistoryRosterPlayer => ({ name, playerId: null, yahooPlayerId: null, position, team: null, slot, status: null, keeper: null });
const teams = (n: number) => Array.from({ length: n }, (_, i) => ({ teamKey: `t${i + 1}`, name: `Team ${i + 1}`, franchiseId: `f${i + 1}`, players: [] as HistoryRosterPlayer[] }));

test("a player's row: his minor-league slot, else the first position he is listed at", () => {
  assert.equal(closingRosterRow(p("a", "1B,3B")), "1B");
  assert.equal(closingRosterRow(p("b", "CF,LF")), "OF");
  assert.equal(closingRosterRow(p("c", "SS", "NA")), "Minors");
  assert.equal(closingRosterRow(p("d", null)), "Other");
});

test("the teams in even groups, the viewer's first and the rest in the table's order", () => {
  const g = closingRosterGroups(teams(10), "f3", ["t2", "t1"]);
  assert.deepEqual(g.map((x) => x.label), ["First Five", "Last Five"]);
  assert.deepEqual(g[0].teams.map((t) => t.teamKey), ["t3", "t2", "t1", "t4", "t5"]);
  assert.deepEqual(closingRosterGroups(teams(6), null).map((x) => x.teams.length), [6]);
  assert.deepEqual(closingRosterGroups(teams(18), null).map((x) => x.label), ["First Six", "Next Six", "Last Six"]);
  assert.deepEqual(closingRosterGroups([], null), []);
});

test("only the rows a group fills, in position order", () => {
  const [a, b] = teams(2);
  a.players = [p("Pitcher", "SP"), p("Catcher", "C")];
  b.players = [p("Second Catcher", "C")];
  assert.deepEqual(closingRosterRows([a, b]).map((r) => [r.row, r.players.map((l) => l.map((x) => x.name))]), [["C", [["Catcher"], ["Second Catcher"]]], ["SP", [["Pitcher"], []]]]);
});
