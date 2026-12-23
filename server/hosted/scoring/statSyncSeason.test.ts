/**
 * The stat sync runs during the MLB season. It used to skip every tick while no hosted league was
 * in season, which left Jul 19-20 2026 and the F3/F17 dates unsynced. Now a tick runs while a league that reads the
 * feed is in season, or while the schedule mirror lists an MLB game from today back through the sweep; the fun worker
 * keeps that mirror fresh with no league at all. Off-season (and in spring training, which the mirror never holds)
 * the tick still skips, with "no_mlb_games".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { runStatSync, etDate, DEFAULT_SYNC_CONFIG, activeKind } from "./statSync";
import { runFunTick } from "../fun/funWorker";
import type { StatEvent } from "./ledger";
import type { StatFeedAdapter } from "./ingest";

let uniq = 1;

function fakeAdapter(days: Record<string, StatEvent[]> = {}, name = "fake"): StatFeedAdapter & { calls: string[] } {
  const calls: string[] = [];
  return { name, calls, async fetchDayEvents(date: string) { calls.push(date); return days[date] ?? []; } };
}

const ev = (gamePk: number, pid: string, stat: string, value: number, date: string): StatEvent => ({
  sourceEventKey: `${gamePk}:${pid}:${stat}`, gameDate: date, gamePk, playerId: pid, stat, value,
});

async function seedLeague(db: any, state: string, kind = "dynasty") {
  await db.insert(hostedLeagues).values({
    name: "Season League", commissionerUserId: "commish", teamCount: 2, seasonYear: 2026,
    inviteCode: `season-${uniq++}`, state, kind, settings: {},
  });
}

async function seedGame(db: any, gamePk: number, gameDate: string, status = "Final") {
  await db.insert(hostedDaySchedule).values({ gamePk, gameDate, gameType: "R", homeTeamId: 147, awayTeamId: 111, status });
}

/** A statsapi schedule blob (hydrate=team) with one game per [date, gameType, status]. */
function scheduleBlob(games: [string, string, string][]) {
  return {
    dates: games.map(([date, gameType, status], i) => ({
      date,
      games: [{
        gamePk: 900_000 + i, gameType, gameDate: `${date}T23:05:00Z`, status: { detailedState: status },
        teams: { home: { team: { id: 147, abbreviation: "NYY" } }, away: { team: { id: 111, abbreviation: "BOS" } } },
      }],
    })),
  };
}

const deps = (blob: any) => ({ lookup: async () => new Map(), lineups: async () => null, scheduleFetcher: async () => blob }) as any;

test("no league in season, MLB games in the window: the fun worker mirrors the schedule and the sync runs (Jul 20 2026)", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2026-07-20T18:00:00-04:00");
  const today = etDate(now);
  // A league out of season (the Jul 2026 state: the last one had left) counts for nothing.
  await seedLeague(db, "offseason");

  const tick: any = await runFunTick(db as any, deps(scheduleBlob([[etDate(now, -1), "R", "Final"], [today, "R", "Scheduled"]])), now);
  assert.equal(tick.skipped, "no_active_leagues", "no fun league is active");
  assert.equal(tick.scheduleRows, 2, "the schedule refreshes anyway");

  const days: Record<string, StatEvent[]> = { [etDate(now, -1)]: [ev(900_000, "p-a", "H", 2, etDate(now, -1))] };
  const adapter = fakeAdapter(days);
  const r = await runStatSync(db, adapter, now);
  assert.equal(r.skipped, undefined);
  assert.equal(r.synced.length, DEFAULT_SYNC_CONFIG.sweepDays + 1, "live and sweep dates, as with a league in season");
  assert.ok(adapter.calls.includes(today) && adapter.calls.includes(etDate(now, -1)));
  assert.equal(r.synced.find((s) => s.date === etDate(now, -1))?.inserted, 1);

  // The cadences are unchanged: straight after, nothing is due.
  assert.equal((await runStatSync(db, adapter, now + 60_000)).skipped, "nothing_due");
});

test("no league and no MLB game in the window: the tick skips with no_mlb_games and fetches nothing", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2026-12-10T12:00:00-05:00");
  const adapter = fakeAdapter();

  // Off-season: the schedule fetch returns no games.
  const tick: any = await runFunTick(db as any, deps({ dates: [] }), now);
  assert.equal(tick.scheduleRows, 0);
  assert.equal((await runStatSync(db, adapter, now)).skipped, "no_mlb_games");

  // The last game a day past the sweep window does not wake it either.
  await seedGame(db, 1, etDate(now, -(DEFAULT_SYNC_CONFIG.sweepDays + 1)));
  const r = await runStatSync(db, adapter, now);
  assert.deepEqual(r, { skipped: "no_mlb_games", synced: [], changed: [] });
  assert.deepEqual(adapter.calls, []);
});

test("spring training never wakes the sync: the mirror holds regular season and postseason games only", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2027-03-05T15:00:00-05:00");
  const tick: any = await runFunTick(db as any, deps(scheduleBlob([[etDate(now, -1), "S", "Final"], [etDate(now), "S", "Scheduled"], [etDate(now), "E", "Scheduled"]])), now);
  assert.equal(tick.scheduleRows, 0);
  const adapter = fakeAdapter();
  assert.equal((await runStatSync(db, adapter, now)).skipped, "no_mlb_games");
  assert.deepEqual(adapter.calls, []);
});

test("a league in season runs the sync as before, games or none", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2026-12-10T12:00:00-05:00");
  await seedLeague(db, "in_season");
  const adapter = fakeAdapter();
  const r = await runStatSync(db, adapter, now);
  assert.equal(r.synced.length, DEFAULT_SYNC_CONFIG.sweepDays + 1);
});

test("Statcast's gate: a Long Ball league in season, or MLB games in its own (four-day) sweep window", async () => {
  const { db } = await createTestDb();
  const now = Date.parse("2026-08-10T12:00:00-04:00");
  const cfg = { ...DEFAULT_SYNC_CONFIG, sweepDays: 4, inGameMaxAgeMs: undefined, catchUpDays: undefined, resync: undefined, activeWhere: activeKind("long_ball") };
  const adapter = fakeAdapter({}, "statcast-fake");
  // A dynasty league in season is not one Statcast reads for; a game five days back is outside its window.
  await seedLeague(db, "in_season", "dynasty");
  await seedGame(db, 2, etDate(now, -5));
  assert.equal((await runStatSync(db, adapter, now, cfg)).skipped, "no_mlb_games");
  // The box-score sync's seven-day window does hold that game.
  assert.equal((await runStatSync(db, fakeAdapter(), now, { ...DEFAULT_SYNC_CONFIG, resync: undefined })).skipped, undefined);
  // A game inside the four days wakes Statcast with no Long Ball league at all.
  await seedGame(db, 3, etDate(now, -2));
  assert.equal((await runStatSync(db, adapter, now, cfg)).synced.length, 5);
  // And a Long Ball league in season runs it whatever the schedule says (unchanged).
  const { db: db2 } = await createTestDb();
  await seedLeague(db2, "in_season", "long_ball");
  assert.equal((await runStatSync(db2, fakeAdapter({}, "statcast-fake"), now, cfg)).synced.length, 5);
});
