import test from "node:test";
import assert from "node:assert/strict";
import { checkLedgerGaps, findLedgerGaps, ledgerGapAlert } from "./ledgerGaps";
import { createTestDb } from "../testDb";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { appendStatEvents } from "./ledger";

const cov = (entries: [string, number[], number][]) => new Map(entries.map(([d, pks, rows]) => [d, { gamePks: new Set(pks), rows }]));

test("findLedgerGaps: a day with final games and no ledger rows is a whole-day gap (Jul 20 2026)", () => {
  const games = [
    { gamePk: 1, gameDate: "2026-07-19", status: "Final" },
    { gamePk: 2, gameDate: "2026-07-20", status: "Final" },
    { gamePk: 3, gameDate: "2026-07-20", status: "Final: Tied" },
    { gamePk: 4, gameDate: "2026-07-21", status: "Game Over" },
  ];
  const gaps = findLedgerGaps(games, cov([["2026-07-19", [1], 900], ["2026-07-21", [4], 880]]));
  assert.deepEqual(gaps, [{ date: "2026-07-20", finalGames: 2, missingGamePks: [2, 3], ledgerRows: 0, whole: true }]);
});

test("findLedgerGaps: one game missing on a day with rows is a partial gap", () => {
  const games = [{ gamePk: 10, gameDate: "2026-08-01", status: "Final" }, { gamePk: 11, gameDate: "2026-08-01", status: "Final" }];
  assert.deepEqual(findLedgerGaps(games, cov([["2026-08-01", [10], 450]])), [{ date: "2026-08-01", finalGames: 2, missingGamePks: [11], ledgerRows: 450, whole: false }]);
});

test("findLedgerGaps: postponed and live games never count, and a suspended game finished later is covered by its id", () => {
  const games = [
    { gamePk: 20, gameDate: "2026-08-02", status: "Postponed" },
    { gamePk: 21, gameDate: "2026-08-02", status: "In Progress" },
    { gamePk: 22, gameDate: "2026-08-02", status: "Completed Early" },
    { gamePk: 22, gameDate: "2026-08-03", status: "Final" },
  ];
  assert.deepEqual(findLedgerGaps(games, cov([["2026-08-02", [22], 120]])), []);
  assert.deepEqual(findLedgerGaps([], new Map()), []);
});

test("ledgerGapAlert: names each day, the missing games and the backfill command", () => {
  const one = ledgerGapAlert([{ date: "2026-07-20", finalGames: 15, missingGamePks: [1, 2], ledgerRows: 0, whole: true }]);
  assert.equal(one.subject, "Stat ledger is missing all of 2026-07-20");
  assert.match(one.body, /2026-07-20: 2 of 15 final games missing \(no ledger rows at all\)/);
  assert.match(one.body, /server\/scripts\/backfillLedgerDay\.ts --date 2026-07-20/);
  const two = ledgerGapAlert([
    { date: "2026-07-20", finalGames: 15, missingGamePks: [1], ledgerRows: 0, whole: true },
    { date: "2026-08-01", finalGames: 2, missingGamePks: [11], ledgerRows: 450, whole: false },
  ]);
  assert.equal(two.subject, "Stat ledger is missing games on 2 days (1 whole day)");
});

test("checkLedgerGaps: checks with no league in season, as the sync now runs whenever MLB games are played; stands down with no game in the window", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2026-07-22T10:00:00-04:00");
  // Off-season shape: nothing on the mirror.
  assert.equal((await checkLedgerGaps(db, { nowMs: now })).skipped, "no_mlb_games");
  // Jul 20 2026 with no league in season: one final game synced, one missing.
  const game = (gamePk: number) => ({ gamePk, gameDate: "2026-07-20", gameType: "R", homeTeamId: 147, awayTeamId: 111, status: "Final" });
  await db.insert(hostedDaySchedule).values([game(1), game(2)]);
  await appendStatEvents(db as any, [{ sourceEventKey: "1:p-a:H", gameDate: "2026-07-20", gamePk: 1, playerId: "p-a", stat: "H", value: 1 }]);
  const r = await checkLedgerGaps(db, { nowMs: now });
  assert.equal(r.skipped, undefined);
  assert.deepEqual(r.gaps, [{ date: "2026-07-20", finalGames: 2, missingGamePks: [2], ledgerRows: 1, whole: false }]);
});
