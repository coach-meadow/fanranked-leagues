import { test } from "node:test";
import assert from "node:assert/strict";
import {
  POSITION_BOARD_LABELS, POSITION_BOARD_MODES, POSITION_BOARD_POSITIONS, RANKING_MODES, isBaseballRedraftMode,
  isPositionBoardMode, isRankingMode, perPositionBoard, positionBoardMode, positionOfBoardMode,
} from "./rankingModes";
import { SPORTS } from "./sports";

test("RANKING_MODES is exactly the union of every sport's modes, in registry order", () => {
  assert.deepEqual(
    [...RANKING_MODES],
    Object.values(SPORTS).flatMap((s) => [...s.modes]),
  );
});

test("isRankingMode accepts every mode and rejects everything else", () => {
  for (const m of RANKING_MODES) assert.equal(isRankingMode(m), true, m);
  assert.equal(isRankingMode("staff"), false);
  assert.equal(isRankingMode("consensus_dynasty"), false);
  assert.equal(isRankingMode(null), false);
  assert.equal(isRankingMode(undefined), false);
  assert.equal(isRankingMode(3), false);
});

test("the redraft position boards: one mode per position, read back to its position", () => {
  assert.deepEqual([...POSITION_BOARD_MODES], [
    "season_long_c", "season_long_1b", "season_long_2b", "season_long_3b", "season_long_ss",
    "season_long_of", "season_long_dh", "season_long_sp", "season_long_rp",
  ]);
  for (const p of POSITION_BOARD_POSITIONS) {
    const mode = positionBoardMode(p);
    assert.equal(isRankingMode(mode), true, mode);
    assert.equal(positionOfBoardMode(mode), p);
    assert.equal(isPositionBoardMode(mode), true);
    // ranking_entries.mode holds 20 characters.
    assert.ok(mode.length <= 20, mode);
  }
  for (const m of ["season_long", "dynasty", "prospects", "football_redraft", "season_long_p", "", null, undefined]) {
    assert.equal(isPositionBoardMode(m), false, String(m));
    assert.equal(positionOfBoardMode(m), null, String(m));
  }
});

test("a redraft mode is the overall redraft board or a position board", () => {
  assert.equal(isBaseballRedraftMode("season_long"), true);
  assert.equal(isBaseballRedraftMode("season_long_sp"), true);
  for (const m of ["dynasty", "prospects", "football_redraft", null]) assert.equal(isBaseballRedraftMode(m), false, String(m));
});

test("perPositionBoard and the labels cover every position board", () => {
  assert.deepEqual(Object.keys(POSITION_BOARD_LABELS), [...POSITION_BOARD_MODES]);
  assert.equal(POSITION_BOARD_LABELS.season_long_c, "Redraft C");
  assert.equal(perPositionBoard((p) => p.length).season_long_1b, 2);
});
