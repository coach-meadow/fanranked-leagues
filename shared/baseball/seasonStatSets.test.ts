/** The season stats sets' helpers (seasonStatSets.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtSeasonStat, seasonAge } from "./seasonStatSets";

test("seasonAge: his age in a later season from the newest row that states one", () => {
  assert.equal(seasonAge([{ season: 2025, age: 23 }, { season: 2026, age: 24 }], 2027), 25);
  assert.equal(seasonAge([{ season: 2026, age: null }, { season: 2024, age: 22 }], 2027), 25);
  assert.equal(seasonAge([], 2027), null);
});

test("fmtSeasonStat: each format", () => {
  assert.deepEqual([fmtSeasonStat(0.2624, "rate"), fmtSeasonStat(2.973, "hundredth"), fmtSeasonStat(0.243, "pct"), fmtSeasonStat(36.4, "int"), fmtSeasonStat(null, "int")], [".262", "2.97", "24.3", "36", "-"]);
});
