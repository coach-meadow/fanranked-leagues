import { test } from "node:test";
import assert from "node:assert/strict";
import { BANDED_STATS } from "@shared/playerStatsCard";
import { curveKeysFor } from "@shared/playerStatCurves";
import { DISTRIBUTION_COLUMNS } from "./leagueDistributions";

test("every banded stats-table column and every curve stat has a distribution column", () => {
  for (const kind of ["hitter", "pitcher"] as const) {
    for (const key of [...BANDED_STATS[kind], ...curveKeysFor(kind)]) {
      assert.ok(DISTRIBUTION_COLUMNS[kind][key], `${kind} ${key}`);
    }
  }
});

test("distribution columns are plain snake_case names (they go into sql.raw)", () => {
  for (const kind of ["hitter", "pitcher"] as const) {
    for (const col of Object.values(DISTRIBUTION_COLUMNS[kind])) assert.match(col, /^[a-z_0-9]+$/);
  }
});
