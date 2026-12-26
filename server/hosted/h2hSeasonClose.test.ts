/**
 * A head-to-head season closed by the nightly job (the champion crowned, or Season End with no playoffs) writes its
 * archive row through closeSeason, and League History reads that row until the rollover. Its lines must be each
 * team's record, as the rollover's snapshot writes them, never a season points total no head-to-head table shows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { closeSeason } from "./fun/commish";
import { finalStandingsRows, archivedSeasonDetail } from "./rollover";
import { resetSchemaProbe } from "./schemaProbe";
import { finalizeDueWeeks } from "./weekFinalize";

for (const format of ["h2h_categories", "h2h_points"] as const) {
  test(`${format}: the close's archive lines are the teams' records, so League History shows them before the rollover`, async () => {
    resetSchemaProbe();
    const { db } = await createTestDb();
    const d: any = db;
    const [league] = await d.insert(hostedLeagues).values({ name: `Close ${format}`, kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `h2h-close-${format}`, state: "in_season", settings: { scoring: { format, categories: ["HR", "R", "SB"] } } }).returning();
    const [A, B] = await d.insert(hostedFranchises).values([
      { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `hc-a-${format}`, draftPosition: 1 },
      { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `hc-b-${format}`, draftPosition: 2 },
    ]).returning();
    const result = format === "h2h_points" ? { kind: "h2h_points", a: 120.5, b: 99, winner: "a" } : { kind: "h2h_categories", wins: 2, losses: 1, ties: 0, perCategory: [] };
    for (const week of [1, 2]) await d.insert(hostedMatchups).values({ leagueId: league.id, week, franchiseA: A.id, franchiseB: B.id, startsOn: `2027-04-0${week * 2}`, endsOn: `2027-04-0${week * 2 + 1}`, status: "final", seasonYear: 2027, result });
    const lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
    await closeSeason(d, lg, "system", await finalStandingsRows(d, lg), { nowMs: Date.UTC(2027, 8, 28) });
    const [row] = await d.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
    // Each category is a game by default: 2-1 a week over two weeks.
    const [w, l] = format === "h2h_points" ? [2, 0] : [4, 2];
    assert.deepEqual(row.standings.map((s: any) => [s.name, s.line]), [["Alpha", `${w}-${l}`], ["Beta", `${l}-${w}`]]);
    const detail = await archivedSeasonDetail(d, league.id, 2027);
    assert.deepEqual(detail.standings!.rows.map((r: any) => [r.name, r.wins, r.losses]), [["Alpha", w, l], ["Beta", l, w]]);
  });
}

test("a season the bracket decided archives its champion as the playoff champion", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Close bracket", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "h2h-close-bracket", state: "in_season", settings: { scoring: { format: "h2h_points" } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: "hcb-a", draftPosition: 1 },
    { leagueId: league.id, name: "Beta", userId: "u2", claimToken: "hcb-b", draftPosition: 2 },
  ]).returning();
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", seasonYear: 2027, result: { kind: "h2h_points", a: 120, b: 99, winner: "a" } });
  // Beta won the bracket from the second seed.
  await d.update(hostedLeagues).set({ settings: { scoring: { format: "h2h_points" }, playoffs: { teams: 2, seeds: { [A.id]: 1, [B.id]: 2 }, champion: B.id, runnerUp: A.id } } }).where(eq(hostedLeagues.id, league.id));
  const lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  await closeSeason(d, lg, "system", await finalStandingsRows(d, lg), { nowMs: Date.UTC(2027, 8, 28) });
  const [row] = await d.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  assert.equal(row.awards.champion, B.id);
  assert.equal(row.awards.playoffChampion, true);
});

test("the nightly close writes Best Record and Most Points into the archive, as the rollover would", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Close awards", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "h2h-close-awards", state: "in_season", settings: { scoring: { format: "h2h_points" }, calendar: { seasonEnd: "2027-04-11" } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: "hca-a", draftPosition: 1 },
    { leagueId: league.id, name: "Beta", userId: "u2", claimToken: "hca-b", draftPosition: 2 },
  ]).returning();
  // Alpha wins both weeks; Beta scores more over the season.
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-07", status: "final", seasonYear: 2027, result: { kind: "h2h_points", a: 101, b: 100, winner: "a" } },
    { leagueId: league.id, week: 2, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-08", endsOn: "2027-04-11", status: "final", seasonYear: 2027, result: { kind: "h2h_points", a: 51, b: 200, winner: "a" } },
  ]);
  const final = async (_d: any, _from: string, to: string): Promise<any[]> => [{ gamePk: 9, gameDate: to, status: "Final", homeTeamId: 1, awayTeamId: 2 }];
  const r = await finalizeDueWeeks(d, { nowMs: Date.parse("2027-04-12T16:00:00Z"), gamesFor: final });
  assert.deepEqual(r.closed, [league.id]);
  const [row] = await d.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  assert.equal(row.awards.bestRecord, A.id);
  assert.equal(row.awards.bestRecordName, "Alpha");
  assert.equal(row.awards.mostPoints, B.id);
  assert.equal(row.awards.mostPointsName, "Beta");
});
