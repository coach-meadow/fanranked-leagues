/**
 * The caps Optimize Lineup works to. The league caps pitcher starts at 10 a
 * matchup, and the scorer gives a longer matchup more in proportion to its days: 16 in the 11-day opening week, 20 over
 * the joined All-Star break. The optimizer read the cap unscaled, so after 10 starts it benched a team's starters in
 * the two weeks where the scorer would have counted 16 and 20.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { capRoom } from "./lineupOptimizer";
import { resetSchemaProbe } from "./schemaProbe";

test("cap room is counted against the matchup's own cap: 16 starts in an 11-day week, 20 in a 14-day one, 10 in a plain week", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const settings = { scoring: { format: "h2h_points" }, schedule: { period: { kind: "weekly", startDay: 1 } }, rules: { startsMax: 10 } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Caps", leagueType: "keeper", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "caps-41200", state: "in_season", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "u1", claimToken: "caps-a-41200", draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: "caps-b-41200", draftPosition: 2 },
  ]).returning();
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-03-25", endsOn: "2027-04-04", seasonYear: 2027 },
    { leagueId: league.id, week: 2, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-11", seasonYear: 2027 },
    { leagueId: league.id, week: 16, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-07-12", endsOn: "2027-07-25", seasonYear: 2027 },
  ]);
  // On a matchup's first day nothing has counted yet, so the room left is the matchup's whole cap.
  assert.deepEqual(await capRoom(d, league, A.id, "2027-03-25", "2027-03-25"), { startsLeft: 16, inningsLeft: null });
  assert.deepEqual(await capRoom(d, league, A.id, "2027-04-05", "2027-04-05"), { startsLeft: 10, inningsLeft: null });
  assert.deepEqual(await capRoom(d, league, A.id, "2027-07-12", "2027-07-12"), { startsLeft: 20, inningsLeft: null });
});
