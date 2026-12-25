import { test } from "node:test";
import assert from "node:assert/strict";
import { ageColumns, ageHill, ageLanes, averageTeamAge, chartAge, chartPlayers, countedTotal, hillAges, partPct, placeLines, placeOf, teamAges } from "./foDynastyCharts";
import type { DfoPlayer, DfoTeam, DynastyFrontOffice } from "./foDynastyTypes";

const p = (key: string, franchiseId: string, age: number | null, total: number, over: Partial<DfoPlayer> = {}): DfoPlayer => ({ key, playerId: key, franchiseId, name: key, positions: ["OF"], mlbTeam: null, age, side: "H", minors: false, group: null, earned: null, values: [total, -5], total, late: null, plotted: total >= 1, salary: null, ...over });
const t = (franchiseId: string, age: number | null) => ({ franchiseId, name: franchiseId, age }) as DfoTeam;
const LIST = [p("a", "A", 24.9, 30), p("b", "B", 24.1, 10.4), p("c", "A", 41.2, 5), p("d", "B", 17.6, 2, { side: "P" }), p("e", "B", 26, 0.5)];

test("an age column holds everyone of that age, the ends hold the youngest and the oldest, and a team's part is its own", () => {
  assert.equal(chartAge(17.2), 18);
  assert.equal(chartAge(44), 38);
  const at = (age: number) => ageColumns(LIST, "A").find((c) => c.age === age)!;
  assert.deepEqual([at(24).total, at(24).mine, at(24).players.map((x) => x.key)], [40.4, 30, ["a", "b"]]);
  assert.deepEqual([at(38).total, at(18).total, at(30).total], [5, 2, 0]);
});

test("the charts draw plotted players, one side alone where asked, and the lanes split them by age", () => {
  assert.deepEqual(chartPlayers(LIST, "all").map((x) => x.key), ["a", "b", "c", "d"]);
  assert.deepEqual(chartPlayers(LIST, "P").map((x) => x.key), ["d"]);
  assert.deepEqual(ageLanes(chartPlayers(LIST, "all")).map((l) => [l.label, l.players.length, l.total]), [["Under 22", 1, 2], ["22 to 25", 2, 40.4], ["26 to 29", 0, 0], ["30 to 33", 0, 0], ["34 and Over", 1, 5]]);
});

test("a season under $0 adds nothing to a list's total, and the youngest team leads the bubbles", () => {
  assert.equal(countedTotal(LIST), 47.9);
  assert.deepEqual(teamAges([t("A", 28), t("B", 24), t("C", null)], LIST).map((r) => r.team.franchiseId), ["B", "A", "C"]);
});

test("a hill peaks at its player's age", () => {
  const hill = ageHill([p("x", "A", 27, 20)], "A", 0);
  assert.equal(hillAges[hill.indexOf(Math.max(...hill))], 27);
  assert.equal(Math.max(...ageHill(LIST, "Z", 0)), 0);
});

test("the figures beside the charts", () => {
  assert.equal(averageTeamAge([t("A", 25), t("B", 26.5), t("C", null)]), 25.8);
  assert.equal(averageTeamAge([t("A", null)]), null);
  assert.deepEqual([partPct(41, 100), partPct(1, 0), placeOf(6, 10), placeOf(null, 10)], ["41%", null, "6th of 10", null]);
  const cell = (franchiseId: string) => ({ franchiseId, abbr: franchiseId, value: 1 });
  const page = { seasons: [2027, 2028], teams: [t("A", 1), t("B", 1)], charts: { ranks: [{ place: 1, cells: [cell("A"), cell("B")] }, { place: 2, cells: [cell("B"), null] }] } } as unknown as DynastyFrontOffice;
  assert.deepEqual(placeLines(page), [{ franchiseId: "A", places: [1, null] }, { franchiseId: "B", places: [2, 1] }]);
});
