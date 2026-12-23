import { test } from "node:test";
import assert from "node:assert/strict";
import { tradesTogether, rivalryRecord } from "./rivalry";

test("trades together counts trades both teams were part of, with the latest date", () => {
  const summary = {
    owners: { o1: { franchiseId: "me" }, o2: { franchiseId: "them" }, o3: { franchiseId: "other" }, o4: { franchiseId: null } },
    trades: [
      { at: "2025-08-02", sides: [{ owner: "o1" }, { owner: "o2" }] },
      { at: "2024-05-01", sides: [{ owner: "o2" }, { owner: "o1" }, { owner: "o3" }] },
      { at: "2026-01-01", sides: [{ owner: "o1" }, { owner: "o3" }] },
      { at: "2026-02-01", sides: [{ owner: "o4" }, { owner: "o2" }] },
    ],
  };
  assert.deepEqual(tradesTogether(summary, "me", "them"), { count: 2, lastAt: "2025-08-02" });
  assert.deepEqual(tradesTogether(summary, "me", "nobody"), { count: 0, lastAt: null });
});

test("the rivalry record counts both directions, playoffs again, consolation games never", () => {
  const pts = (a: number, b: number) => ({ kind: "h2h_points", a, b, winner: a > b ? "a" : b > a ? "b" : "tie" });
  const finals = [
    { franchiseA: "me", franchiseB: "them", week: 3, season: 2025, result: pts(100, 90) },
    { franchiseA: "them", franchiseB: "me", week: 9, season: 2025, result: pts(120, 80) },
    { franchiseA: "me", franchiseB: "them", week: 20, season: 2025, playoffRound: 1, result: pts(70, 70) },
    { franchiseA: "me", franchiseB: "them", week: 21, season: 2025, playoffRound: 2, bracket: "consolation", result: pts(1, 0) },
    { franchiseA: "me", franchiseB: "other", week: 4, season: 2026, result: pts(5, 1) },
    { franchiseA: "them", franchiseB: "me", week: 2, season: 2026, result: { kind: "h2h_categories", wins: 4, losses: 6, ties: 0 } },
  ];
  const r = rivalryRecord(finals, "me", "them")!;
  assert.deepEqual(r.all, { w: 2, l: 1, t: 1 });
  assert.deepEqual(r.playoff, { w: 0, l: 0, t: 1 });
  assert.deepEqual([r.meetings, r.firstSeason], [4, 2025]);
  assert.deepEqual(r.last, { season: 2026, week: 2, mine: 6, theirs: 4, result: "W", playoff: false, kind: "h2h_categories" });
  assert.equal(rivalryRecord(finals, "me", "nobody"), null);
});
