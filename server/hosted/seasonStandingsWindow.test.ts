/**
 * Season standings count only the league's scored days (F4, Oct 16 2026): every caller passes Jan 1 to Dec 31, and
 * after the close there are no day seats, so the held-roster fallback used to seat the roster for October games.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { seasonStandings, resetDayTotalsCache } from "./seasonEngine";
import { snapshotDay } from "./dayLineups";
import { scoredWindowsFor } from "./seasonMode";
import { appendStatEvents } from "./scoring/ledger";

let uniq = 0;
beforeEach(() => { resetSchemaProbe(); resetDayTotalsCache(); });

const CAL_2026 = { openingDay: "2026-03-26", seasonEnd: "2026-09-27" };

async function league(db: any, settings: any, extra: any = {}) {
  const [lg] = await db.insert(hostedLeagues).values({
    name: "Window", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `win-${uniq++}`, state: "offseason", settings, ...extra,
  }).returning();
  const [A, B] = await db.insert(hostedFranchises).values([
    { leagueId: lg.id, name: "Alpha", userId: "u1", claimToken: `win-a-${uniq}`, draftPosition: 1 },
    { leagueId: lg.id, name: "Beta", userId: "u2", claimToken: `win-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  return { lg, A, B };
}

const ptsOf = (s: any, fid: string) => s.standings.find((r: any) => r.franchiseId === fid).points;
const hrOf = (s: any, fid: string) => s.standings.categories.HR.find((l: any) => l.franchiseId === fid).value;

/** One HR per listed day for the player, worth `hr` each. */
const hrs = (pid: string, days: [string, number][]) => days.map(([d, v]) => ({ sourceEventKey: `${pid}:${d}`, gameDate: d, playerId: pid, stat: "HR", value: v }));

test("daily seats: spring and October games never count, though the closed season has no day seats to bench anyone", async () => {
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('s1','Starter','NYY','{OF}'), ('bn','Bench','BOS','{OF}')`);
  const { lg, A } = await league(db, { scoring: { format: "points", weights: { HR: 1 } }, roster: { slots: { OF: 1, BN: 1 } }, calendar: CAL_2026 });
  await db.insert(hostedRosters).values([
    { leagueId: lg.id, franchiseId: A.id, playerId: "s1", slot: "OF", acquiredVia: "draft" },
    { leagueId: lg.id, franchiseId: A.id, playerId: "bn", slot: "BN", acquiredVia: "draft" },
  ]);
  await snapshotDay(db as any, lg, "2026-06-01");
  await appendStatEvents(db as any, [
    ...hrs("s1", [["2026-03-20", 100], ["2026-06-01", 1], ["2026-10-05", 10]]),
    ...hrs("bn", [["2026-06-01", 1000], ["2026-10-05", 1000]]),
  ]);
  const s: any = await seasonStandings(db as any, lg.id, "2026-01-01", "2026-12-31");
  assert.equal(ptsOf(s, A.id), 1);
});

for (const format of ["points", "roto_5x5"]) {
  test(`roster league (${format}, no slots): the Jan 1 to Dec 31 read equals the read over Opening Day to Season Ends`, async () => {
    const { db, client } = await createTestDb();
    await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('pa','Alpha Bat','NYY','{OF}'), ('pb','Beta Bat','BOS','{OF}')`);
    const { lg, A, B } = await league(db, { scoring: { format, categories: ["HR"], weights: { HR: 1 } }, calendar: CAL_2026 });
    await db.insert(hostedRosters).values([
      { leagueId: lg.id, franchiseId: A.id, playerId: "pa", slot: "bench", acquiredVia: "draft" },
      { leagueId: lg.id, franchiseId: B.id, playerId: "pb", slot: "bench", acquiredVia: "draft" },
    ]);
    // Alpha leads in the season; Beta's October would pass him if it counted.
    await appendStatEvents(db as any, [...hrs("pa", [["2026-05-01", 3]]), ...hrs("pb", [["2026-09-27", 1], ["2026-10-02", 9]])]);
    const year: any = await seasonStandings(db as any, lg.id, "2026-01-01", "2026-12-31");
    const season: any = await seasonStandings(db as any, lg.id, CAL_2026.openingDay, CAL_2026.seasonEnd);
    assert.deepEqual(year, season);
    if (format === "points") assert.deepEqual([ptsOf(year, A.id), ptsOf(year, B.id)], [3, 1]);
    else assert.deepEqual([hrOf(year, A.id), hrOf(year, B.id)], [3, 1]);
  });
}

test("a playoff week past Season Ends still counts, up to the last matchup and no further", async () => {
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('pa','Alpha Bat','NYY','{OF}')`);
  const { lg, A, B } = await league(db, { scoring: { format: "points", weights: { HR: 1 } }, calendar: CAL_2026 });
  await db.insert(hostedRosters).values({ leagueId: lg.id, franchiseId: A.id, playerId: "pa", slot: "bench", acquiredVia: "draft" });
  await db.insert(hostedMatchups).values({ leagueId: lg.id, week: 27, franchiseA: A.id, franchiseB: B.id, startsOn: "2026-09-28", endsOn: "2026-10-04", status: "final", playoffRound: 1 });
  await appendStatEvents(db as any, hrs("pa", [["2026-06-01", 1], ["2026-10-02", 10], ["2026-10-05", 100]]));
  assert.deepEqual(await scoredWindowsFor(db as any, lg), [{ from: "2026-03-26", to: "2026-10-04" }]);
  const s: any = await seasonStandings(db as any, lg.id, "2026-01-01", "2026-12-31");
  assert.equal(ptsOf(s, A.id), 11);
});

test("a range with no scored day counts nothing", async () => {
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('pa','Alpha Bat','NYY','{OF}')`);
  const { lg, A, B } = await league(db, { scoring: { format: "points", weights: { HR: 1 } }, calendar: CAL_2026 });
  await db.insert(hostedRosters).values({ leagueId: lg.id, franchiseId: A.id, playerId: "pa", slot: "bench", acquiredVia: "draft" });
  await appendStatEvents(db as any, hrs("pa", [["2026-10-12", 5]]));
  const s: any = await seasonStandings(db as any, lg.id, "2026-10-12", "2026-10-18");
  assert.deepEqual([ptsOf(s, A.id), ptsOf(s, B.id)], [0, 0]);
});

test("after a rollover, last season's Jan 1 to Dec 31 reads last season's scored days", async () => {
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('pa','Alpha Bat','NYY','{OF}')`);
  const { lg, A } = await league(db, {
    scoring: { format: "points", weights: { HR: 1 } },
    calendar: { openingDay: "2027-03-25", seasonEnd: "2027-09-26" },
    history: { lastRollover: { season: 2026 } },
  }, { seasonYear: 2027 });
  await db.insert(hostedRosters).values({ leagueId: lg.id, franchiseId: A.id, playerId: "pa", slot: "bench", acquiredVia: "draft" });
  await appendStatEvents(db as any, hrs("pa", [["2026-06-01", 1], ["2026-09-30", 10]]));
  const s: any = await seasonStandings(db as any, lg.id, "2026-01-01", "2026-12-31");
  assert.equal(ptsOf(s, A.id), 1);
});

test("a league Season Mode does not cover (October kinds) keeps the caller's range", async () => {
  assert.equal(await scoredWindowsFor({} as any, { id: "x", kind: "playoff_draft", mode: "postseason", seasonYear: 2026, settings: {} }), null);
  assert.equal(await scoredWindowsFor({} as any, { id: "x", kind: "dynasty", mode: "postseason", seasonYear: 2026, settings: {} }), null);
});
