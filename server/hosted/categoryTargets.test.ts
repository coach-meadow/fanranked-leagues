import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { appendStatEvents } from "./scoring/ledger";
import { teamTargets, seasonRemaining } from "./categoryTargets";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 9960;

test("seasonRemaining reads the calendar", () => {
  const lg = { seasonYear: 2027, mode: "season", settings: { calendar: { openingDay: "2027-04-01", seasonEnd: "2027-10-01" } } };
  assert.ok(Math.abs(seasonRemaining(lg, "2027-07-01") - 0.5) < 0.02);
  assert.equal(seasonRemaining(lg, "2027-11-01"), 0);
  assert.equal(seasonRemaining(lg, "2027-03-01"), 1);
});

test("teamTargets builds targets and title odds from the roto standings", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Target League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tgt-${uniq++}`, state: "in_season", settings: { scoring: { format: "roto_5x5", categories: ["HR", "SB"] }, calendar: { openingDay: "2027-04-01", seasonEnd: "2027-10-01" } } }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `tgt-a-${uniq}`, draftPosition: 1 }).returning();
  const [B] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `tgt-b-${uniq}`, draftPosition: 2 }).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "a1", slot: "bench" }, { leagueId: league.id, franchiseId: B.id, playerId: "b1", slot: "bench" }]);
  await appendStatEvents(d, [
    { sourceEventKey: "g:a1:HR", gameDate: "2027-05-01", playerId: "a1", stat: "HR", value: 30, gamePk: 1 },
    { sourceEventKey: "g:a1:SB", gameDate: "2027-05-01", playerId: "a1", stat: "SB", value: 5, gamePk: 1 },
    { sourceEventKey: "g:b1:HR", gameDate: "2027-05-01", playerId: "b1", stat: "HR", value: 28, gamePk: 1 },
    { sourceEventKey: "g:b1:SB", gameDate: "2027-05-01", playerId: "b1", stat: "SB", value: 40, gamePk: 1 },
  ]);
  const lg = (await d.select().from(hostedLeagues))[0];
  const r = await teamTargets(d, lg, B.id, { today: "2027-07-01" });
  assert.equal(r.kind, "roto");
  const by = Object.fromEntries(r.targets.map((t) => [t.cat, t]));
  assert.equal(by.HR.label, "push"); assert.equal(by.HR.gapUp, 2); assert.equal(by.HR.rank, 2);
  assert.equal(by.SB.label, "safe"); assert.equal(by.SB.rank, 1);
  assert.equal(r.odds.length, 2);
  assert.ok(r.mine); assert.equal(r.mine!.name, "Beta");
  assert.match(r.line, /Push HR/);
  const pts = await teamTargets(d, { ...lg, settings: { scoring: { format: "h2h_points" } } }, B.id, { today: "2027-07-01" });
  assert.equal(pts.kind, "points");
});
