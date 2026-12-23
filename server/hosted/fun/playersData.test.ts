import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { appendStatEvents, correctStatEvent, type StatEvent } from "../scoring/ledger";
import { resetLeagueReadCache, bumpLedger } from "../leagueReadCache";
import { playersExtras, playersMeta, PLAYERS_CAPABILITIES } from "./playersData";
import { ledgerRangeTotals, parseRange, rangeMeta } from "./playersRange";
import { resetPlayersScheduleCache, window7 } from "./playersSchedule";

const TODAY = "2026-07-10";

function box(pk: number, date: string, playerId: string, line: Record<string, number>): StatEvent[] {
  return Object.entries(line).map(([stat, value]) => ({ sourceEventKey: `${pk}:${playerId}:${stat}`, gameDate: date, gamePk: pk, playerId, stat, value }));
}

async function seedLedger(db: any) {
  await appendStatEvents(db, [
    // Outside the l7 window: must not count.
    ...box(1, "2026-07-01", "h1", { PA: 4, AB: 4, H: 4, HR: 3 }),
    ...box(2, "2026-07-05", "h1", { PA: 5, AB: 4, H: 2, HR: 1, BB: 1, R: 1, RBI: 2 }),
    ...box(3, "2026-07-09", "h1", { PA: 5, AB: 3, H: 1, "2B": 1, SF: 1, K_B: 1 }),
    ...box(4, "2026-07-06", "p1", { G_P: 1, OUTS: 18, ER: 2, K_P: 7, BB_P: 1, H_P: 5, W: 1, QS: 1 }),
    ...box(5, "2026-07-10", "p1", { G_P: 1, OUTS: 5, ER: 3, K_P: 2, BB_P: 2, H_P: 3, L: 1 }),
  ]);
  // A stat correction (reverse-and-reapply): his Jul 5 hits go from 2 to 1.
  await correctStatEvent(db, "2:h1:H", 1);
}

const G = (pk: number, date: string, home: [number, string], away: [number, string], status = "Scheduled", hour = 23) => ({
  gamePk: pk, gameDate: date, gameType: "R", seriesRound: null, homeTeamId: home[0], homeAbbrev: home[1], awayTeamId: away[0], awayAbbrev: away[1],
  startUtc: new Date(`${date}T${String(hour).padStart(2, "0")}:05:00Z`), status,
});
const NYY: [number, string] = [147, "NYY"], BOS: [number, string] = [111, "BOS"], TOR: [number, string] = [141, "TOR"], BAL: [number, string] = [110, "BAL"];

async function seedSchedule(db: any) {
  await db.insert(hostedDaySchedule).values([
    G(101, "2026-07-10", NYY, BOS, "Final", 17), // doubleheader, game 1
    G(102, "2026-07-10", NYY, BOS, "Scheduled", 23), // game 2
    G(103, "2026-07-11", TOR, NYY),
    G(104, "2026-07-12", BAL, BOS), // NYY off
    G(105, "2026-07-13", NYY, TOR, "Postponed"), // rained out: no game
    G(106, "2026-07-14", BOS, NYY),
    G(107, "2026-07-15", NYY, BAL),
    // Jul 16 is not in the mirror: the statsapi fill supplies it.
  ]);
}

function stubFetcher(calls: string[]) {
  return async (from: string, to: string) => {
    calls.push(`${from}|${to}`);
    return { dates: [{ date: "2026-07-16", games: [{ gamePk: 108, gameType: "R", gameDate: "2026-07-16T23:05:00Z", status: { detailedState: "Scheduled" }, teams: { home: { team: { id: 110, abbreviation: "BAL" } }, away: { team: { id: 147, abbreviation: "NYY" } } } }] }] };
  };
}

/** Counts every statement the drizzle session sends to pglite. */
function countQueries(client: any): { n: () => number; reset: () => void } {
  let n = 0;
  for (const fn of ["query", "exec"]) {
    const orig = client[fn].bind(client);
    client[fn] = (...a: any[]) => { n++; return orig(...a); };
  }
  return { n: () => n, reset: () => { n = 0; } };
}

const league = { id: "league-players-data", settings: {}, visibility: "private" };

test("range parsing and window: l7 ends on today, season has no window", () => {
  assert.equal(parseRange("l14"), "l14");
  assert.equal(parseRange("proj"), "season");
  assert.equal(parseRange(undefined), "season");
  assert.deepEqual(rangeMeta("l7", TODAY), { range: "l7", from: "2026-07-04", to: TODAY, label: "Last 7 Days" });
  assert.deepEqual(rangeMeta("l30", TODAY), { range: "l30", from: "2026-06-11", to: TODAY, label: "Last 30 Days" });
  assert.deepEqual(rangeMeta("season", TODAY), { range: "season", from: null, to: null, label: "Season" });
  assert.deepEqual(window7(TODAY), { from: TODAY, to: "2026-07-16" });
});

test("l7 totals and rates for a hitter and a pitcher come from the ledger window, corrections included", async () => {
  resetLeagueReadCache(); resetPlayersScheduleCache();
  const { db } = await createTestDb();
  await seedLedger(db);
  await seedSchedule(db);
  const cats = ["R", "HR", "RBI", "AVG", "OBP", "SLG", "W", "K_P", "ERA", "WHIP", "K9"];
  const hx = await playersExtras(db as any, { league, range: "l7", today: TODAY, slot: "H", categories: cats, weights: { H: 1, HR: 4 }, fetcher: stubFetcher([]) });
  assert.deepEqual(hx.meta.rangeMeta, { range: "l7", from: "2026-07-04", to: TODAY, label: "Last 7 Days" });
  const h: any = hx.decorate({ id: "h1", team: "NYY", ytd: { G: 99 }, cats: { HR: 40 }, points: 500, rank: 3, dollars: 21 });
  // Season rank and $ are untouched.
  assert.equal(h.rank, 3); assert.equal(h.dollars, 21);
  // Two games in the window (the Jul 1 game is outside it); H is 1 + 1 after the correction.
  assert.equal(h.ytd.G, 2); assert.equal(h.ytd.AB, 7); assert.equal(h.ytd.H, 2); assert.equal(h.ytd.HR, 1); assert.equal(h.ytd.PA, 10); assert.equal(h.ytd.SO, 1);
  assert.equal(h.cats.AVG, 0.286); // 2 / 7
  assert.equal(h.cats.OBP, 0.333); // (2 + 1) / (7 + 1 + 0 + 1 SF)
  assert.equal(h.cats.SLG, 0.857); // TB 6 / 7
  assert.equal(h.cats.R, 1); assert.equal(h.cats.RBI, 2);
  assert.equal(h.cats.ERA, null); assert.equal(h.cats.W, 0);
  assert.equal(h.points, 6); // H 2 x 1 + HR 1 x 4

  const px = await playersExtras(db as any, { league, range: "l7", today: TODAY, slot: "P", categories: cats, weights: { IP: 1, K_P: 1, ER: -1 }, fetcher: stubFetcher([]) });
  const p: any = px.decorate({ id: "p1", team: "NYY", ytd: {}, cats: {}, points: 0 });
  assert.equal(p.ytd.G, 2); assert.equal(p.ytd.IP, 7.7); assert.equal(p.ytd.W, 1); assert.equal(p.ytd.L, 1); assert.equal(p.ytd.QS, 1);
  assert.equal(p.cats.K_P, 9);
  assert.equal(p.cats.ERA, 5.87); // 5 ER x 27 / 23 outs
  assert.equal(p.cats.WHIP, 1.43); // (3 BB + 8 H) x 3 / 23
  assert.equal(p.cats.K9, 10.57); // 9 K x 27 / 23
  assert.equal(p.points, 11.7); // 23/3 IP + 9 K - 5 ER, to a tenth
  // No ledger rows in the window: counting zeros, rate blanks, G 0.
  const idle: any = px.decorate({ id: "nobody", team: "NYY", ytd: {}, cats: {}, points: 12 });
  assert.equal(idle.ytd.G, 0); assert.equal(idle.cats.ERA, null); assert.equal(idle.cats.W, 0); assert.equal(idle.points, 0);
});

test("g7 and teamSched7: a doubleheader counts two, off days and rainouts count none, a missing mirror day is filled from statsapi", async () => {
  resetLeagueReadCache(); resetPlayersScheduleCache();
  const { db } = await createTestDb();
  await seedSchedule(db);
  const calls: string[] = [];
  const x = await playersExtras(db as any, { league, range: undefined, today: TODAY, slot: "H", categories: [], weights: {}, fetcher: stubFetcher(calls) });
  assert.deepEqual(x.meta.window7, { from: TODAY, to: "2026-07-16" });
  // scheduleDaysAhead caches six hours across tests, so the stub is called at most once, for Jul 16 alone.
  assert.ok(calls.every((c) => c === "2026-07-16|2026-07-16"));
  const y = x.decorate({ id: "judge", team: "NYY" });
  assert.equal(y.g7, 6);
  assert.equal((y as any).sched7, undefined, "the week rides once per club, not per player");
  assert.equal(y.schedTeam, undefined, "team is already the lookup key");
  // Teammates share the club's week; an alias spelling carries schedTeam; a club with no games gets seven off days.
  const soto = x.decorate({ id: "soto", team: "nyy" });
  assert.equal(soto.g7, 6); assert.equal(soto.schedTeam, "NYY");
  const sea = x.decorate({ id: "raleigh", team: "SEA" });
  assert.equal(sea.g7, 0);
  // Minor leaguers and players without an MLB club get g7 null and add no club entry.
  const minor = x.decorate({ id: "prospect", team: "TOR" }, { minor: true });
  assert.equal(minor.g7, null); assert.equal(minor.schedTeam, undefined);
  assert.equal(x.decorate({ id: "fa", team: "FA" }).g7, null);
  const ts = x.teamSched7();
  assert.deepEqual(Object.keys(ts).sort(), ["NYY", "SEA"], "one entry per MLB club a decorated player is on");
  const nyy = ts.NYY;
  assert.equal(nyy.length, 7);
  assert.deepEqual(nyy[0], { date: "2026-07-10", opp: "BOS", home: true, games: 2 });
  assert.deepEqual(nyy[1], { date: "2026-07-11", opp: "TOR", home: false, games: 1 });
  assert.deepEqual(nyy[2], { date: "2026-07-12", opp: null, home: null, games: 0 });
  assert.deepEqual(nyy[3], { date: "2026-07-13", opp: null, home: null, games: 0 });
  assert.deepEqual(nyy[6], { date: "2026-07-16", opp: "BAL", home: false, games: 1 });
  assert.ok(ts.SEA.every((d) => d.games === 0 && d.opp === null));
});

test("capabilities ride on every response; the default (season) response only gains the new fields", async () => {
  resetLeagueReadCache(); resetPlayersScheduleCache();
  const { db, client } = await createTestDb();
  await seedLedger(db);
  await seedSchedule(db);
  assert.deepEqual(PLAYERS_CAPABILITIES, ["range:l30", "range:l14", "range:l7", "g7", "schedule"]);
  assert.deepEqual(playersMeta(undefined, TODAY).capabilities, PLAYERS_CAPABILITIES);
  const q = countQueries(client);
  const x = await playersExtras(db as any, { league, range: undefined, today: TODAY, slot: "H", categories: ["HR"], weights: {}, fetcher: stubFetcher([]) });
  assert.deepEqual(x.meta.capabilities, PLAYERS_CAPABILITIES);
  assert.equal(x.meta.rangeMeta.range, "season");
  assert.equal(q.n(), 1, "season reads the schedule only, never the ledger");
  const base = { id: "h1", team: "NYY", ytd: { G: 99, HR: 40 }, cats: { HR: 40 }, points: 500, rank: 3, dollars: 21, next: null };
  const out = x.decorate(base);
  const { g7, ...rest } = out;
  assert.deepEqual(rest, base);
  assert.equal(g7, 6); assert.equal((out as any).sched7, undefined);
  assert.equal(x.teamSched7().NYY.length, 7);
  // Long Ball: no ranges, so none advertised and a range query is ignored.
  const lb = await playersExtras(db as any, { league, range: "l7", today: TODAY, slot: "H", categories: [], weights: {}, ranges: false, fetcher: stubFetcher([]) });
  assert.deepEqual(lb.meta.capabilities, ["g7", "schedule"]);
  assert.equal(lb.meta.rangeMeta.range, "season");
  assert.equal(lb.decorate({ id: "h1", team: "NYY", feet: 812 }).feet, 812);
});

test("query count is bounded: one ledger read for any board size, none on a cache hit, a fresh read after a ledger write", async () => {
  resetLeagueReadCache(); resetPlayersScheduleCache();
  const { db, client } = await createTestDb();
  await seedLedger(db);
  await seedSchedule(db);
  const q = countQueries(client);
  const run = async () => {
    const x = await playersExtras(db as any, { league, range: "l14", today: TODAY, slot: "H", categories: ["HR", "AVG"], weights: { HR: 4 }, fetcher: stubFetcher([]) });
    for (let i = 0; i < 3000; i++) x.decorate({ id: i === 0 ? "h1" : `x${i}`, team: i % 2 ? "NYY" : "BOS" });
    return x;
  };
  await run();
  assert.equal(q.n(), 2, "one schedule read + one ledger read for 3,000 players");
  q.reset();
  await run();
  assert.equal(q.n(), 0, "second request is served from the caches");
  bumpLedger();
  q.reset();
  // Stale-while-revalidate: the stale value is served and one background refresh reads the ledger.
  await run();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(q.n(), 1);
});

test("perf: grouped window read over a busy week", async () => {
  const { db } = await createTestDb();
  const rows: any[] = [];
  const days = ["2026-07-04", "2026-07-05", "2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10"];
  for (let p = 0; p < 700; p++) for (let d = 0; d < days.length; d++) for (const stat of ["PA", "AB", "H", "HR", "R", "RBI", "BB", "K_B"]) {
    rows.push({ sourceEventKey: `${d * 1000 + p}:pl${p}:${stat}`, gameDate: days[d], gamePk: d * 100 + (p % 15), playerId: `pl${p}`, stat, value: "1" });
  }
  for (let i = 0; i < rows.length; i += 1000) await (db as any).insert(hostedScoringEvents).values(rows.slice(i, i + 1000));
  const t0 = performance.now();
  const totals = await ledgerRangeTotals(db as any, "2026-07-04", "2026-07-10");
  const ms = performance.now() - t0;
  assert.equal(totals.size, 700);
  assert.equal(totals.get("pl5")!.line.H, 7);
  assert.equal(totals.get("pl5")!.hitG, 7);
  console.log(`[perf] ${rows.length} ledger rows, 700 players: grouped l7 read ${ms.toFixed(1)} ms (pglite)`);
});
