/**
 * FINDINGS F16: a best ball pick is made at read time, and eligibility has no history, so a player's
 * positions changing mid-season used to move finished days (and the season standings) after the fact. The day-seat
 * worker now records each day's positions (E<date>), and a finished day or week picks with them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { resetSchemaProbe } from "./schemaProbe";
import { resetEligibilityCaches } from "./eligibility";
import { withLeagueTypeFormat } from "./leagueSetup";
import { snapshotDay, bestBallStartersByDay, daysBetween, eligibilityByDay, frozenEligibility } from "./dayLineups";
import { seasonStandings, seasonStandingsRows, resetDayTotalsCache } from "./seasonEngine";

let uniq = 9700;
const noonEt = (day: string) => Date.parse(`${day}T16:00:00Z`);

/** One OF seat and a bench. A (OF) homers once a day; B (listed 1B, so he can't take the OF seat) homers more. */
async function seed(period: "day" | "week", hrs: [string, string, number][]) {
  resetSchemaProbe();
  resetEligibilityCaches();
  resetDayTotalsCache();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('f16-a','Aye','NYY','{OF}'), ('f16-b','Bee','BOS','{1B}') ON CONFLICT (id) DO UPDATE SET positions = excluded.positions`);
  const tag = uniq++;
  const settings = {
    ...withLeagueTypeFormat("best_ball", { scoring: { format: "points", weights: { HR: 1 } }, rules: {}, bestBallLeague: { period } }, { teamCount: 2, seasonYear: 2026 }),
    roster: { slots: { OF: 1, BN: 1 } },
    calendar: { openingDay: "2026-06-04", seasonEnd: "2026-06-21" },
  };
  const [league] = await d.insert(hostedLeagues).values({ name: "F16", kind: "dynasty", leagueType: "redraft", commissionerUserId: "admin", teamCount: 2, seasonYear: 2026, inviteCode: `f16-${tag}`, state: "in_season", settings }).returning();
  const [A] = await d.insert(hostedFranchises).values([0, 1].map((i) => ({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i}`, claimToken: `f16-${tag}-${i}`, draftPosition: i + 1 }))).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "f16-a", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "f16-b", slot: "BN", acquiredVia: "draft" },
  ]);
  await d.insert(hostedScoringEvents).values(hrs.map(([pid, date, n]) => ({ sourceEventKey: `${pid}-${date}-HR-${tag}`, gameDate: date, playerId: pid, stat: "HR", value: String(n) })));
  const makeOf = async () => { await client.exec(`UPDATE players SET positions = '{1B,OF}' WHERE id = 'f16-b'`); resetEligibilityCaches(); resetDayTotalsCache(); };
  return { d, client, league, A, makeOf };
}

const starters = async (d: any, league: any, fid: string, days: string[], today: string) => {
  const picks = await bestBallStartersByDay(d, league, fid, days, today);
  return Object.fromEntries(days.map((x) => [x, picks.get(x)!.starters]));
};

test("frozenEligibility: a later day's record wins, a day with no record adds nothing", () => {
  const rec = new Map([["2026-06-08", new Map([["a", ["1B"]], ["b", ["C"]]])], ["2026-06-10", new Map([["a", ["1B", "OF"]]])]]);
  assert.deepEqual(Object.fromEntries(frozenEligibility(rec, ["2026-06-10", "2026-06-08", "2026-06-09"])), { a: ["1B", "OF"], b: ["C"] });
});

test("daily best ball (F16): a position change mid-season leaves finished days' picks and the standings alone", async () => {
  const { d, client, league, A, makeOf } = await seed("day", [["f16-a", "2026-06-04", 1], ["f16-b", "2026-06-04", 3], ["f16-a", "2026-06-05", 1], ["f16-b", "2026-06-05", 2], ["f16-b", "2026-06-06", 2]]);
  for (const day of ["2026-06-04", "2026-06-05"]) await snapshotDay(d, league, day, noonEt(day));
  const rec = await eligibilityByDay(d, A.id, ["2026-06-04", "2026-06-05"]);
  assert.deepEqual(rec.get("2026-06-04")!.get("f16-b"), ["1B"], "the worker records the day's positions");
  const before = await starters(d, league, A.id, ["2026-06-04", "2026-06-05"], "2026-06-06");
  assert.deepEqual(before, { "2026-06-04": ["f16-a"], "2026-06-05": ["f16-a"] });

  await makeOf();
  // Finished days keep the pick they had; the live day (and a closed day the worker never recorded) seats by today's positions.
  assert.deepEqual(await starters(d, league, A.id, ["2026-06-04", "2026-06-05", "2026-06-06"], "2026-06-06"), { ...before, "2026-06-06": ["f16-b"] });
  const points = Number(seasonStandingsRows(await seasonStandings(d, league.id, "2026-06-04", "2026-06-06")).find((r: any) => r.franchiseId === A.id)?.points);
  assert.equal(points, 1 + 1 + 2, "Jun 4 and 5 count A, as they did; Jun 6 (unrecorded) counts B");
  await client.close?.();
});

test("weekly best ball (F16): a finished week holds its pick; the live week picks with today's positions", async () => {
  // Week Mon Jun 8 to Sun Jun 14: A 7 homers, B 14; week Jun 15 to 21: A 1, B 5.
  const wk = daysBetween("2026-06-08", "2026-06-14");
  const { d, client, league, A, makeOf } = await seed("week", [
    ...wk.map((x) => ["f16-a", x, 1] as [string, string, number]), ...wk.map((x) => ["f16-b", x, 2] as [string, string, number]),
    ["f16-a", "2026-06-15", 1], ["f16-b", "2026-06-16", 5],
  ]);
  for (const day of [...wk, "2026-06-15"]) await snapshotDay(d, league, day, noonEt(day));
  await makeOf();
  const finished = await starters(d, league, A.id, wk, "2026-06-16");
  for (const x of wk) assert.deepEqual(finished[x], ["f16-a"], `${x}: the finished week keeps A`);
  // Jun 15 was recorded with B at 1B, but its week is still being played, so it seats by today's positions.
  assert.deepEqual((await starters(d, league, A.id, ["2026-06-15"], "2026-06-16"))["2026-06-15"], ["f16-b"]);
  await client.close?.();
});
