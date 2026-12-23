import { test } from "node:test";
import assert from "node:assert/strict";
import { TEAM_CELL_COLUMNS } from "./teamViewColumns";
import { scoringContext } from "./scoringFormats";

const keys = (cols: { key: string }[]) => cols.map((c) => c.key);
const unique = (ks: string[]) => new Set(ks).size === ks.length;

// Dec 9 2026: a league that scores a stat a view already leads with (TBF, IP, PA) drew it twice under one key.
test("every cell view: no two columns share a key, whatever the league scores", () => {
  const ctx = { date: "2026-07-14", sctx: scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] }) };
  const cats = { H: ["PA", "R", "HR", "R_RBI", "KPCT", "HR"], P: ["IP", "TBF", "W", "K_P", "NSVH", "OAVG", "BB9", "W"] };
  for (const [view, columns] of Object.entries(TEAM_CELL_COLUMNS)) {
    for (const side of ["H", "P"] as const) {
      for (const points of [false, true]) assert.ok(unique(keys(columns(side, cats[side], points, ctx))), `${view} ${side} ${points ? "points" : "categories"}`);
    }
  }
  assert.deepEqual(keys(TEAM_CELL_COLUMNS.splits("P", cats.P, false, ctx)), ["TBF", "IP", "W", "K_P", "NSVH", "OAVG", "BB9"]);
  assert.deepEqual(keys(TEAM_CELL_COLUMNS.splits("H", cats.H, false, ctx)), ["PA", "HAB", "R", "HR", "R_RBI", "KPCT"]);
});

test("a cell view's category heads are the league's labels and the catalog's short names, never the key", () => {
  const ctx = { date: "2026-07-14", sctx: scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] }) };
  const labels = TEAM_CELL_COLUMNS.z("H", ["R_RBI", "KPCT"], false, ctx).map((c) => c.label);
  assert.deepEqual(labels, ["Runs Plus RBI", "K%", "Total"]);
  assert.deepEqual(TEAM_CELL_COLUMNS.ranks("P", ["OAVG", "BB9", "NSVH"], false, ctx).map((c) => c.label), ["Overall", "BAA", "BB/9", "NSVH"]);
});
