import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { leaguePower } from "./powerRankings";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 9950;

test("leaguePower builds every team from rosters, ages, picks, standings and form", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Power League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `pow-${uniq++}`, state: "in_season", settings: { scoring: { format: "h2h_points", weights: { HR: 3 } } } }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `pow-a-${uniq}`, draftPosition: 1 }).returning();
  const [B] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `pow-b-${uniq}`, draftPosition: 2 }).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "a1", slot: "bench" }, { leagueId: league.id, franchiseId: A.id, playerId: "a2", slot: "bench" },
    { leagueId: league.id, franchiseId: B.id, playerId: "b1", slot: "bench" }, { leagueId: league.id, franchiseId: B.id, playerId: "b2", slot: "bench" },
  ]);
  await d.insert(hostedDraftPicks).values([{ leagueId: league.id, season: 2028, round: 1, originalFranchiseId: B.id, currentFranchiseId: B.id }, { leagueId: league.id, season: 2028, round: 2, originalFranchiseId: A.id, currentFranchiseId: B.id }]);
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", result: { kind: "h2h_points", a: 12, b: 4, winner: "a" } },
    { leagueId: league.id, week: 2, franchiseA: B.id, franchiseB: A.id, startsOn: "2027-04-12", endsOn: "2027-04-18", status: "final", result: { kind: "h2h_points", a: 3, b: 9, winner: "b" } },
  ]);
  const ranks = { staff: new Map([["a1", 5], ["a2", 30], ["b1", 120], ["b2", 200]]), dynasty: new Map<string, number>() };
  const ages = new Map<string, number | null>([["a1", 31], ["a2", 33], ["b1", 22], ["b2", 21]]);
  const lg = (await d.select().from(hostedLeagues))[0];
  const r = await leaguePower(d, lg, { ranks, ages, now: new Date("2027-06-01T12:00:00Z") });
  assert.equal(r.scored, true);
  assert.equal(r.teams.length, 2);
  const alpha = r.teams.find((t) => t.franchiseId === A.id)!, beta = r.teams.find((t) => t.franchiseId === B.id)!;
  assert.equal(alpha.projected, 1); assert.equal(beta.projected, 2);
  assert.equal(alpha.place, 1); assert.equal(alpha.form, "2-0 last 2");
  assert.equal(alpha.window, "contend"); assert.ok(alpha.vetShare >= 0.45);
  assert.equal(beta.window, "rebuild"); assert.ok(beta.youthShare >= 0.45);
  assert.ok(beta.pickValue > alpha.pickValue, "Beta holds both picks");
  assert.match(r.basis, /last three scored weeks/);
});
