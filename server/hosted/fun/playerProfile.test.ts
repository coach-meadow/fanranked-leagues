/** Player profile pieces: the statsapi game log mapping and the rolling windows behind the value trend. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { getGameLog } from "../../lib/playerGameLog";
import { _test } from "./playerProfile";

test("game log: statsapi splits become dated rows in value-line keys, oldest first", async () => {
  const blob = { stats: [{ splits: [
    { date: "2026-09-19", isHome: false, isWin: false, opponent: { id: 121 }, game: { gamePk: 1 }, stat: { plateAppearances: 5, atBats: 3, hits: 2, doubles: 0, triples: 0, homeRuns: 0, runs: 1, rbi: 0, stolenBases: 1, caughtStealing: 0, baseOnBalls: 2, strikeOuts: 0, hitByPitch: 0, sacFlies: 0 } },
    { date: "2026-09-17", isHome: true, isWin: true, opponent: { id: 144 }, game: { gamePk: 2 }, stat: { plateAppearances: 4, atBats: 4, hits: 1, doubles: 0, triples: 0, homeRuns: 1, runs: 1, rbi: 2, stolenBases: 0, caughtStealing: 0, baseOnBalls: 0, strikeOuts: 1, hitByPitch: 0, sacFlies: 0 } },
  ] }] };
  const rows = await getGameLog(2026, 999001, "hitting", async () => blob);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, "2026-09-17");
  assert.equal(rows[0].opp, "ATL"); assert.equal(rows[0].home, true); assert.equal(rows[0].won, true);
  assert.equal(rows[1].opp, "NYM"); assert.equal(rows[1].stats.sb, 1); assert.equal(rows[1].stats.tb, 2);
  assert.equal(rows[0].stats.tb, 4, "a homer is four total bases");
});

test("game log: a pitcher's start carries innings as a decimal in thirds and a quality start flag", async () => {
  const blob = { stats: [{ splits: [
    { date: "2026-09-13", isHome: true, isWin: true, opponent: { id: 118 }, stat: { gamesStarted: 1, inningsPitched: "6.1", earnedRuns: 1, strikeOuts: 8, baseOnBalls: 2, hits: 4, homeRuns: 0, wins: 1, losses: 0, saves: 0, holds: 0, numberOfPitches: 94 } },
  ] }] };
  const rows = await getGameLog(2026, 999002, "pitching", async () => blob);
  assert.ok(Math.abs(rows[0].stats.ip - 6.333) < 0.01);
  assert.equal(rows[0].stats.qs, 1);
  assert.equal(rows[0].stats.pitches, 94);
});

test("rolling window: the last N games sum, with the rates recomputed from the components", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, gamePk: i, opp: "X", home: true, won: true, stats: { games: 1, pa: 4, ab: 4, hits: i % 2, doubles: 0, triples: 0, hr: 0, runs: 0, rbi: 0, sb: 0, cs: 0, bb: 0, so: 1, hbp: 0, sf: 0, tb: i % 2 } }));
  const w = _test.windowLine(rows, 19, 14, false);
  assert.equal(w.games, 14); assert.equal(w.ab, 56); assert.equal(w.hits, 7);
  assert.equal(w.avg, 7 / 56); assert.equal(w.obp, 7 / 56);
  const short = _test.windowLine(rows, 2, 14, false);
  assert.equal(short.games, 3, "a window early in the season takes what there is");
});

test("season span: statsapi's season record gives the regular season's first and last day", async () => {
  const { seasonSpanOf } = await import("../../lib/mlbOpeningDay");
  assert.deepEqual(seasonSpanOf({ seasons: [{ regularSeasonStartDate: "2020-07-23", regularSeasonEndDate: "2020-09-27" }] }), { start: "2020-07-23", end: "2020-09-27" });
  assert.equal(seasonSpanOf({ seasons: [{ regularSeasonStartDate: "2020-07-23" }] }), null);
  assert.equal(seasonSpanOf({ seasons: [] }), null);
  assert.equal(seasonSpanOf({}), null);
});
