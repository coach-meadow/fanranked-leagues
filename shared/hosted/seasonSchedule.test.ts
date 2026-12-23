import { test } from "node:test";
import assert from "node:assert/strict";
import { ONE_WIN_GAME_LEGEND, ONE_WIN_SCORE_LEGEND, SCHEDULE_SCORE_LEGEND, rowsToDraw, scheduleScoreLegend, trimmedWeekLine } from "./seasonSchedule";

const M = (id: string, a: string, b: string | null) => ({ id, franchiseA: a, franchiseB: b });

test("rowsToDraw: one opponent a period draws every row; several draw only the viewer's", () => {
  const rows = [M("a", "me", "x"), M("b", "y", "me"), M("c", "y", "z"), M("d", "x", "z")];
  assert.equal(rowsToDraw(rows, "me", 1).rows.length, 4);
  const k = rowsToDraw(rows, "me", 2);
  assert.deepEqual(k.rows.map((r) => r.id), ["a", "b"]); assert.equal(k.total, 4); assert.equal(k.trimmed, true);
  assert.equal(rowsToDraw(rows.map((r) => ({ ...r, playoffRound: 1 })), "me", 2).trimmed, false, "playoff rounds are one game a team");
});

test("trimmedWeekLine: the viewer's games of the week's, the count with no team, nothing when every row draws", () => {
  const rows = [M("a", "me", "x"), M("b", "y", "z"), M("c", "w", null)];
  assert.equal(trimmedWeekLine(rowsToDraw(rows, "me", 2)), "Your 1 games of 2 this week");
  assert.equal(trimmedWeekLine(rowsToDraw(rows, null, 2)), "2 games");
  assert.equal(trimmedWeekLine(rowsToDraw(rows, "me", 1)), null);
  assert.equal(trimmedWeekLine({ rows: [], total: 0, trimmed: true }), null);
});

test("scheduleScoreLegend: one-win leagues by week or by game, every other league the plain line", () => {
  assert.equal(scheduleScoreLegend({ scoring: { h2hMode: "most_categories" } }), ONE_WIN_SCORE_LEGEND);
  assert.equal(scheduleScoreLegend({ scoring: { h2hMode: "most_categories" }, schedule: { opponentsPerPeriod: 3 } }), ONE_WIN_GAME_LEGEND);
  assert.equal(scheduleScoreLegend({ scoring: { h2hMode: "each_category" } }), SCHEDULE_SCORE_LEGEND);
  assert.equal(scheduleScoreLegend(null), SCHEDULE_SCORE_LEGEND);
});
