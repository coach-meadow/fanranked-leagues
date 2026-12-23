/**
 * What follows a seat opening: someone who runs no team
 * here any more stops being a co-commissioner and leaves the league's Discord roles, whichever way the seat opened
 * (leaving, Open the Team, Remove, Open Team from the open-team list). Someone who still runs a team keeps both.
 * The Discord call is watched through a mock of server/discord/guild.ts that keeps every real export.
 *
 * Run with --experimental-test-module-mocks.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";

const real = await import("../discord/guild");
const unseated: { leagueId: string; userId: string }[] = [];
mock.module("../discord/guild.ts", { namedExports: { ...real, unseatMember: async (_db: unknown, leagueId: string, userId: string) => { unseated.push({ leagueId, userId }); } } });

const { hostedLeagues, hostedFranchises, hostedLeagueAudit } = await import("../../shared/models/hostedLeagues");
const { hostedTeamManagers } = await import("../../shared/models/hostedTeamManagers");
const { leaveLeague } = await import("./leaveLeague");
const { unassignFranchise, removeFranchise, dropTeamlessCoCommissioner, teamlessCoCommissionerRows } = await import("./fun/gaps");
const { openTeam } = await import("./orphans");
const { resetSchemaProbe } = await import("./schemaProbe");

let uniq = 0;
async function seed(o: { multiTeam?: boolean; kind?: string } = {}) {
  resetSchemaProbe();
  const { db } = await createTestDb({ coManagers: true });
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({
    name: "Seat Left League", kind: o.kind ?? "dynasty", commissionerUserId: "boss", teamCount: 4, seasonYear: 2027, inviteCode: `left-${uniq++}`, state: "in_season", visibility: "private",
    settings: { commissioners: { co: ["co1", "co2"] }, ...(o.multiTeam ? { membership: { multiTeam: true } } : {}) },
  }).returning();
  const teams = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Boss Team", userId: "boss", claimToken: `left-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "Co One", userId: "co1", claimToken: `left-b-${uniq}`, draftPosition: 2 },
    { leagueId: league.id, name: "Co Two", userId: "co2", claimToken: `left-c-${uniq}`, draftPosition: 3 },
    { leagueId: league.id, name: "Mgr Team", userId: "mgr", claimToken: `left-d-${uniq}`, draftPosition: 4 },
  ]).returning();
  const co = async () => ((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings as any).commissioners.co;
  const fresh = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  return { d, league, teams, co, fresh };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * The Discord call is fired and never awaited, and its first run has a module to load, so wait for the calls
 * themselves (2 seconds at most), not a fixed 20 ms: a busy CI runner took longer than that.
 * With none expected, a stray call gets 20 ms to show up.
 */
async function settle(calls = 1) {
  if (calls === 0) return pause(20);
  for (let waited = 0; unseated.length < calls && waited < 2000; waited += 10) await pause(10);
}

test("a co-commissioner who leaves stops being one, the log says so, and the Discord roles go (IJ1, IJ7)", async () => {
  const { d, league, teams, co } = await seed();
  unseated.length = 0;
  assert.equal(await leaveLeague(d, league, teams[1], "co1"), null);
  assert.deepEqual(await co(), ["co2"]);
  const log = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.action, "co_commissioner_named"));
  assert.deepEqual(log.map((r: any) => [r.actorUserId, r.payload.userId, r.payload.on, r.payload.franchiseName]), [["co1", "co1", false, "Co One"]]);
  await settle();
  assert.deepEqual(unseated, [{ leagueId: league.id, userId: "co1" }]);
});

test("a plain manager who leaves loses the Discord roles too; nothing else changes (IJ7)", async () => {
  const { d, league, teams, co } = await seed();
  unseated.length = 0;
  assert.equal(await leaveLeague(d, league, teams[3], "mgr"), null);
  assert.deepEqual(await co(), ["co1", "co2"]);
  await settle();
  assert.deepEqual(unseated, [{ leagueId: league.id, userId: "mgr" }]);
});

test("Open the Team and Remove on a co-commissioner's seat take the role off the list (IJ1)", async () => {
  const { d, league, teams, co } = await seed();
  unseated.length = 0;
  await unassignFranchise(d, league, teams[1].id, "boss");
  assert.deepEqual(await co(), ["co2"]);
  await removeFranchise(d, league, teams[2].id, "boss");
  assert.deepEqual(await co(), []);
  // Both seats fire the Discord call without awaiting it. Wait for the two here, or a late one lands in the next
  // test's list after it is cleared and that test reads this league's call as its own (CI, Nov 30 2026).
  await settle(2);
  assert.deepEqual(unseated.map((u) => u.userId).sort(), ["co1", "co2"]);
});

test("Open Team from the open-team list takes the role off the list and the Discord roles away (IJ1, IJ7)", async () => {
  const { d, league, teams, co } = await seed();
  unseated.length = 0;
  await openTeam(d, league.id, teams[2].id, "boss");
  assert.deepEqual(await co(), ["co1"]);
  await settle();
  assert.deepEqual(unseated, [{ leagueId: league.id, userId: "co2" }]);
});

test("someone who still runs a team here keeps the role and the Discord roles: a second team, or one they co-manage", async () => {
  const { d, league, teams, co } = await seed({ multiTeam: true });
  const [extra] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Co One Again", userId: "co1", claimToken: `left-e-${uniq++}`, draftPosition: 5 }).returning();
  await d.insert(hostedTeamManagers).values({ leagueId: league.id, franchiseId: teams[3].id, userId: "co2", addedBy: "mgr" });
  unseated.length = 0;
  assert.equal(await leaveLeague(d, league, teams[1], "co1"), null);
  await unassignFranchise(d, league, teams[2].id, "boss");
  assert.deepEqual(await co(), ["co1", "co2"]);
  await settle(0);
  assert.deepEqual(unseated, []);
  void extra;
});

test("a co-commissioner left with no team from before is listed by name and the commissioner removes them (IJ1)", async () => {
  const { d, league, teams, co, fresh } = await seed();
  // A league from before the fix: co1's team was opened and the name stayed on the list.
  await d.update(hostedFranchises).set({ userId: null }).where(eq(hostedFranchises.id, teams[1].id));
  const now = await fresh();
  const all = await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const rows = await teamlessCoCommissionerRows(d, now, all);
  assert.deepEqual(rows.map((r) => r.userId), ["co1"]);
  // Only the commissioner; a seated co-commissioner is dropped from their own row instead.
  await assert.rejects(dropTeamlessCoCommissioner(d, now, all, "co2", "co1"), /Only the commissioner/);
  await assert.rejects(dropTeamlessCoCommissioner(d, now, all, "boss", "co2"), /runs a team/);
  await dropTeamlessCoCommissioner(d, now, all, "boss", "co1");
  assert.deepEqual(await co(), ["co2"]);
  assert.deepEqual(await teamlessCoCommissionerRows(d, await fresh(), all), []);
});
