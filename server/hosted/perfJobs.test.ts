/**Each restructured
 * read is pinned to the output of the code it replaced, and the read counts to a query counter.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, countQueries } from "./testDb";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { syncDay, effectiveLedger, resetStatSyncCache } from "./scoring/statSync";
import { appendStatEvents, type StatEvent } from "./scoring/ledger";
import type { StatFeedAdapter } from "./scoring/ingest";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { rosterStatusFor } from "./rosterStatus";
import { hostedLineups } from "../../shared/models/hostedRosters";
import { snapshotDay, seatsOn, dayKey, planKey, savePlannedSeat } from "./dayLineups";
import { and, eq } from "drizzle-orm";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { previewWeek } from "./seasonEngine";

const ev = (gamePk: number, pid: string, stat: string, value: number, date: string): StatEvent => ({
  sourceEventKey: `${gamePk}:${pid}:${stat}`, gameDate: date, gamePk, playerId: pid, stat, value,
});

function adapterOf(days: Record<string, StatEvent[]>, extra: Partial<StatFeedAdapter> = {}): StatFeedAdapter {
  return { name: "fake", async fetchDayEvents(date: string) { return days[date] ?? []; }, ...extra };
}

/** The read syncDay made before: every row of the date, filtered in JS. */
async function fullEffective(db: any, adapter: StatFeedAdapter, date: string): Promise<Record<string, number>> {
  const rows = await db.select().from(hostedScoringEvents);
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (String(r.gameDate).slice(0, 10) !== date) continue;
    if (adapter.stats && !adapter.stats.has(r.stat)) continue;
    if (adapter.excludeStats && adapter.excludeStats.has(r.stat)) continue;
    const k = r.sourceEventKey.replace(/:(rev|cor):\d+$/, "");
    out[k] = (out[k] ?? 0) + Number(r.value);
  }
  return out;
}

test("stat sync: the kept ledger matches a full read through inserts, corrections and zeroes, and reads only what moved", async () => {
  resetStatSyncCache();
  const { db, client } = await createTestDb();
  const raw = db;
  const n = countQueries(client);
  const D = "2027-05-01";
  const days: Record<string, StatEvent[]> = { [D]: [ev(1, "a", "HR", 2, D), ev(1, "a", "AB", 4, D), ev(1, "b", "SB", 1, D)] };
  const adapter = adapterOf(days);

  assert.deepEqual(await syncDay(db, adapter, D), { date: D, fetched: 3, inserted: 3, corrected: 0, zeroed: 0, failedGames: [] });
  assert.deepEqual(Object.fromEntries(await effectiveLedger(raw, adapter, D)), await fullEffective(raw, adapter, D));

  // Nothing moved: one count, one row back.
  n.q = 0; n.rows = 0;
  assert.deepEqual(await syncDay(db, adapter, D), { date: D, fetched: 3, inserted: 0, corrected: 0, zeroed: 0, failedGames: [] });
  assert.deepEqual([n.q, n.rows], [1, 1]);

  // A correction, a vanished stat and a new key: the next run reads only the new rows.
  days[D] = [ev(1, "a", "HR", 1, D), ev(1, "a", "2B", 1, D), ev(1, "a", "AB", 4, D), ev(1, "b", "CS_B", 1, D)];
  const third = await syncDay(db, adapter, D);
  assert.deepEqual([third.inserted, third.corrected, third.zeroed], [2, 1, 1]);
  n.q = 0; n.rows = 0;
  assert.deepEqual(await syncDay(db, adapter, D), { date: D, fetched: 4, inserted: 0, corrected: 0, zeroed: 0, failedGames: [] });
  assert.equal(n.q, 2, "a count, then the rows newer than the last seen");
  assert.equal(n.rows, 1 + 6, "the count, then the six rows the third run wrote (two new keys, two rev/cor pairs)");
  assert.deepEqual(Object.fromEntries(await effectiveLedger(db, adapter, D)), await fullEffective(raw, adapter, D));

  // A cold cache agrees with the kept one.
  const kept = Object.fromEntries(await effectiveLedger(db, adapter, D));
  resetStatSyncCache();
  assert.deepEqual(Object.fromEntries(await effectiveLedger(db, adapter, D)), kept);
});

test("stat sync: a row that lands with an older timestamp forces a full read, so it is never missed", async () => {
  resetStatSyncCache();
  const { db, client } = await createTestDb();
  const D = "2027-05-02";
  const adapter = adapterOf({ [D]: [ev(2, "a", "HR", 1, D)] });
  await syncDay(db, adapter, D);
  // A manual event whose created_at is before everything the sync has seen.
  await client.exec(`INSERT INTO hosted_scoring_events (source_event_key, game_date, game_pk, player_id, stat, value, created_at)
    VALUES ('manual:a:RBI', '${D}', 999, 'a', 'RBI', 3, '2020-01-01T00:00:00Z')`);
  assert.deepEqual(Object.fromEntries(await effectiveLedger(db, adapter, D)), await fullEffective(db, adapter, D));
  assert.equal((await effectiveLedger(db, adapter, D)).get("manual:a:RBI"), 3);
});

test("stat sync: each feed reads only its own stats, in SQL", async () => {
  resetStatSyncCache();
  const { db: raw, client } = await createTestDb();
  const D = "2027-05-03";
  await appendStatEvents(raw, [ev(3, "a", "HR", 1, D), ev(3, "a", "HR_DIST", 440, D), ev(3, "a", "AB", 4, D), ev(3, "b", "R", 1, D)]);
  const statcast = adapterOf({}, { name: "statcast", stats: new Set(["HR_DIST", "HR_MAX", "HR_N"]) });
  const box = adapterOf({}, { name: "box", excludeStats: new Set(["HR_DIST", "HR_MAX", "HR_N"]) });
  const db = raw;
  const n = countQueries(client);
  n.rows = 0;
  const sc = Object.fromEntries(await effectiveLedger(db, statcast, D));
  assert.equal(n.rows, 1, "the Statcast sync reads its one row, not the day's four");
  n.rows = 0;
  const bx = Object.fromEntries(await effectiveLedger(db, box, D));
  assert.equal(n.rows, 3, "the box score sync never reads Statcast's rows");
  assert.deepEqual(sc, await fullEffective(raw, statcast, D));
  assert.deepEqual(bx, await fullEffective(raw, box, D));
});

test("roster status: only a player parked on the IL reads his cleared date, and the grace clock is unchanged", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const TODAY = "2027-06-15";
  const [league] = await db.insert(hostedLeagues).values({
    name: "IL League", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "pj-il-1", state: "in_season",
    settings: { roster: { slots: { OF: 1, BN: 2, IL: 2 } }, rules: { roster: { il: { graceDays: 3, forceActivation: true } } } },
  }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "F", userId: "u", claimToken: "pj-il-ct", draftPosition: 1 }).returning();
  await client.exec("INSERT INTO players (id, name, team, positions) VALUES ('il-a','Healed','NYY','{OF}'), ('il-b','Fresh','NYY','{OF}'), ('il-c','Bench','NYY','{OF}')");
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: f.id, playerId: "il-a", slot: "il", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: f.id, playerId: "il-b", slot: "il", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: f.id, playerId: "il-c", slot: "bench", acquiredVia: "draft" },
  ]);
  // il-a came off two days ago; il-c carries a stale date from an old stint and sits on the bench.
  await client.exec(`UPDATE hosted_rosters SET il_cleared_on = '2027-06-13' WHERE player_id IN ('il-a', 'il-c')`);
  const n = countQueries(client);
  n.log = [];
  const rows = [{ playerId: "il-a", slot: "il" }, { playerId: "il-b", slot: "il" }, { playerId: "il-c", slot: "bench" }];
  const st = await rosterStatusFor(db, league, rows, { today: TODAY, write: false });
  assert.deepEqual([st.get("il-a")?.clearedOn, st.get("il-a")?.graceLeft, st.get("il-a")?.activationDue], ["2027-06-13", 1, false]);
  assert.deepEqual([st.get("il-b")?.clearedOn, st.get("il-b")?.graceLeft], [TODAY, 3], "no date yet: the clock starts today");
  assert.equal(st.get("il-c")?.clearedOn, null, "a bench player never reads the column");
  const ilReads = () => n.log!.filter((q) => q.includes("il_cleared_on"));
  assert.equal(ilReads().length, 1);
  // Nobody parked on the IL: no read at all.
  n.log = [];
  await rosterStatusFor(db, league, [{ playerId: "il-c", slot: "bench" }], { today: TODAY, write: false });
  assert.equal(ilReads().length, 0);
});

/** A dynasty league with `teams` teams of four: a starter, a bench bat, an IL arm and a second outfielder. */
async function seedSnapLeague(db: any, client: any, teams: number, tag: string) {
  const [league] = await db.insert(hostedLeagues).values({
    name: `Snap ${tag}`, commissionerUserId: "c", teamCount: teams, kind: "dynasty", seasonYear: 2027, inviteCode: `pj-snap-${tag}`, state: "in_season",
    settings: { scoring: { format: "h2h_points" }, roster: { slots: { C: 1, OF: 2, BN: 2, IL: 1 } } },
  }).returning();
  const fids: string[] = [];
  for (let t = 0; t < teams; t++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${t}`, userId: `u${tag}${t}`, claimToken: `pj-snap-${tag}-${t}`, draftPosition: t + 1 }).returning();
    fids.push(f.id);
    const p = (k: string) => `${tag}-${t}-${k}`;
    await client.exec(`INSERT INTO players (id, name, team, positions, injury_status) VALUES
      ('${p("c")}','Catcher','NYY','{C}',NULL), ('${p("of")}','Outfield','NYY','{OF}',NULL), ('${p("of2")}','Outfield Two','BOS','{OF,1B}',NULL), ('${p("sp")}','Hurt Arm','SEA','{SP}','60-Day IL')`);
    await db.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: f.id, playerId: p("c"), slot: "C", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: f.id, playerId: p("of"), slot: "bench", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: f.id, playerId: p("of2"), slot: "OF", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: f.id, playerId: p("sp"), slot: "il", acquiredVia: "draft" },
    ]);
  }
  return { league, fids };
}

test("day snapshots: one league pass seats each team as seatsOn does, with reads flat in the team count and no rewrite when nothing moved", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const D = "2027-06-15";
  const small = await seedSnapLeague(db, client, 2, "s");
  const big = await seedSnapLeague(db, client, 6, "b");
  // A planned seat for one team: the bench bat starts today in place of the second outfielder.
  await savePlannedSeat(db, big.league.id, big.fids[1], D, { "b-1-c": "C", "b-1-of": "OF", "b-1-of2": "BN", "b-1-sp": "IL" });

  const n = countQueries(client);
  assert.equal(await snapshotDay(db, small.league, D), 2);
  const smallReads = n.q;
  n.q = 0;
  assert.equal(await snapshotDay(db, big.league, D), 6);
  // The planned team adds its own apply (plan, roster); everything else is one read per league.
  assert.ok(n.q <= smallReads + 3, `2 teams: ${smallReads} reads, 6 teams: ${n.q}`);

  for (const { league, fids } of [small, big]) {
    for (const fid of fids) {
      const [row] = await db.select().from(hostedLineups).where(and(eq(hostedLineups.franchiseId, fid), eq(hostedLineups.periodKey, dayKey(D))));
      assert.deepEqual(row.assignments, await seatsOn(db, league, fid, D, D), fid);
    }
  }
  const [planned] = await db.select().from(hostedLineups).where(and(eq(hostedLineups.franchiseId, big.fids[1]), eq(hostedLineups.periodKey, dayKey(D))));
  assert.ok((planned.assignments as any).OF.includes("b-1-of"), "the planned seat was applied first");
  assert.equal((await db.select().from(hostedLineups).where(eq(hostedLineups.periodKey, planKey(D)))).length, 0, "and the plan row is gone");

  // Nothing moved: the next pass rewrites no row. A lineup move rewrites that team's row only.
  const stamps = async () => new Map((await db.select().from(hostedLineups).where(eq(hostedLineups.leagueId, big.league.id))).map((r: any) => [r.franchiseId, new Date(r.updatedAt).getTime()]));
  const first = await stamps();
  assert.equal(await snapshotDay(db, big.league, D, Date.parse("2027-06-15T18:00:00Z")), 6);
  assert.deepEqual(await stamps(), first);
  await db.update(hostedRosters).set({ slot: "OF" }).where(eq(hostedRosters.playerId, "b-3-of"));
  await db.update(hostedRosters).set({ slot: "bench" }).where(eq(hostedRosters.playerId, "b-3-of2"));
  await snapshotDay(db, big.league, D, Date.parse("2027-06-15T19:00:00Z"));
  const after = await stamps();
  for (const fid of big.fids) assert.equal(after.get(fid), fid === big.fids[3] ? Date.parse("2027-06-15T19:00:00Z") : first.get(fid), fid);
  const [moved] = await db.select().from(hostedLineups).where(and(eq(hostedLineups.franchiseId, big.fids[3]), eq(hostedLineups.periodKey, dayKey(D))));
  assert.deepEqual(moved.assignments, await seatsOn(db, big.league, big.fids[3], D, D));
});

test("matchup detail preview: one pairing scores alone and matches the whole-week preview; median and final paths too", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const W0 = "2027-06-14", W1 = "2027-06-20";
  const { league, fids } = await seedSnapLeague(db, client, 8, "m");
  const pairs = [[0, 1], [2, 3], [4, 5], [6, 7]];
  const ms = await db.insert(hostedMatchups).values(pairs.map(([a, b]) => ({ leagueId: league.id, week: 1, franchiseA: fids[a], franchiseB: fids[b], startsOn: W0, endsOn: W1, status: "scheduled" }))).returning();
  const evs: StatEvent[] = [];
  for (let t = 0; t < 8; t++) evs.push(ev(700 + t, `m-${t}-c`, "HR", t % 3, "2027-06-15"), ev(700 + t, `m-${t}-of2`, "RBI", t + 1, "2027-06-16"));
  await appendStatEvents(db, evs);
  const n = countQueries(client);

  for (const medianGame of [false, true]) {
    const lg = { ...league, settings: { ...league.settings, scoring: { ...league.settings.scoring, medianGame } } };
    await db.update(hostedLeagues).set({ settings: lg.settings }).where(eq(hostedLeagues.id, league.id));
    n.q = 0;
    const whole = await previewWeek(db, league.id, 1);
    const wholeReads = n.q;
    for (const m of ms) {
      n.q = 0;
      const one = await previewWeek(db, league.id, 1, { matchupId: m.id });
      assert.deepEqual(one, whole.filter((r: any) => r.matchup.id === m.id), `median ${medianGame} ${m.id}`);
      if (!medianGame) assert.ok(n.q * 2 < wholeReads, `one pairing: ${n.q} reads, the week: ${wholeReads}`);
    }
    if (medianGame) assert.ok(whole.some((r: any) => r.result.median), "the median rides along");
  }
  // A final pairing reports its stored result without scoring anything.
  await db.update(hostedMatchups).set({ status: "final", result: { kind: "h2h_points", a: 1, b: 2, winner: "b" } }).where(eq(hostedMatchups.id, ms[0].id));
  n.q = 0;
  const [fin] = await previewWeek(db, league.id, 1, { matchupId: ms[0].id });
  assert.deepEqual(fin.result, { kind: "h2h_points", a: 1, b: 2, winner: "b" });
  assert.equal(fin.live, false);
  assert.ok(n.q <= 3, `final: ${n.q} reads`);
});
