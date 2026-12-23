import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { hostedIngestLog } from "../../../shared/models/hostedIngest";
import { syncDay, runStatSync, etDate, DEFAULT_SYNC_CONFIG, changedDates } from "./statSync";
import { playerTotals, appendStatEvents, type StatEvent } from "./ledger";
import type { StatFeedAdapter } from "./ingest";
import { eq } from "drizzle-orm";

let uniq = 1500;

/** Adapter whose per-date payload the test mutates between syncs. */
function fakeAdapter(days: Record<string, StatEvent[]>): StatFeedAdapter & { calls: string[] } {
  const calls: string[] = [];
  return {
    name: "fake",
    calls,
    async fetchDayEvents(date: string) {
      calls.push(date);
      return days[date] ?? [];
    },
  };
}

const ev = (gamePk: number, pid: string, stat: string, value: number, date: string): StatEvent => ({
  sourceEventKey: `${gamePk}:${pid}:${stat}`, gameDate: date, gamePk, playerId: pid, stat, value,
});

async function seedLeague(db: any, state = "in_season") {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Sync League", commissionerUserId: "commish", teamCount: 2,
    seasonYear: 2027, inviteCode: `sync-${uniq++}`, state, settings: {},
  }).returning();
  return league;
}

test("syncDay: first pass inserts, repeat is a no-op, drifted values correct, vanished stats zero", async () => {
  const { db } = await createTestDb();
  const D = "2027-05-01";
  const days: Record<string, StatEvent[]> = {
    [D]: [
      ev(101, "p-a", "HR", 2, D),
      ev(101, "p-a", "AB", 4, D),
      ev(101, "p-b", "SB", 1, D),
    ],
  };
  const adapter = fakeAdapter(days);

  const first = await syncDay(db, adapter, D);
  assert.deepEqual(first, { date: D, fetched: 3, inserted: 3, corrected: 0, zeroed: 0, failedGames: [] });

  const second = await syncDay(db, adapter, D);
  assert.deepEqual(second, { date: D, fetched: 3, inserted: 0, corrected: 0, zeroed: 0, failedGames: [] });

  // MLB corrects: the second HR becomes a double, the SB is overturned.
  days[D] = [
    ev(101, "p-a", "HR", 1, D),
    ev(101, "p-a", "2B", 1, D),
    ev(101, "p-a", "AB", 4, D),
    ev(101, "p-b", "CS_B", 1, D), // p-b still in the game, SB key vanished
  ];
  const third = await syncDay(db, adapter, D);
  assert.equal(third.inserted, 2);  // 2B + CS_B are new keys
  assert.equal(third.corrected, 1); // HR 2 -> 1
  assert.equal(third.zeroed, 1);    // SB -> 0

  const totals = await playerTotals(db, ["p-a", "p-b"], D, D);
  assert.equal(totals.get("p-a")!.HR, 1);
  assert.equal(totals.get("p-a")!["2B"], 1);
  assert.equal(totals.get("p-b")!.CS_B, 1);
  assert.ok(!(totals.get("p-b")!.SB > 0));

  // Re-running the corrected day changes nothing further.
  const fourth = await syncDay(db, adapter, D);
  assert.deepEqual(fourth, { date: D, fetched: 4, inserted: 0, corrected: 0, zeroed: 0, failedGames: [] });
});

test("syncDay: a player missing from the fetch is never zeroed; foreign keys untouched", async () => {
  const { db } = await createTestDb();
  const D = "2027-05-02";
  // Ledger has p-x stats from game 201 and an event with a non-numeric
  // gamePk-style key (demo: keys are refused at append, F2).
  await appendStatEvents(db, [
    ev(201, "p-x", "HR", 1, D),
    { sourceEventKey: `import:9:p-x:HR`, gameDate: D, playerId: "p-x", stat: "HR", value: 3 },
  ]);
  // Feed returns nothing for game 201 (boxscore fetch failed / game absent).
  const adapter = fakeAdapter({ [D]: [ev(202, "p-y", "H", 2, D)] });
  const r = await syncDay(db, adapter, D);
  assert.equal(r.zeroed, 0);
  const totals = await playerTotals(db, ["p-x"], D, D);
  assert.equal(totals.get("p-x")!.HR, 4); // both events intact
});

test("runStatSync: gates on an in-season league, syncs live + sweep dates, respects freshness", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2027-05-10T18:00:00-04:00");
  const today = etDate(now);
  assert.equal(today, "2027-05-10");

  const days: Record<string, StatEvent[]> = {};
  for (let i = 0; i <= 7; i++) days[etDate(now, -i)] = [ev(300 + i, "p-z", "H", 1, etDate(now, -i))];
  const adapter = fakeAdapter(days);

  // No in-season league and no MLB game on the schedule mirror -> skipped entirely (statSyncSeason.test.ts: games wake it).
  const idle = await runStatSync(db, adapter, now);
  assert.equal(idle.skipped, "no_mlb_games");
  assert.equal(adapter.calls.length, 0);

  await seedLeague(db);

  // First run: everything is due (today, yesterday, sweep days 2..7).
  const full = await runStatSync(db, adapter, now);
  assert.equal(full.synced.length, 8);

  // Immediately again: nothing due.
  const again = await runStatSync(db, adapter, now + 60_000);
  assert.equal(again.skipped, "nothing_due");

  // 30 minutes later: only the live window (today + yesterday) is due.
  const live = await runStatSync(db, adapter, now + 30 * 60_000);
  assert.deepEqual(live.synced.map((s) => s.date).sort(), [etDate(now, -1), today].sort());

  // 21 hours later: sweep days come due again too (dates shift by a day).
  const nextDay = now + 21 * 3_600_000;
  for (let i = 0; i <= 7; i++) {
    const d = etDate(nextDay, -i);
    if (!days[d]) days[d] = [];
  }
  const sweep = await runStatSync(db, adapter, nextDay);
  assert.ok(sweep.synced.length >= DEFAULT_SYNC_CONFIG.sweepDays);

  // Ingest log has per-date bookkeeping.
  const [logRow] = await db.select().from(hostedIngestLog).where(eq(hostedIngestLog.gameDate, today));
  assert.ok(logRow.syncCount >= 2);
});

test("runStatSync: the in-game cadence refreshes today every tick while a game is live, and falls back to the live window after", async () => {
  const { db } = await createTestDb();
  await seedLeague(db);
  const now = Date.parse("2027-05-11T20:00:00-04:00");
  const today = etDate(now);
  const days: Record<string, StatEvent[]> = {};
  for (let i = 0; i <= 7; i++) days[etDate(now, -i)] = [ev(400 + i, "p-q", "H", 1, etDate(now, -i))];
  const adapter = fakeAdapter(days);
  let live = true;
  const cfg = { ...DEFAULT_SYNC_CONFIG, inGameMaxAgeMs: 4 * 60_000, liveCheck: async (_db: any, d: string) => live && d === today };
  await runStatSync(db, adapter, now, cfg);
  adapter.calls.length = 0;
  // Five minutes on, a game in progress: today is due again; yesterday is not.
  const r1 = await runStatSync(db, adapter, now + 5 * 60_000, cfg);
  assert.deepEqual(r1.synced.map((s) => s.date), [today]);
  // Games over: five minutes later nothing is due; the 25 minute live window applies again.
  live = false;
  const r2 = await runStatSync(db, adapter, now + 10 * 60_000, cfg);
  assert.equal(r2.skipped, "nothing_due");
  const r3 = await runStatSync(db, adapter, now + 31 * 60_000, cfg);
  assert.deepEqual(r3.synced.map((s) => s.date).sort(), [etDate(now, -1), today].sort());
  // No in-game window configured (Statcast): a live game changes nothing.
  live = true;
  const r4 = await runStatSync(db, adapter, now + 36 * 60_000, { ...DEFAULT_SYNC_CONFIG, inGameMaxAgeMs: undefined, liveCheck: async () => true });
  assert.equal(r4.skipped, "nothing_due");
});

test("runStatSync: reports the dates whose ledger changed under a finished day, never today's live inserts (P0, Sep 26 2026)", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2027-05-10T18:00:00-04:00");
  const days: Record<string, StatEvent[]> = {};
  for (let i = 0; i <= 7; i++) days[etDate(now, -i)] = [ev(400 + i, "p-c", "H", 1, etDate(now, -i))];
  const adapter = fakeAdapter(days);
  await seedLeague(db);
  const first = await runStatSync(db, adapter, now);
  assert.deepEqual(first.changed.sort(), Array.from({ length: 7 }, (_, i) => etDate(now, -(i + 1))).sort(), "a late event on a finished day counts; today's is live scoring");
  // A sweep day's value drifts; 21 hours later the sweep corrects it and names the date.
  const drifted = etDate(now, -5);
  days[drifted] = [ev(405, "p-c", "H", 3, drifted)];
  const later = now + 21 * 3_600_000;
  for (let i = 0; i <= 7; i++) if (!days[etDate(later, -i)]) days[etDate(later, -i)] = [];
  const sweep = await runStatSync(db, adapter, later);
  assert.deepEqual(sweep.changed, [drifted]);
  assert.equal(sweep.synced.find((s) => s.date === drifted)?.corrected, 1);
  assert.equal(changedDates([{ date: "2027-05-01", fetched: 1, inserted: 0, corrected: 0, zeroed: 0, failedGames: [] }], "2027-05-10").length, 0);
});

test("runStatSync: a game still live past midnight ET keeps yesterday on the in-game cadence", async () => {
  const { db } = await createTestDb();
  await seedLeague(db);
  // 12:30 AM ET: a 10 PM ET first pitch from yesterday is still being played.
  const now = Date.parse("2027-05-12T00:30:00-04:00");
  const today = etDate(now);
  const yesterday = etDate(now, -1);
  const days: Record<string, StatEvent[]> = {};
  for (let i = 0; i <= 7; i++) days[etDate(now, -i)] = [ev(500 + i, "p-q", "H", 1, etDate(now, -i))];
  const adapter = fakeAdapter(days);
  const cfg = { ...DEFAULT_SYNC_CONFIG, inGameMaxAgeMs: 4 * 60_000, liveCheck: async (_db: any, d: string) => d === yesterday };
  await runStatSync(db, adapter, now, cfg);
  // Five minutes on: yesterday is due again (its game is live); today, with nothing live, is not.
  const r1 = await runStatSync(db, adapter, now + 5 * 60_000, cfg);
  assert.deepEqual(r1.synced.map((s) => s.date), [yesterday]);
  assert.ok(!r1.synced.some((s) => s.date === today));
});
