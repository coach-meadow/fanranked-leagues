import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters, hostedLineups } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims, hostedTrades } from "../../shared/models/hostedTransactions";
import { proposeTrade, acceptTrade, processTradeWindows } from "./transactionEngine";
import { runWithClock } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { eq } from "drizzle-orm";
import { resetSchemaProbe } from "./schemaProbe";
import { weekLock, lockedIdsFor, weekLockNote, isWeekly, NOT_WEEKLY, teamLockAtMs, playerUpcomingLockAt, calendarLockWindows, lockWindows, lineupWriteFor } from "./weeklyRoster";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { resolveRules, weekWindowOf } from "../../shared/hosted/rules";
import { deferredMoveAt } from "../../shared/hosted/waivers";
import { queueDynastyMove } from "./fun/dynastyMoves";
import { scoresByDay } from "./dayLineups";
import { etMidnightMs } from "../../shared/hosted/etTime";

const T = (iso: string) => Date.parse(iso);
const SLOTS = { C: 1, "1B": 1, OF: 2, UTIL: 1, SP: 2, BN: 3 };

async function seed(d: any, cadence: "daily" | "weekly") {
  const [league] = await d.insert(hostedLeagues).values({ name: "Weekly", kind: "dynasty", commissionerUserId: "u-c", teamCount: 2, seasonYear: 2026, inviteCode: `wk-${cadence}`, state: "in_season", settings: { scoring: { format: "h2h_categories" }, roster: { slots: SLOTS }, rules: { lineups: { cadence, lock: "first_pitch" } }, waivers: { mode: "continual", freeAgents: "claim", addEffective: "same_day", postDropDays: 0, minBid: 0 } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "u-a", claimToken: `wa-${cadence}`, draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "u-b", claimToken: `wb-${cadence}`, draftPosition: 2 }]).returning();
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, startsOn: "2026-09-21", endsOn: "2026-09-27", franchiseA: A.id, franchiseB: B.id, status: "scheduled", seasonYear: 2026 },
    { leagueId: league.id, week: 2, startsOn: "2026-09-28", endsOn: "2026-10-04", franchiseA: B.id, franchiseB: A.id, status: "scheduled", seasonYear: 2026 },
  ]);
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "p1", slot: "C" }, { leagueId: league.id, franchiseId: A.id, playerId: "p2", slot: "BN" }]);
  return { league, A, B };
}

test("weekly roster: the week locks at its first pitch and reopens the day after it ends; moves queue for the next week", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, A } = await seed(d, "weekly");
  assert.equal(isWeekly(league), true);
  assert.equal(scoresByDay(league), true, "a weekly league scores by day too; nothing moves inside a locked week");
  // Monday's first pitch is 1:05 pm ET; the schedule table is empty in tests, so the lock comes from the dep.
  const deps = { lockAt: async () => T("2026-09-21T17:05:00Z") };
  // Sunday before week 1: nothing to lock, moves run now.
  const before = await weekLock(d, league, T("2026-09-20T15:00:00Z"), deps);
  assert.deepEqual([before.weekly, before.locked, before.week, before.nextStartsOn, before.effectiveAt], [true, false, null, "2026-09-21", null]);
  // Monday morning of week 1, before first pitch: open. A move now counts for the week that is about to begin.
  const monday = await weekLock(d, league, T("2026-09-21T12:00:00Z"), deps);
  assert.deepEqual([monday.locked, monday.week, monday.startsOn, monday.endsOn, monday.reopensOn, monday.nextStartsOn], [false, 1, "2026-09-21", "2026-09-27", "2026-09-28", "2026-09-28"]);
  assert.equal((await lockedIdsFor(d, league, ["p1", "p2"], { nowMs: T("2026-09-21T12:00:00Z"), wl: monday })).size, 0);
  // Wednesday: locked, everyone; a move lands five minutes past ET midnight on the next Monday.
  const wed = await weekLock(d, league, T("2026-09-23T20:00:00Z"), deps);
  assert.equal(wed.locked, true);
  assert.equal(wed.effectiveAt, etMidnightMs("2026-09-28") + 5 * 60_000);
  assert.deepEqual([...(await lockedIdsFor(d, league, ["p1", "p2"], { nowMs: T("2026-09-23T20:00:00Z"), wl: wed }))].sort(), ["p1", "p2"]);
  assert.equal(weekLockNote(wed), "Lineups are locked for the week. Moves you make now take effect Mon, Sep 28.");
  // The queued drop carries the week's effective time, not tomorrow's.
  const q = await queueDynastyMove(d, league, { id: A.id, name: "A" }, { drop: "p2" }, T("2026-09-23T20:00:00Z"), { names: async () => ({ p2: "Bench Guy" }), processAfterMs: wed.effectiveAt! });
  assert.equal(q.problem, null);
  assert.equal(q.body!.processAt, new Date(wed.effectiveAt!).toISOString());
  const [claim] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(new Date(claim.processAfter).getTime(), wed.effectiveAt);
  // Monday 00:30 ET of week 2 (04:30Z): week 2 contains the day and its first pitch has not come, so lineups are open again.
  const reopen = await weekLock(d, league, T("2026-09-28T04:30:00Z"), { lockAt: async () => T("2026-09-28T17:05:00Z") });
  assert.deepEqual([reopen.locked, reopen.week, reopen.nextStartsOn], [false, 2, "2026-10-05"]);
  // Past the schedule: nothing locks.
  const after = await weekLock(d, league, T("2026-10-10T15:00:00Z"), deps);
  assert.deepEqual([after.locked, after.week, after.nextStartsOn], [false, null, null]);
});

test("weekly roster: a daily league never comes through the week lock", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, "daily");
  assert.deepEqual(await weekLock(d, league, T("2026-09-23T20:00:00Z")), NOT_WEEKLY);
  assert.equal((await lockedIdsFor(d, league, ["p1"], { nowMs: T("2026-09-23T20:00:00Z") })).size, 0, "no MLB schedule in the test db, so nobody has a game under way");
  void hostedLineups;
});

// L4: the team-day view, the slot move and Start Active Players all call lockedIdsFor with the day
// in question, so these answers are what the page shows and what the move enforces, for both kinds of league.
test("lineup lock: view and move agree in a weekly-lock and a daily-lock league", async () => {
  for (const cadence of ["weekly", "daily"] as const) {
    resetSchemaProbe();
    const { db, client } = await createTestDb();
    const d: any = db;
    const { league } = await seed(d, cadence);
    // p1 plays for the Dodgers, whose game Wednesday started at 6:10 pm ET; p2 plays for the Yankees, off that day.
    await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('p1','Dodger','LAD','{C}'), ('p2','Yankee','NYY','{1B}')`);
    await d.insert(hostedDaySchedule).values({ gamePk: 800001, gameDate: "2026-09-23", homeTeamId: 119, awayTeamId: 121, startUtc: new Date("2026-09-23T22:10:00Z") });
    const now = T("2026-09-23T23:00:00Z");
    // The week is still open (its lock comes later in this test), so a weekly league never applies the per-player lock.
    const wl = await weekLock(d, league, now, { lockAt: async () => T("2026-09-24T17:05:00Z") });
    const lockedOn = async (date: string) => [...(await lockedIdsFor(d, league, ["p1", "p2"], { date, nowMs: now, wl }))].sort();
    if (cadence === "weekly") {
      assert.deepEqual(await lockedOn("2026-09-23"), [], "an open week: nobody is locked today, though the Dodgers have started");
      assert.deepEqual(await lockedOn("2026-09-25"), []);
      // Once the week locks, every day in it reads locked, the days ahead included; the next week is open.
      const locked = await weekLock(d, league, now, { lockAt: async () => T("2026-09-21T17:05:00Z") });
      assert.deepEqual([...(await lockedIdsFor(d, league, ["p1", "p2"], { date: "2026-09-25", nowMs: now, wl: locked }))].sort(), ["p1", "p2"]);
      assert.deepEqual([...(await lockedIdsFor(d, league, ["p1", "p2"], { date: "2026-09-28", nowMs: now, wl: locked }))], []);
      // L10: an open week tells the page when it locks.
      assert.equal(playerUpcomingLockAt(league, wl, "2026-09-23", now, []), T("2026-09-24T17:05:00Z"));
    } else {
      assert.deepEqual(await lockedOn("2026-09-23"), ["p1"], "today: the Dodger whose game started");
      assert.deepEqual(await lockedOn("2026-09-25"), [], "a day ahead is open");
      // L10: the Yankee has no game; a Dodger game still ahead locks at its first pitch.
      const games = [{ startUtc: new Date("2026-09-23T23:40:00Z"), gameDate: "2026-09-23" }];
      assert.equal(playerUpcomingLockAt(league, wl, "2026-09-23", T("2026-09-23T20:00:00Z"), games), T("2026-09-23T23:40:00Z"));
      assert.equal(playerUpcomingLockAt(league, wl, "2026-09-23", T("2026-09-23T20:00:00Z"), []), null);
    }
    assert.deepEqual(await lockedOn("2026-09-22"), ["p1", "p2"], "a past day is over in both");
  }
});

test("lineup lock: a fixed lock hour locks every team at that time", () => {
  const rules = resolveRules({ lineups: { cadence: "daily", lock: "13:00" } });
  // 1 pm Eastern on Sep 23 2026 (EDT) is 17:00Z, whatever the games.
  assert.equal(teamLockAtMs(rules, "2026-09-23", [{ startUtc: new Date("2026-09-23T23:10:00Z"), gameDate: "2026-09-23" }]), T("2026-09-23T17:00:00Z"));
  const firstPitch = resolveRules({ lineups: { cadence: "daily", lock: "first_pitch" } });
  assert.equal(teamLockAtMs(firstPitch, "2026-09-23", [{ startUtc: new Date("2026-09-23T23:10:00Z"), gameDate: "2026-09-23" }, { startUtc: new Date("2026-09-23T17:05:00Z"), gameDate: "2026-09-23" }]), T("2026-09-23T17:05:00Z"), "a doubleheader locks at the first game");
});

/**
 * A weekly No Review league with weeks Jun 8-14 and Jun 15-21 2026 and the given games, and a trade of wa for wb
 * accepted Monday Jun 8 at 10 am ET, before any first pitch that week.
 */
async function weeklyTradeAcceptedMonday(code: string, games: { gamePk: number; gameDate: string; startUtc: string }[]) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d = db as unknown as HostedDb;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('wa','Weekly A','NYY','{OF}'), ('wb','Weekly B','SEA','{OF}') ON CONFLICT DO NOTHING`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Weekly Trades", kind: "dynasty", commissionerUserId: "u-c", teamCount: 4, seasonYear: 2026, inviteCode: code, state: "in_season", settings: { trades: { review: "none" }, rules: { lineups: { cadence: "weekly", lock: "first_pitch" } } } }).returning();
  const fs = await d.insert(hostedFranchises).values(Array.from({ length: 4 }, (_, i) => ({ leagueId: league.id, name: `T${i}`, userId: `u-t${i}`, claimToken: `${code}-${i}`, draftPosition: i + 1 }))).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: fs[0].id, playerId: "wa", slot: "BN", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: fs[1].id, playerId: "wb", slot: "BN", acquiredVia: "draft" },
  ]);
  for (const [week, startsOn, endsOn] of [[1, "2026-06-08", "2026-06-14"], [2, "2026-06-15", "2026-06-21"]] as const) {
    await d.insert(hostedMatchups).values([
      { leagueId: league.id, week, startsOn, endsOn, franchiseA: fs[0].id, franchiseB: fs[1].id, status: "scheduled", seasonYear: 2026 },
      { leagueId: league.id, week, startsOn, endsOn, franchiseA: fs[2].id, franchiseB: fs[3].id, status: "scheduled", seasonYear: 2026 },
    ]);
  }
  await d.insert(hostedDaySchedule).values(games.map((g) => ({ ...g, homeTeamId: 147, awayTeamId: 136, startUtc: new Date(g.startUtc) })));
  const owner = async (pid: string) => (await d.select().from(hostedRosters).where(eq(hostedRosters.playerId, pid)))[0].franchiseId;
  const tradeRow = async (id: string) => (await d.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0] as { status: string; payload: { heldFor?: string; effectiveOn?: string } };
  const mon10 = T("2026-06-08T14:00:00Z");
  const trade = await runWithClock(mon10, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: fs[0].id, nowMs: mon10, assets: [
    { from: fs[0].id, to: fs[1].id, kind: "player" as const, playerId: "wa" },
    { from: fs[1].id, to: fs[0].id, kind: "player" as const, playerId: "wb" },
  ] }));
  const res: Record<string, unknown> = await runWithClock(mon10, () => acceptTrade(d, trade.id, fs[1].id, mon10));
  return { d, client, league, fs, trade, res, owner, tradeRow };
}

test("a trade that goes final before the week locks waits for the next week (audit W017)", async () => {
  // A game each Monday at 7:05 pm ET: the week's lineups lock then. The trade is final at once (No Review) Monday at
  // 10 am; the week locks that night, before the players could move after midnight, so it waits for the next week
  // from the start and the league is told so.
  const { d, client, league, fs, trade, res, owner, tradeRow } = await weeklyTradeAcceptedMonday("wk-trade", [
    { gamePk: 990001, gameDate: "2026-06-08", startUtc: "2026-06-08T23:05:00Z" },
    { gamePk: 990002, gameDate: "2026-06-15", startUtc: "2026-06-15T23:05:00Z" },
  ]);
  assert.deepEqual([res.status, res.effectiveOn, res.heldFor], ["accepted", "2026-06-15", "week"]);
  const chat: string[] = (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((c: { body: string }) => c.body);
  assert.ok(chat.some((b) => /takes effect Mon, Jun 15, when the week's lineups reopen\./.test(b)), JSON.stringify(chat));
  assert.ok(!chat.some((b) => /after midnight Eastern/.test(b)), JSON.stringify(chat));
  // Tuesday 12:15 am: still parked for the next week, nothing moves mid-week.
  const tue = T("2026-06-09T04:15:00Z");
  assert.equal((await runWithClock(tue, () => processTradeWindows(d, league.id, tue))).executed, 0);
  const parked = await tradeRow(trade.id);
  assert.deepEqual([parked.status, parked.payload.heldFor, parked.payload.effectiveOn], ["accepted", "week", "2026-06-15"]);
  assert.equal(await owner("wa"), fs[0].id);
  // The next Monday, 12:15 am ET, before that week locks: the players move.
  const nextMon = T("2026-06-15T04:15:00Z");
  assert.equal((await runWithClock(nextMon, () => processTradeWindows(d, league.id, nextMon))).executed, 1);
  assert.equal(await owner("wa"), fs[1].id);
  assert.equal(await owner("wb"), fs[0].id);
  await client.close?.();
});

test("a next-day trade whose week locks earlier than the schedule said waits for the next week at the sweep (audit W017)", async () => {
  // At accept the week's first game is Tuesday night, so Tuesday's boundary is open and the trade is held for the day.
  const { d, client, league, trade, res, tradeRow } = await weeklyTradeAcceptedMonday("wk-trade-moved", [
    { gamePk: 990011, gameDate: "2026-06-09", startUtc: "2026-06-09T23:05:00Z" },
    { gamePk: 990012, gameDate: "2026-06-15", startUtc: "2026-06-15T23:05:00Z" },
  ]);
  assert.deepEqual([res.status, res.effectiveOn, res.heldFor], ["accepted", "2026-06-09", "day"]);
  // A game added Monday night locks the week before the sweep: the sweep parks the trade for the next week instead.
  await d.insert(hostedDaySchedule).values({ gamePk: 990013, gameDate: "2026-06-08", homeTeamId: 147, awayTeamId: 136, startUtc: new Date("2026-06-08T23:05:00Z") });
  const tue = T("2026-06-09T04:15:00Z");
  assert.equal((await runWithClock(tue, () => processTradeWindows(d, league.id, tue))).executed, 0);
  const parked = await tradeRow(trade.id);
  assert.deepEqual([parked.status, parked.payload.heldFor, parked.payload.effectiveOn], ["accepted", "week", "2026-06-15"]);
  await client.close?.();
});

test("LU4: a roto league set to Weekly, with no matchup schedule, locks on the calendar's weeks", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const calendar = { openingDay: "2026-03-26", seasonEnd: "2026-09-27" };
  const [league] = await d.insert(hostedLeagues).values({ name: "Weekly Roto", kind: "dynasty", commissionerUserId: "u-c", teamCount: 2, seasonYear: 2026, inviteCode: "wk-roto", state: "in_season", settings: { scoring: { format: "roto_5x5" }, calendar, roster: { slots: SLOTS }, rules: { lineups: { cadence: "weekly", lock: "first_pitch" } } } }).returning();
  // Monday weeks from the week holding Opening Day (a Thursday) through Season Ends, clipped to the season.
  const weeks = calendarLockWindows(league);
  assert.deepEqual(weeks[0], { week: 1, startsOn: "2026-03-26", endsOn: "2026-03-29" });
  assert.deepEqual(weeks[1], { week: 2, startsOn: "2026-03-30", endsOn: "2026-04-05" });
  assert.equal(weeks[weeks.length - 1].endsOn, "2026-09-27");
  const deps = { lockAt: async () => T("2026-09-21T17:05:00Z") };
  // Monday morning: the week has not locked. Wednesday: the whole lineup is locked and moves wait for Mon, Sep 28.
  const monday = await weekLock(d, league, T("2026-09-21T12:00:00Z"), deps);
  assert.deepEqual([monday.locked, monday.startsOn, monday.endsOn], [false, "2026-09-21", "2026-09-27"]);
  const wed = await weekLock(d, league, T("2026-09-23T20:00:00Z"), deps);
  assert.equal(wed.locked, true, "it used to lock nothing without a schedule");
  assert.equal(wed.effectiveAt, etMidnightMs("2026-09-28") + 5 * 60_000);
  assert.deepEqual([...(await lockedIdsFor(d, league, ["p1", "p2"], { nowMs: T("2026-09-23T20:00:00Z"), wl: wed }))].sort(), ["p1", "p2"]);
  // A monthly scoring period with cadence Period locks once per month.
  const monthly = calendarLockWindows({ ...league, settings: { ...league.settings, schedule: { period: { kind: "monthly" } } } });
  assert.deepEqual(monthly.slice(0, 2).map((w) => [w.startsOn, w.endsOn]), [["2026-03-26", "2026-04-30"], ["2026-05-01", "2026-05-31"]]);
});

// A two-week playoff round is one matchup but locks
// like back-to-back weeks. The lock of each window is its first day's 1:05 pm ET first pitch.
const lockAtStart = { lockAt: async (_r: unknown, startsOn: string) => T(`${startsOn}T17:05:00Z`) };

async function seedRound(d: any, cadence: "daily" | "weekly", roundDays: 7 | 14) {
  const [league] = await d.insert(hostedLeagues).values({ name: "Round", kind: "dynasty", commissionerUserId: "u-c", teamCount: 2, seasonYear: 2026, inviteCode: `rd-${cadence}-${roundDays}`, state: "in_season", settings: { scoring: { format: "h2h_categories" }, roster: { slots: SLOTS }, rules: { lineups: { cadence, lock: "first_pitch" } }, waivers: { mode: "continual", freeAgents: "claim", addEffective: "same_day", postDropDays: 0, minBid: 0 } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "u-a", claimToken: `ra-${cadence}-${roundDays}`, draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "u-b", claimToken: `rb-${cadence}-${roundDays}`, draftPosition: 2 }]).returning();
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, startsOn: "2026-09-07", endsOn: "2026-09-13", franchiseA: A.id, franchiseB: B.id, status: "final", seasonYear: 2026 },
    { leagueId: league.id, week: 2, startsOn: "2026-09-14", endsOn: roundDays === 14 ? "2026-09-27" : "2026-09-20", franchiseA: A.id, franchiseB: B.id, status: "scheduled", playoffRound: 1, seasonYear: 2026 },
  ]);
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "p1", slot: "C" }, { leagueId: league.id, franchiseId: A.id, playerId: "p2", slot: "BN" }]);
  return { league, A };
}

test("LU9: a two-week playoff round locks week by week; a lineup change before week 2's lock counts, and a week 1 move lands in week 2", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, A } = await seedRound(d, "weekly", 14);
  // Wednesday of the round's first week: locked for that week only. Moves land Mon, Sep 21, the round's second week.
  const wed = await weekLock(d, league, T("2026-09-16T20:00:00Z"), lockAtStart);
  assert.deepEqual([wed.locked, wed.week, wed.startsOn, wed.endsOn, wed.reopensOn, wed.nextStartsOn], [true, 2, "2026-09-14", "2026-09-20", "2026-09-21", "2026-09-21"], "it used to hold the whole round, Sep 14 to 27");
  assert.equal(wed.effectiveAt, etMidnightMs("2026-09-21") + 5 * 60_000, "it used to land on Sep 28, after the round");
  assert.equal(weekLockNote(wed), "Lineups are locked for the week. Moves you make now take effect Mon, Sep 21.");
  // A move queued in week 1 runs at the start of week 2.
  const q = await queueDynastyMove(d, league, { id: A.id, name: "A" }, { drop: "p2" }, T("2026-09-16T20:00:00Z"), { names: async () => ({ p2: "Bench Guy" }), processAfterMs: wed.effectiveAt! });
  assert.equal(q.problem, null);
  assert.equal(q.body!.processAt, new Date(etMidnightMs("2026-09-21") + 5 * 60_000).toISOString());
  // An add made in week 1 waits for week 2 too (shared/hosted/waivers.ts deferredMoveAt reads the same week lock).
  assert.equal(deferredMoveAt(wed, T("2026-09-16T20:00:00Z")), etMidnightMs("2026-09-21") + 5 * 60_000);
  // In week 1 the lineup for week 2's first day is a plan; a later day of week 2 is not taken yet.
  assert.deepEqual(lineupWriteFor(league, wed, "2026-09-21", T("2026-09-16T20:00:00Z")), { ahead: true, refusal: null });
  assert.notEqual(lineupWriteFor(league, wed, "2026-09-23", T("2026-09-16T20:00:00Z")).refusal, null);
  // Monday morning of week 2, before its first pitch: open again, so a lineup change now counts for week 2.
  const mon = await weekLock(d, league, T("2026-09-21T12:00:00Z"), lockAtStart);
  assert.deepEqual([mon.locked, mon.week, mon.startsOn, mon.endsOn, mon.lockAt], [false, 2, "2026-09-21", "2026-09-27", T("2026-09-21T17:05:00Z")]);
  assert.equal((await lockedIdsFor(d, league, ["p1", "p2"], { nowMs: T("2026-09-21T12:00:00Z"), wl: mon })).size, 0, "the round used to stay locked from Sep 14");
  assert.deepEqual(lineupWriteFor(league, mon, "2026-09-21", T("2026-09-21T12:00:00Z")), { ahead: false, refusal: null });
  // After week 2's first pitch it locks for the rest of the round; moves then wait for the day after the round.
  const thu = await weekLock(d, league, T("2026-09-24T20:00:00Z"), lockAtStart);
  assert.deepEqual([thu.locked, thu.startsOn, thu.endsOn, thu.nextStartsOn], [true, "2026-09-21", "2026-09-27", "2026-09-28"]);
  assert.deepEqual([...(await lockedIdsFor(d, league, ["p1", "p2"], { nowMs: T("2026-09-24T20:00:00Z"), wl: thu }))].sort(), ["p1", "p2"]);
  // The add limit counts the same weeks inside the round.
  assert.deepEqual(weekWindowOf("2026-09-16", league), { from: wed.startsOn, to: wed.endsOn });
  assert.deepEqual(weekWindowOf("2026-09-24", league), { from: thu.startsOn, to: thu.endsOn });
});

test("LU9: a one-week playoff round and a daily-lock league are unchanged", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const one = (await seedRound(d, "weekly", 7)).league;
  const wed = await weekLock(d, one, T("2026-09-16T20:00:00Z"), lockAtStart);
  assert.deepEqual([wed.locked, wed.week, wed.startsOn, wed.endsOn, wed.nextStartsOn], [true, 2, "2026-09-14", "2026-09-20", "2026-09-21"]);
  const daily = (await seedRound(d, "daily", 14)).league;
  assert.deepEqual(await weekLock(d, daily, T("2026-09-16T20:00:00Z"), lockAtStart), NOT_WEEKLY);
  assert.equal((await lockedIdsFor(d, daily, ["p1", "p2"], { nowMs: T("2026-09-16T20:00:00Z") })).size, 0, "a daily league locks by each player's own game; none is on the test schedule");
});

test("LU9: lockWindows cuts only a playoff round longer than a week, where the league locks by the week", () => {
  const lg = (lineups: Record<string, unknown>, period?: unknown) => ({ settings: { rules: { lineups }, ...(period ? { schedule: { period } } : {}) } });
  const span = (list: { startsOn: string; endsOn: string; part?: number }[]) => list.map((w) => `${w.startsOn}..${w.endsOn}${w.part ? `#${w.part}` : ""}`);
  const regular = { week: 1, startsOn: "2026-07-13", endsOn: "2026-07-26" }; // a joined All-Star week: one lock, as planned
  const round = { week: 9, startsOn: "2026-09-14", endsOn: "2026-09-27", playoffRound: 1 };
  const final = { week: 10, startsOn: "2026-09-28", endsOn: "2026-10-04", playoffRound: 2 };
  const WEEKLY = { cadence: "weekly", lock: "first_pitch" };
  assert.deepEqual(span(lockWindows(lg(WEEKLY), [regular, round, final])), ["2026-07-13..2026-07-26", "2026-09-14..2026-09-20#1", "2026-09-21..2026-09-27#2", "2026-09-28..2026-10-04"]);
  assert.deepEqual(lockWindows(lg(WEEKLY), [round]).map((w) => w.week), [9, 9], "both weeks keep the round's week number");
  // A three-week round starting on a Wednesday in a Monday league: cut on Mondays, as the add limit counts.
  assert.deepEqual(span(lockWindows(lg(WEEKLY), [{ week: 9, startsOn: "2026-09-16", endsOn: "2026-10-06", playoffRound: 1 }])), ["2026-09-16..2026-09-20#1", "2026-09-21..2026-09-27#2", "2026-09-28..2026-10-04#3", "2026-10-05..2026-10-06#4"]);
  // A lineup set once per weekly scoring period locks the round week by week too; once per longer period keeps it whole.
  assert.deepEqual(span(lockWindows(lg({ cadence: "period" }), [round])), ["2026-09-14..2026-09-20#1", "2026-09-21..2026-09-27#2"]);
  assert.deepEqual(span(lockWindows(lg({ cadence: "period" }, { kind: "biweekly", startDay: 1 }), [round])), ["2026-09-14..2026-09-27"]);
});

test("Extra Lock Days: a weekly league with Friday cut locks Monday to Thursday and Friday to Sunday, and moves land at the next lock", async () => {
  const lg = (lineups: Record<string, unknown>, period?: unknown) => ({ settings: { rules: { lineups }, ...(period ? { schedule: { period } } : {}) } });
  const span = (list: { startsOn: string; endsOn: string; part?: number }[]) => list.map((w) => `${w.startsOn}..${w.endsOn}${w.part ? `#${w.part}` : ""}`);
  const TWICE = { cadence: "weekly", lock: "first_pitch", lockDays: [5] };
  const week = { week: 1, startsOn: "2026-09-21", endsOn: "2026-09-27" };
  assert.deepEqual(span(lockWindows(lg(TWICE), [week])), ["2026-09-21..2026-09-24#1", "2026-09-25..2026-09-27#2"]);
  assert.deepEqual(lockWindows(lg(TWICE), [week]).map((w) => w.week), [1, 1], "both halves keep the matchup's week");
  // A joined All-Star week locks on every Monday and Friday in it; a long playoff round's weeks are each cut in two.
  assert.deepEqual(span(lockWindows(lg(TWICE), [{ week: 2, startsOn: "2026-07-13", endsOn: "2026-07-26" }])), ["2026-07-13..2026-07-16#1", "2026-07-17..2026-07-19#2", "2026-07-20..2026-07-23#3", "2026-07-24..2026-07-26#4"]);
  assert.deepEqual(span(lockWindows(lg(TWICE), [{ week: 9, startsOn: "2026-09-14", endsOn: "2026-09-27", playoffRound: 1 }])), ["2026-09-14..2026-09-17#1", "2026-09-18..2026-09-20#2", "2026-09-21..2026-09-24#3", "2026-09-25..2026-09-27#4"]);
  // Monday, Wednesday and Friday: three periods a week; a long playoff round's parts stay unique.
  assert.deepEqual(span(lockWindows(lg({ ...TWICE, lockDays: [5, 3] }), [week])), ["2026-09-21..2026-09-22#1", "2026-09-23..2026-09-24#2", "2026-09-25..2026-09-27#3"]);
  assert.deepEqual(span(lockWindows(lg({ ...TWICE, lockDays: [3, 5] }), [{ week: 9, startsOn: "2026-09-14", endsOn: "2026-09-27", playoffRound: 1 }])).map((x) => x.split("#")[1]), ["1", "2", "3", "4", "5", "6"]);
  // A short opening week that starts on a Thursday locks Thursday and again Friday.
  assert.deepEqual(span(lockWindows(lg(TWICE), [{ week: 1, startsOn: "2026-03-26", endsOn: "2026-03-29" }])), ["2026-03-26..2026-03-26#1", "2026-03-27..2026-03-29#2"]);
  // Not a weekly deadline, or the start day itself: once a week as before.
  assert.deepEqual(span(lockWindows(lg({ ...TWICE, cadence: "period" }), [week])), ["2026-09-21..2026-09-27"]);
  assert.deepEqual(span(lockWindows(lg({ ...TWICE, lockDays: [1] }), [week])), ["2026-09-21..2026-09-27"]);
  // A Semi-Weekly scoring period with a weekly deadline: calendar weeks, each cut on the second lock day.
  assert.deepEqual(span(lockWindows(lg({ ...TWICE, lockDays: [4] }, { kind: "semiweekly", startDay: 1, splitDay: 5 }), [{ week: 1, startsOn: "2026-09-21", endsOn: "2026-09-24" }, { week: 2, startsOn: "2026-09-25", endsOn: "2026-09-27" }])), ["2026-09-21..2026-09-23#1", "2026-09-24..2026-09-27#2"]);

  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, "weekly");
  const twice = { ...league, settings: { ...league.settings, rules: { lineups: TWICE } } };
  await d.update(hostedLeagues).set({ settings: twice.settings }).where(eq(hostedLeagues.id, league.id));
  // Each period locks at its first day's 1:05 pm ET first pitch (the schedule table is empty in tests, so a dep).
  const deps = { lockAt: async (_r: unknown, startsOn: string) => T(`${startsOn}T17:05:00Z`) };
  const wed = await weekLock(d, twice, T("2026-09-23T20:00:00Z"), deps);
  assert.deepEqual([wed.locked, wed.week, wed.startsOn, wed.endsOn, wed.reopensOn, wed.nextStartsOn, wed.unit], [true, 1, "2026-09-21", "2026-09-24", "2026-09-25", "2026-09-25", "period"]);
  assert.equal(wed.effectiveAt, etMidnightMs("2026-09-25") + 5 * 60_000, "a move made Wednesday lands Friday");
  assert.equal(weekLockNote(wed), "Lineups are locked for the period. Moves you make now take effect Fri, Sep 25.");
  const friMorning = await weekLock(d, twice, T("2026-09-25T14:00:00Z"), deps);
  assert.deepEqual([friMorning.locked, friMorning.startsOn, friMorning.endsOn, friMorning.nextStartsOn], [false, "2026-09-25", "2026-09-27", "2026-09-28"]);
  const sat = await weekLock(d, twice, T("2026-09-26T20:00:00Z"), deps);
  assert.deepEqual([sat.locked, sat.nextStartsOn], [true, "2026-09-28"]);
});
