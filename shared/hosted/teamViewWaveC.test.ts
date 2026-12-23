import { test } from "node:test";
import assert from "node:assert/strict";
import { STATCAST_COLUMNS, STATCAST_FORMAT, parseStatcastOpt, statcastCells } from "./teamViewStatcast";
import { BOARD_KEY, boardCells, sourceRangeText } from "./teamViewBoard";
import { OWN_KEY, ownershipCells } from "./teamViewOwnership";
import { BANDED_STATS } from "../playerStatsCard";

test("Statcast: values in print units with his percentile; K % and BB % arrive as fractions", () => {
  const cells = statcastCells("H", { xba: 0.191, kPct: 0.309434, bbPct: 0.135849, barrelPct: 14.1 }, { xba: 0, kPct: 5, barrelPct: 90 }, "val");
  assert.deepEqual(cells.xba, { v: 0.191, p: 0 });
  assert.equal((cells.kPct as any).v.toFixed(1), "30.9");
  assert.equal((cells.kPct as any).p, 5);
  assert.deepEqual(cells.bbPct, { v: 13.5849, p: null }, "no percentile: the value alone");
  assert.equal(cells.sprintSpeed, null, "no value: a dash");
  assert.deepEqual(Object.keys(cells), STATCAST_COLUMNS.H.map((c) => c.key));
});

test("Statcast Percentiles: the percentile alone, a dash without one", () => {
  const cells = statcastCells("P", { xera: 2.94, xwoba: 0.266 }, { xera: 89 }, "pct");
  assert.deepEqual(cells.xera, { p: 89 });
  assert.equal(cells.xwoba, null);
  assert.equal(parseStatcastOpt("pct"), "pct");
  assert.equal(parseStatcastOpt(null), "val");
  assert.equal(parseStatcastOpt("anything"), "val");
});

test("Statcast columns read banded stats, so each value has the same percentile as the player page", () => {
  for (const [side, kind] of [["H", "hitter"], ["P", "pitcher"]] as const) {
    for (const c of STATCAST_COLUMNS[side]) {
      assert.ok(BANDED_STATS[kind].includes(c.key), `${kind} ${c.key}`);
    }
  }
  assert.equal(STATCAST_FORMAT.xwoba, "rate");
  assert.equal(STATCAST_FORMAT.xera, "hundredth");
});

test("Board: ranks, the 30-day move, the source range, $ Earned and whole-year age", () => {
  assert.deepEqual(boardCells({ rank: 109, delta30d: -6 }, { dynastyRank: 108, seasonLongRank: 210, rankRange: { min: 46, max: 148 }, age: 29.9 }, -4.3), {
    [BOARD_KEY.board]: 109, [BOARD_KEY.dynasty]: 108, [BOARD_KEY.redraft]: 210, [BOARD_KEY.move]: -6,
    [BOARD_KEY.range]: "46 to 148", [BOARD_KEY.earned]: -4.3, [BOARD_KEY.age]: 29,
  });
  const off = boardCells(null, { dynastyRank: 412, seasonLongRank: null, rankRange: null, age: 31.2 }, null);
  assert.equal(off[BOARD_KEY.board], null, "off the board: no board rank");
  assert.equal(off[BOARD_KEY.move], null, "and no move");
  assert.equal(off[BOARD_KEY.dynasty], 412, "his consensus ranks still show");
  assert.equal(boardCells({ rank: 3, delta30d: null }, null, 31)[BOARD_KEY.move], null, "no snapshot a month back: no move");
  assert.equal(sourceRangeText({ min: 7, max: 7 }), "7");
  assert.equal(sourceRangeText(null), null);
});

test("Ownership: each platform as of the date, the average, the moves and ESPN's started share", () => {
  const owned = {
    yahoo: new Map([["2026-08-14", 94], ["2026-09-06", 95], ["2026-09-13", 96]]),
    espn: new Map([["2026-08-14", 79.96], ["2026-09-06", 85.49], ["2026-09-13", 85.87]]),
    fantrax: new Map([["2026-08-14", 97], ["2026-09-06", 98], ["2026-09-13", 99]]),
  };
  const out = ownershipCells({ owned, espnStarted: new Map([["2026-09-13", 68.25]]) }, "2026-09-13")!;
  assert.equal(out.day, "2026-09-13");
  assert.deepEqual(out.cells, {
    [OWN_KEY.yahoo]: 96, [OWN_KEY.espn]: 85.87, [OWN_KEY.fantrax]: 99, [OWN_KEY.average]: 93.6,
    [OWN_KEY.move7]: 0.8, [OWN_KEY.move30]: 3.3, [OWN_KEY.started]: 68.25,
  });
  // A day later, with no new capture: the same captures stand (a missed scrape).
  assert.equal(ownershipCells({ owned }, "2026-09-14")!.cells[OWN_KEY.yahoo], 96);
  assert.equal(ownershipCells({ owned: {} }, "2026-09-13"), null, "no archive: no cells");
  const yahooOnly = ownershipCells({ owned: { yahoo: owned.yahoo } }, "2026-09-13")!;
  assert.equal(yahooOnly.cells[OWN_KEY.espn], null);
  assert.equal(yahooOnly.cells[OWN_KEY.started], null);
});
