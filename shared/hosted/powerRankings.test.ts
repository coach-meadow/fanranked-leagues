import { test } from "node:test";
import assert from "node:assert/strict";
import { powerRankings, windowRanks, type PowerTeamInput } from "./powerRankings";

const team = (franchiseId: string, players: [number, number | null][], pickValue: number, place: number | null, pct: number | null, formWins = 0, formWeeks = 0): PowerTeamInput => ({
  franchiseId, name: franchiseId, players: players.map(([value, age], i) => ({ playerId: `${franchiseId}${i}`, value, age })), pickValue, place, pct, formWins, formWeeks,
});

test("power rankings blend core value, record and form; windows read contend, retool or rebuild", () => {
  const teams = [
    team("Old", [[30, 33], [28, 31], [20, 34], [10, 29], [8, 27]], 5, 1, 0.7, 3, 3),
    team("Kids", [[12, 22], [11, 21], [10, 23], [9, 24], [8, 20]], 40, 4, 0.3, 0, 3),
    team("Mid", [[18, 27], [16, 28], [15, 26], [12, 30], [9, 25]], 15, 2, 0.55, 2, 3),
    team("Thin", [[9, 29], [8, 30], [7, 31], [6, 28], [5, 33]], 10, 3, 0.45, 1, 3),
  ];
  const out = powerRankings(teams);
  assert.deepEqual(out.map((t) => t.projected), [1, 2, 3, 4]);
  assert.equal(out[0].franchiseId, "Old");
  const by = Object.fromEntries(out.map((t) => [t.franchiseId, t]));
  assert.equal(by.Old.window, "contend");
  assert.ok(by.Old.vetShare >= 0.45);
  assert.match(by.Old.line, /push now/);
  assert.equal(by.Kids.window, "rebuild");
  assert.ok(by.Kids.youthShare >= 0.45);
  assert.match(by.Kids.line, /rebuild/);
  assert.equal(by.Thin.window, "rebuild");
  assert.equal(by.Mid.window, "contend");
  assert.equal(by.Old.coreValue, 96); assert.equal(by.Old.rosterValue, 96);
  assert.equal(by.Old.form, "3-0 last 3");
  assert.deepEqual([by.Old.formRecord, by.Kids.formRecord], [{ w: 3, l: 0 }, { w: 0, l: 3 }]);
  assert.deepEqual(out.map((t) => [t.place, t.projected, t.move]), out.map((t) => [t.place, t.projected, t.place! - t.projected]));
  assert.equal(by.Kids.move, 4 - by.Kids.projected);
  assert.equal(by.Kids.avgAge, 22);
  // Before anything scores, value alone ranks the league.
  const pre = powerRankings(teams.map((t) => ({ ...t, place: null, pct: null, formWins: 0, formWeeks: 0 })));
  assert.equal(pre[0].franchiseId, "Old");
  assert.deepEqual(pre.map((t) => [t.form, t.formRecord, t.move]), pre.map(() => ["", null, null]));
  assert.equal(pre.find((t) => t.franchiseId === "Mid")!.window, "contend");
});

test("window ranks: the most is 1st, the younger roster leads on age and on the share 30 and over, level teams share a rank", () => {
  const t = (franchiseId: string, rosterValue: number, vetShare: number, avgAge: number | null) => ({ franchiseId, rosterValue, coreValue: rosterValue / 2, youthShare: 0.4, vetShare, avgAge, pickValue: 0 });
  const teams = [t("a", 300, 0.3, 27), t("b", 340, 0.1, 25.8), t("c", 280, 0.2, 29), t("d", 280, 0.2, null)];
  assert.deepEqual(windowRanks(teams, "a"), { rosterValue: 2, coreValue: 2, youthShare: 1, vetShare: 4, avgAge: 2, pickValue: 1 });
  assert.equal(windowRanks(teams, "d")!.rosterValue, 3);
  assert.equal(windowRanks(teams, "c")!.rosterValue, 3);
  assert.equal(windowRanks(teams, "d")!.avgAge, null);
  assert.equal(windowRanks(teams, "zz"), null);
});
