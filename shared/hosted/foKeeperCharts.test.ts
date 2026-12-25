import { test } from "node:test";
import assert from "node:assert/strict";
import { countsToward } from "./foDynastyCharts";
import { changeOf, keptTotal, runwayRows, teamPlace } from "./foKeeperCharts";
import type { KfoPlayer, KfoTeam } from "./foKeeperTypes";

const man = (value: number | null, earned: number | null = null) => ({ seasons: [{ value }], earned }) as unknown as KfoPlayer;
const club = (franchiseId: string, ...values: number[]) => ({ franchiseId, books: values.map((value, i) => ({ season: 2027 + i, value, cost: null })) }) as unknown as KfoTeam;

test("a player's change is next season less last, and nothing without both; a player under $0 adds nothing", () => {
  assert.equal(changeOf(man(20, 12)), 8);
  assert.equal(changeOf(man(20)), null);
  assert.equal(changeOf(man(null, 5)), null);
  assert.equal(keptTotal([man(20), man(-3), man(null), man(5)]), 25);
});

test("the runway leads with the most dollars and ends with the last season less the first", () => {
  const rows = runwayRows([club("a", 50, 40), club("b", 90, 30)], "value");
  assert.deepEqual(rows.map((r) => [r.team.franchiseId, r.lo, r.hi, r.change]), [["b", 30, 90, -60], ["a", 40, 50, -10]]);
});

test("a team is placed by its row as it stands after a what-if", () => {
  const teams = [club("a", 50), club("b", 90)], value = (t: KfoTeam) => t.books[0].value;
  assert.equal(teamPlace(teams, teams[0], value), "2nd of 2");
  assert.equal(teamPlace(teams, club("a", 95), value), "1st of 2");
});

test("an opened roster lists only the players its figure counts", () => {
  const p = { side: "P", group: "old" } as const;
  assert.deepEqual((["value", "hit", "pit", "u25", "old", "salary"] as const).filter((m) => countsToward(p, m)), ["value", "pit", "old", "salary"]);
});
