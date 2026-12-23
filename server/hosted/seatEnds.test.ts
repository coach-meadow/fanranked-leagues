/**
 * Ending a seat ends every way back that hangs off it: a manager the commissioner
 * removed is refused by the invite link and Take Over until the commissioner lets them back in; Take Over from the page
 * is for leagues with a public page, or people already in the league; and a football public room's seat drops its
 * co-managers and its co-manager link when the drafter leaves, as every other seat does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedTeamManagerInvites, hostedTeamManagers } from "../../shared/models/hostedTeamManagers";
import { resetSchemaProbe } from "./schemaProbe";
import { claimByToken, joinByInvite, SeatRefused } from "./joinLeague";
import { claimOrphan, openTeam } from "./orphans";
import { unassignFranchise } from "./fun/gaps";
import { removedFromLeague, vacateRoomSeat } from "./openSeats";
import { DraftEngineError } from "./core/errors";
import { REMOVED_BY_COMMISSIONER_MESSAGE } from "../../shared/hosted/join";

let uniq = 0;

async function seed(visibility: "private" | "public" = "private") {
  resetSchemaProbe();
  const { db } = await createTestDb({ coManagers: true });
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Access League", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `acc-${uniq++}`, state: "in_season", visibility, settings: {} }).returning();
  const teams = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Commish", userId: "c", claimToken: `acc-c-${uniq++}`, draftPosition: 1 },
    { leagueId: league.id, name: "Bad Apple", userId: "bad", claimToken: `acc-b-${uniq++}`, draftPosition: 2 },
    { leagueId: league.id, name: "Third", userId: "m3", claimToken: `acc-t-${uniq++}`, draftPosition: 3 },
  ]).returning();
  const row = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  const managerOf = async (id: string) => (await d.select().from(hostedFranchises).where(eq(hostedFranchises.id, id)))[0].userId;
  return { d, league, teams, row, managerOf };
}
const codeOf = async (p: Promise<unknown>) => {
  try { await p; return null; } catch (e) { return e instanceof SeatRefused ? e.reason : e instanceof DraftEngineError ? e.code : String(e); }
};

test("a manager the commissioner removed cannot rejoin by the invite link, even naming their old team", async () => {
  const { d, league, teams, row, managerOf } = await seed();
  await unassignFranchise(d, league, teams[1].id, "c", "remove");
  assert.equal(await removedFromLeague(d, league.id, "bad"), true);
  assert.equal(await removedFromLeague(d, league.id, "m3"), false, "nobody else is touched");
  const e = await joinByInvite(d, await row(), { id: "bad" }, { franchiseId: teams[1].id }).catch((x) => x);
  assert.ok(e instanceof SeatRefused);
  assert.equal(e.reason, "removed");
  assert.equal(e.status, 403);
  assert.equal(e.message, REMOVED_BY_COMMISSIONER_MESSAGE);
  assert.equal(await managerOf(teams[1].id), null, "nobody seated");
  // Someone else still joins by the same link: no friction for anyone the commissioner did not remove.
  const out = await joinByInvite(d, await row(), { id: "friend" }, { franchiseId: teams[1].id });
  assert.equal(out.kind, "seated");
  assert.equal(await managerOf(teams[1].id), "friend");
});

test("the commissioner lets a removed manager back in with the team's claim link, and the invite link works again after", async () => {
  const { d, league, teams, row } = await seed();
  await unassignFranchise(d, league, teams[1].id, "c", "open");
  const [t] = await d.select().from(hostedFranchises).where(eq(hostedFranchises.id, teams[1].id));
  // Make sure the seat-taken row lands after the removal row.
  await new Promise((r) => setTimeout(r, 5));
  await claimByToken(d, { franchise: t, league: await row() }, { id: "bad" }, {});
  assert.equal(await removedFromLeague(d, league.id, "bad"), false);
});

test("Take Over: strangers only where the league has a public page; the removed manager never by either door", async () => {
  const { d, league, teams, row, managerOf } = await seed();
  await openTeam(d, league.id, teams[1].id, "c");
  assert.equal(await codeOf(claimOrphan(d, league.id, teams[1].id, { id: "stranger" })), "not_found", "a private league's open team is not on offer to a stranger");
  assert.equal(await codeOf(claimOrphan(d, league.id, teams[1].id, { id: "bad" })), "not_found", "nor to the manager just removed");
  assert.equal(await codeOf(claimOrphan(d, league.id, teams[1].id, { id: "bad" }, null, "discord")), "bad_franchise", "the league's own Discord card refuses the removed manager too");
  assert.equal(await managerOf(teams[1].id), null);
  // Listed as Looking for Managers: the public page offers it, and a stranger takes it.
  await d.update(hostedLeagues).set({ settings: { ...(await row()).settings, marketplace: { listed: true } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal(await codeOf(claimOrphan(d, league.id, teams[1].id, { id: "bad" })), "bad_franchise");
  const got = await claimOrphan(d, league.id, teams[1].id, { id: "stranger" });
  assert.equal(got.ok, true);
  assert.equal(await managerOf(teams[1].id), "stranger");
});

test("Take Over from the league's own Discord card still seats someone new in a private league", async () => {
  const { d, league, teams, managerOf } = await seed();
  await openTeam(d, league.id, teams[2].id, "c");
  const got = await claimOrphan(d, league.id, teams[2].id, { id: "discord-friend" }, null, "discord");
  assert.equal(got.ok, true);
  assert.equal(await managerOf(teams[2].id), "discord-friend");
  const log = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.ok(log.some((r: any) => r.action === "team_claimed" && r.actorUserId === "discord-friend"));
});

test("a public room seat freed by the matcher drops its co-managers and its co-manager link", async () => {
  const { d, league, teams } = await seed();
  await d.insert(hostedTeamManagers).values({ leagueId: league.id, franchiseId: teams[1].id, userId: "alt", addedBy: "bad" });
  await d.insert(hostedTeamManagerInvites).values({ code: `cm-${uniq++}`, leagueId: league.id, franchiseId: teams[1].id, createdBy: "bad" });
  await d.transaction(async (tx: any) => vacateRoomSeat(tx, teams[1].id, new Date()));
  assert.equal((await d.select().from(hostedTeamManagers).where(eq(hostedTeamManagers.franchiseId, teams[1].id))).length, 0);
  const links = await d.select().from(hostedTeamManagerInvites).where(eq(hostedTeamManagerInvites.franchiseId, teams[1].id));
  assert.ok(links.length === 1 && links[0].revokedAt, "the link is turned off");
});
