/** *  - ING-1: a suspended game resumed on a later date keeps its whole line on the original date;
 *  - ING-2: a correction that removes a player's only stat is zeroed (the box score still lists him);
 *  - ING-4: a game the schedule now lists as Postponed or Cancelled has its stats on that date zeroed.
 * The statsapi adapter tests stub the global fetch; nothing reaches statsapi.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { syncDay, planDaySync, changedDates, resetStatSyncCache, resumedGameRescorer } from "./statSync";
import { playerTotals, playerTotalsByDay, appendStatEvents, type StatEvent } from "./ledger";
import { boxscoreToEvents, createStatsapiAdapter, asDayFetch, type DayFetch, type StatFeedAdapter } from "./ingest";
import { voidsGame } from "./ingestRules";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function fakeAdapter(days: Record<string, DayFetch>): StatFeedAdapter {
  return { name: "statsapi", fetchDayEvents: async (d: string) => days[d] ?? { events: [], failedGames: [] } };
}
const day = (events: StatEvent[], extra: Partial<DayFetch> = {}): DayFetch => ({ events, failedGames: [], ...extra });

test("ING-1: a suspended game resumed 19 days later keeps its whole final line on the original date", async () => {
  const { db } = await createTestDb();
  resetStatSyncCache();
  const D1 = "2027-05-01", D2 = "2027-05-20", PK = 900001;
  // Through five innings on D1: 1 for 2.
  const days: Record<string, DayFetch> = { [D1]: day(boxscoreToEvents(PK, D1, "p1", { atBats: 2, hits: 1, plateAppearances: 2 }, undefined)) };
  const adapter = fakeAdapter(days);
  await syncDay(db as any, adapter, D1);
  // The resumption date lists the game again with its cumulative box score: 3 for 4, a homer, 2 RBI.
  days[D2] = day(boxscoreToEvents(PK, D2, "p1", { atBats: 4, hits: 3, homeRuns: 1, rbi: 2, plateAppearances: 4 }, undefined));
  const a = await syncDay(db as any, adapter, D2);
  assert.deepEqual(a.otherDates, [D1], "the run reports the original date it wrote to");
  assert.equal(a.inserted, 2, "HR and RBI are new keys, written on D1");
  assert.equal(a.corrected, 3, "AB, H and PA are corrected against the D1 rows");
  const b = await syncDay(db as any, adapter, D2); // repeat live ticks write nothing
  assert.deepEqual([b.inserted, b.corrected, b.zeroed, b.otherDates], [0, 0, 0, undefined]);

  const tot = (await playerTotals(db as any, ["p1"], "2027-04-01", "2027-06-01")).get("p1");
  assert.deepEqual(tot, { AB: 4, H: 3, HR: 1, RBI: 2, PA: 4 }, "nothing lost, nothing counted twice");
  const byDay = await playerTotalsByDay(db as any, ["p1"], D1, D2);
  assert.deepEqual(byDay.get(D1)?.get("p1"), { AB: 4, H: 3, HR: 1, RBI: 2, PA: 4 });
  assert.equal(byDay.has(D2), false, "nothing is filed on the resumption date");

  // Weeks covering the original date are re-scored (SC1: the sync worker sends otherDates to resumedGameRescorer).
  assert.ok(changedDates([a], D2).includes(D1));

  // The correction sweep of D1 (the game listed there too, now final) changes nothing.
  days[D1] = day(boxscoreToEvents(PK, D1, "p1", { atBats: 4, hits: 3, homeRuns: 1, rbi: 2, plateAppearances: 4 }, undefined));
  resetStatSyncCache();
  const sweep = await syncDay(db as any, adapter, D1);
  assert.deepEqual([sweep.inserted, sweep.corrected, sweep.zeroed], [0, 0, 0]);

  // A later stat correction on the resumption date's box (a hit becomes an error) lands on D1.
  days[D2] = day(boxscoreToEvents(PK, D2, "p1", { atBats: 4, hits: 2, homeRuns: 1, rbi: 2, plateAppearances: 4 }, undefined));
  const c = await syncDay(db as any, adapter, D2);
  assert.equal(c.corrected, 1);
  assert.deepEqual(c.otherDates, [D1]);
  const after = await playerTotalsByDay(db as any, ["p1"], D1, D2);
  assert.equal(after.get(D1)?.get("p1")?.H, 2);
  assert.equal(after.has(D2), false);
});

test("ING-1: a game an older sync split across two dates folds back without double counting", async () => {
  const { db } = await createTestDb();
  resetStatSyncCache();
  const D1 = "2027-06-01", D2 = "2027-06-10", PK = 900002;
  // What the old sync left: the partial line on D1, the resumed game's new keys on D2, its grown keys dropped.
  await appendStatEvents(db as any, boxscoreToEvents(PK, D1, "p2", { atBats: 2, hits: 1, plateAppearances: 2 }, undefined));
  await appendStatEvents(db as any, boxscoreToEvents(PK, D2, "p2", { homeRuns: 1, rbi: 2 }, undefined));
  const adapter = fakeAdapter({ [D2]: day(boxscoreToEvents(PK, D2, "p2", { atBats: 4, hits: 3, homeRuns: 1, rbi: 2, plateAppearances: 4 }, undefined)) });
  const r = await syncDay(db as any, adapter, D2);
  assert.equal(r.corrected, 3);
  assert.equal(r.inserted, 0);
  assert.deepEqual((await playerTotals(db as any, ["p2"], D1, D2)).get("p2"), { AB: 4, H: 3, HR: 1, RBI: 2, PA: 4 });
});

test("ING-1: games without rows elsewhere sync on their own date as before", async () => {
  const { db } = await createTestDb();
  resetStatSyncCache();
  const D = "2027-07-01";
  const adapter = fakeAdapter({ [D]: day(boxscoreToEvents(700, D, "p3", { atBats: 4, hits: 1 }, undefined)) });
  const r = await syncDay(db as any, adapter, D);
  assert.deepEqual(r, { date: D, fetched: 2, inserted: 2, corrected: 0, zeroed: 0, failedGames: [] });
  assert.deepEqual((await playerTotalsByDay(db as any, ["p3"], D, D)).get(D)?.get("p3"), { AB: 4, H: 1 });
});

test("ING-2: a correction that removes a player's only stat is zeroed when the box score still lists him", async () => {
  const before = boxscoreToEvents(5, "2027-05-01", "pr", { stolenBases: 1 }, undefined);
  const after = boxscoreToEvents(5, "2027-05-01", "pr", { stolenBases: 0, atBats: 0, plateAppearances: 0 }, undefined);
  assert.equal(after.length, 0, "the pinch runner has no events left");
  const eff = new Map(before.map((e) => [e.sourceEventKey, e.value]));
  assert.deepEqual(planDaySync(after, eff).zeroes, [], "without the box's player list he looks absent");
  assert.deepEqual(planDaySync(after, eff, { presentPlayers: ["5:pr"] }).zeroes, ["5:pr:SB"]);

  const { db } = await createTestDb();
  resetStatSyncCache();
  const D = "2027-05-01";
  const days: Record<string, DayFetch> = { [D]: day(before, { presentPlayers: ["5:pr"] }) };
  const adapter = fakeAdapter(days);
  await syncDay(db as any, adapter, D);
  days[D] = day(after, { presentPlayers: ["5:pr"] });
  const r = await syncDay(db as any, adapter, D);
  assert.equal(r.zeroed, 1);
  assert.equal((await playerTotals(db as any, ["pr"], D, D)).get("pr")?.SB ?? 0, 0);
  // A game whose box did not load lists nobody, so its players keep their stats.
  days[D] = day([], { failedGames: [5] });
  assert.equal((await syncDay(db as any, adapter, D)).zeroed, 0);
});

test("ING-4: a game later listed as Postponed or Cancelled has its stats on the date zeroed", async () => {
  assert.equal(voidsGame({ detailedState: "Postponed" }), true);
  assert.equal(voidsGame({ detailedState: "Cancelled" }), true);
  assert.equal(voidsGame({ detailedState: "Suspended: Rain" }), false);
  assert.equal(voidsGame({ detailedState: "Final" }), false);

  const { db } = await createTestDb();
  resetStatSyncCache();
  const D = "2027-08-01";
  const days: Record<string, DayFetch> = {
    [D]: day([...boxscoreToEvents(41, D, "v1", { atBats: 2, hits: 1 }, undefined), ...boxscoreToEvents(42, D, "v2", { atBats: 3, homeRuns: 1 }, undefined)]),
  };
  const adapter = fakeAdapter(days);
  await syncDay(db as any, adapter, D);
  // Game 41 is voided; game 42 is final and keeps its line.
  days[D] = day(boxscoreToEvents(42, D, "v2", { atBats: 3, homeRuns: 1 }, undefined), { voidedGames: [41] });
  const r = await syncDay(db as any, adapter, D);
  assert.equal(r.zeroed, 2);
  const tot = await playerTotals(db as any, ["v1", "v2"], D, D);
  assert.equal(tot.get("v1")?.AB ?? 0, 0);
  assert.equal(tot.get("v1")?.H ?? 0, 0);
  assert.deepEqual(tot.get("v2"), { AB: 3, HR: 1 });
});

test("statsapi adapter: lists every box-score player (ING-2) and the voided games (ING-4)", async () => {
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    if (u.includes("/schedule?")) {
      return { json: async () => ({ dates: [{ games: [
        { gamePk: 1, status: { detailedState: "Final" } },
        { gamePk: 2, status: { detailedState: "Postponed" } },
        { gamePk: 3, status: { detailedState: "Cancelled" } },
        // A pk the slate lists both voided and played is never voided.
        { gamePk: 4, status: { detailedState: "Postponed" } },
        { gamePk: 4, status: { detailedState: "Final" } },
      ] }] }) } as any;
    }
    const pk = Number(/\/game\/(\d+)\/boxscore/.exec(u)?.[1]);
    const players = pk === 1
      ? { ID10: { person: { id: 10 }, stats: { batting: { atBats: 4, hits: 2 }, pitching: {}, fielding: {} } }, ID11: { person: { id: 11 }, stats: { batting: {}, pitching: {}, fielding: {} } } }
      : { ID12: { person: { id: 12 }, stats: { batting: { atBats: 1 }, pitching: {}, fielding: {} } } };
    return { json: async () => ({ teams: { home: { team: { abbreviation: "NYY" }, players }, away: { team: { abbreviation: "BOS" }, players: {} } } }) } as any;
  }) as any;
  const adapter = createStatsapiAdapter((m) => ({ 10: "hitter", 11: "runner", 12: "other" } as Record<number, string>)[m] ?? null);
  const r = asDayFetch(await adapter.fetchDayEvents("2027-05-01"));
  assert.deepEqual(Array.from(new Set(r.presentPlayers)).sort(), ["1:hitter", "1:runner", "4:other"], "a player with no stats is listed too");
  assert.deepEqual(r.voidedGames?.slice().sort(), [2, 3]);
});

test("SC1: a resumed game's original dates are re-scored once, after no game on the resumption date is live", async () => {
  const D1 = "2027-05-01", D2 = "2027-05-20";
  const liveOn = new Set([D2]);
  const calls: string[][] = [];
  const r = resumedGameRescorer({ live: async (d) => liveOn.has(d), rescore: async (dates) => { calls.push(dates); } });
  // An ordinary correction (no other date written) never re-scores anything.
  r.note([{ date: D1, fetched: 5, inserted: 0, corrected: 2, zeroed: 0, failedGames: [] }]);
  assert.deepEqual(await r.flush(), []);
  // The resumed game writes to D1 every minute while it is played: nothing yet.
  r.note([{ date: D2, fetched: 9, inserted: 2, corrected: 3, zeroed: 0, failedGames: [], otherDates: [D1] }]);
  r.note([{ date: D2, fetched: 9, inserted: 0, corrected: 1, zeroed: 0, failedGames: [], otherDates: [D1] }]);
  assert.deepEqual(await r.flush(), []);
  assert.equal(calls.length, 0);
  // The resumption date's games are over: one re-score for D1, then nothing more.
  liveOn.clear();
  assert.deepEqual(await r.flush(), [D1]);
  assert.deepEqual(await r.flush(), []);
  assert.deepEqual(calls, [[D1]]);
});

test("SC3: the statsapi adapter never takes in spring, exhibition or All-Star games; postseason games stay", async () => {
  const fetched: number[] = [];
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    if (u.includes("/schedule?")) {
      return { json: async () => ({ dates: [{ games: [
        { gamePk: 21, gameType: "R", status: { detailedState: "Final" } },
        { gamePk: 22, gameType: "A", status: { detailedState: "Final" } },
        { gamePk: 23, gameType: "S", status: { detailedState: "Final" } },
        { gamePk: 24, gameType: "E", status: { detailedState: "Final" } },
        { gamePk: 25, gameType: "F", status: { detailedState: "Final" } },
      ] }] }) } as any;
    }
    if (!u.includes("/boxscore")) return { json: async () => ({ allPlays: [] }) } as any;
    const pk = Number(/\/game\/(\d+)\/boxscore/.exec(u)?.[1]);
    fetched.push(pk);
    const players = { ID10: { person: { id: 10 }, stats: { batting: { atBats: 4, hits: 2 }, pitching: {}, fielding: {} } } };
    return { json: async () => ({ teams: { home: { team: { abbreviation: "NYY" }, players }, away: { team: { abbreviation: "BOS" }, players: {} } } }) } as any;
  }) as any;
  const adapter = createStatsapiAdapter((m) => (m === 10 ? "hitter" : null));
  const r = asDayFetch(await adapter.fetchDayEvents("2027-07-13"));
  assert.deepEqual(fetched.sort(), [21, 25]);
  assert.deepEqual(Array.from(new Set(r.events.map((e) => e.gamePk))).sort(), [21, 25]);
});
