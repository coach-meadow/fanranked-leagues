import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

process.env.ADMIN_EMAILS = "boss@fanranked.com";

import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { handoffOf, handoffPath, liveHandoffOf, takeoverTeams, withoutHandoff, HANDOFF_REFUSALS } from "../../shared/hosted/leagueHandoff";
import { acceptHandoff, cancelHandoffLink, handoffLinkFor, handoffPreview, handoffTarget, makeHandoffLink, mayHandOff } from "./leagueHandoff";
import { redactSettings } from "./leagueApi";
import { renameOpenTeam, MANAGED_TEAM_NAME_REFUSAL } from "./teamIdentity";
import { SETTINGS_KEPT_ON_RESTORE } from "./leagueBackup";
import { renderNotificationEmail } from "./notifySender";

const BOSS = { id: "boss", email: "boss@fanranked.com" };
const CHRIS = { id: "chris", email: "chris@example.com" };

let uniq = 9400;
/** A nine-team keeper league the admin set up. `bossSeat`: the admin sits on the first team, as a wizard create leaves them. */
async function seed(db: any, o: { bossSeat?: boolean; settings?: any; visibility?: string } = {}) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Scrooges", commissionerUserId: BOSS.id, teamCount: 3, seasonYear: 2027, inviteCode: `ho-${uniq++}`, state: "setup", kind: "dynasty", leagueType: "keeper",
    visibility: o.visibility ?? "private", settings: o.settings ?? {},
  }).returning();
  const teams = await db.insert(hostedFranchises).values([
    { leagueId: league.id, name: "SoWatt", userId: o.bossSeat ? BOSS.id : null, claimToken: `h-${uniq++}`, draftPosition: 1 },
    { leagueId: league.id, name: "Team 2", userId: null, claimToken: `h-${uniq++}`, draftPosition: 2 },
    { leagueId: league.id, name: "Crowbars", userId: null, claimToken: `h-${uniq++}`, draftPosition: 3 },
  ]).returning();
  return { league, teams };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const teamsNow = (db: any, leagueId: string) => db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
const tokenOf = (path: string) => path.split("/").pop() as string;

test("the pure rules: where the link lives, the teams on offer, and settings without it", () => {
  assert.equal(handoffOf({}), null);
  assert.equal(handoffOf({ handoff: { token: "" } }), null);
  assert.deepEqual(handoffOf({ handoff: { token: "abc", by: "boss", at: "2026-11-24T00:00:00.000Z" } }), { token: "abc", by: "boss", at: "2026-11-24T00:00:00.000Z" });
  assert.equal(handoffPath("abc"), "/leagues/handoff/abc");
  const teams = [{ id: "a", userId: null }, { id: "b", userId: "boss" }, { id: "c", userId: "someone" }];
  assert.deepEqual(takeoverTeams(teams, "boss").map((t) => t.id), ["a", "b"], "open teams and the sender's own, never another manager's");
  assert.deepEqual(withoutHandoff({ handoff: { token: "abc" }, rules: 1 }), { rules: 1 });
  const same = { rules: 1 };
  assert.equal(withoutHandoff(same), same, "nothing to strip returns the same object");
});

test("only the league's own commissioner, when a Fantasy Baseball Leagues admin, may make or cancel the link", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db);
  assert.equal(mayHandOff(league, BOSS), true);
  assert.equal(mayHandOff(league, CHRIS), false);
  await assert.rejects(makeHandoffLink(db as any, league, CHRIS), new RegExp(HANDOFF_REFUSALS.ownerOnly));
  // A commissioner who is not an admin: the league is theirs, and the link is still refused.
  const [theirs] = await (db as any).insert(hostedLeagues).values({ name: "Theirs", commissionerUserId: CHRIS.id, teamCount: 0, seasonYear: 2027, inviteCode: `ho-${uniq++}`, state: "setup", kind: "dynasty", settings: {} }).returning();
  assert.equal(mayHandOff(theirs, CHRIS), false);
  await assert.rejects(makeHandoffLink(db as any, theirs, CHRIS), new RegExp(HANDOFF_REFUSALS.adminOnly));
  // A sample league is never handed off.
  const { league: sample } = await seed(db, { visibility: "sample" });
  assert.equal(mayHandOff(sample, BOSS), false);
  await assert.rejects(makeHandoffLink(db as any, sample, BOSS), new RegExp(HANDOFF_REFUSALS.sample));

  const made = await makeHandoffLink(db as any, league, BOSS);
  const first = tokenOf(made.path);
  assert.match(made.path, /^\/leagues\/handoff\/[a-z0-9]{16,24}$/);
  assert.equal((await handoffTarget(db as any, first))?.id, league.id);
  assert.deepEqual(handoffLinkFor(await fresh(db, league.id), BOSS), { path: made.path });
  assert.equal(handoffLinkFor(await fresh(db, league.id), CHRIS), null, "nobody else is shown the link");
  // A second link replaces the first.
  const again = await makeHandoffLink(db as any, await fresh(db, league.id), BOSS);
  assert.notEqual(again.path, made.path);
  assert.equal(await handoffTarget(db as any, first), null);
  await cancelHandoffLink(db as any, await fresh(db, league.id), BOSS);
  assert.equal(await handoffTarget(db as any, tokenOf(again.path)), null);
  assert.equal(handoffOf((await fresh(db, league.id)).settings), null);
  assert.equal(await handoffTarget(db as any, ""), null);
});

test("the link never reaches a member's settings, and a restore keeps today's link, not the backup's", async () => {
  const settings = { handoff: { token: "secret", by: "boss", at: "x" }, rules: { a: 1 } };
  assert.equal("handoff" in redactSettings(settings, { userId: "boss", franchiseIds: [], isCommissioner: true }), false);
  assert.equal("handoff" in redactSettings(settings), false);
  assert.ok((SETTINGS_KEPT_ON_RESTORE as readonly string[]).includes("handoff"));
});

test("the preview lists the teams to pick from with their players, and says who the reader is", async () => {
  const { db } = await createTestDb();
  const { league, teams } = await seed(db, { bossSeat: true });
  await (db as any).update(hostedFranchises).set({ userId: "dana" }).where(eq(hostedFranchises.id, teams[2].id));
  await (db as any).insert(hostedRosters).values([{ leagueId: league.id, franchiseId: teams[0].id, playerId: "p1" }, { leagueId: league.id, franchiseId: teams[0].id, playerId: "p2" }]);
  const out = await handoffPreview(db as any, league, null);
  assert.deepEqual(out.league, { id: league.id, number: null, name: "Scrooges", teamCount: 3, seasonYear: 2027, path: `/leagues/fun/${league.id}` });
  assert.deepEqual(out.teams, [{ id: teams[0].id, name: "SoWatt", players: 2 }, { id: teams[1].id, name: "Team 2", players: 0 }], "the sender's team and the open one; never the team another manager runs");
  assert.equal(out.yours, null);
  assert.equal(out.sender, false);
  assert.equal((await handoffPreview(db as any, league, BOSS.id)).sender, true);
  assert.deepEqual((await handoffPreview(db as any, league, "dana")).yours, { id: teams[2].id, name: "Crowbars" });
});

test("using the link on an open team: the new commissioner is seated and takes the league, the admin is gone", async () => {
  const { db } = await createTestDb();
  const { league, teams } = await seed(db, { settings: { commissioners: { co: ["helper"] } } });
  const { path } = await makeHandoffLink(db as any, league, BOSS);
  const token = tokenOf(path);
  await assert.rejects(acceptHandoff(db as any, token, BOSS, { franchiseId: teams[0].id }), new RegExp(HANDOFF_REFUSALS.sender.slice(0, 28)));
  await assert.rejects(acceptHandoff(db as any, token, CHRIS, {}), new RegExp(HANDOFF_REFUSALS.pick));
  await assert.rejects(acceptHandoff(db as any, token, CHRIS, { franchiseId: teams[0].id, teamName: "q" }), /at least/i);
  assert.equal((await teamsNow(db, league.id)).filter((t: any) => t.userId).length, 0, "a refused name seats nobody");

  const out = await acceptHandoff(db as any, token, CHRIS, { franchiseId: teams[0].id });
  assert.deepEqual(out, { ok: true, leagueId: league.id, leagueNumber: null, franchiseId: teams[0].id, teamName: "SoWatt" });
  const after = await fresh(db, league.id);
  assert.equal(after.commissionerUserId, CHRIS.id);
  assert.deepEqual(after.settings.commissioners.co, ["helper"], "the admin is not kept as a co-commissioner; the others stay");
  assert.equal(handoffOf(after.settings), null, "the link is used up");
  assert.equal((await teamsNow(db, league.id)).find((t: any) => t.id === teams[0].id).userId, CHRIS.id);
  // The new commissioner's notice comes from Fantasy Baseball Leagues and does not say anyone stays on.
  const [notice] = await (db as any).select().from(hostedNotifications).where(eq(hostedNotifications.userId, CHRIS.id));
  assert.equal(notice.type, "commissioner_transferred");
  assert.equal(notice.payload.byName, "Fantasy Baseball Leagues");
  assert.equal(notice.payload.leaves, true);
  const mail = renderNotificationEmail(notice as any);
  assert.match(JSON.stringify(mail), /Fantasy Baseball Leagues handed you Scrooges\. Settings, invites and the draft are yours\./);
  assert.doesNotMatch(JSON.stringify(mail), /stay on as a co-commissioner/);
  // A second person with a copy of the link finds it gone.
  await assert.rejects(acceptHandoff(db as any, token, { id: "late" }, { franchiseId: teams[1].id }), new RegExp(HANDOFF_REFUSALS.gone));
  assert.equal(await handoffTarget(db as any, token), null);
});

test("using the link on the admin's own team: the team changes hands, a new name lands, and the admin's other teams open", async () => {
  const { db } = await createTestDb();
  const { league, teams } = await seed(db, { bossSeat: true, settings: { membership: { multiTeam: true }, commissioners: { co: ["boss-alt", BOSS.id] } } });
  await (db as any).update(hostedFranchises).set({ userId: BOSS.id }).where(eq(hostedFranchises.id, teams[1].id));
  const firstClaim = teams[1].claimToken;
  const token = tokenOf((await makeHandoffLink(db as any, league, BOSS)).path);
  const out = await acceptHandoff(db as any, token, CHRIS, { franchiseId: teams[0].id, teamName: "So Watt Now" });
  assert.equal(out.teamName, "So Watt Now");
  const now = await teamsNow(db, league.id);
  const byId = new Map(now.map((t: any) => [t.id, t]));
  assert.equal((byId.get(teams[0].id) as any).userId, CHRIS.id);
  assert.equal((byId.get(teams[0].id) as any).name, "So Watt Now");
  assert.equal((byId.get(teams[1].id) as any).userId, null, "the admin's other team opens");
  assert.notEqual((byId.get(teams[1].id) as any).claimToken, firstClaim, "with a new claim link, as any vacated team gets");
  const after = await fresh(db, league.id);
  assert.equal(after.commissionerUserId, CHRIS.id);
  assert.deepEqual(after.settings.commissioners.co, ["boss-alt"], "the admin is dropped from the co-commissioners too");
  assert.equal(after.settings.membership.multiTeam, true, "the rest of the settings are untouched");
});

test("a team another manager runs is refused, and a reader who already runs a team here keeps it", async () => {
  const { db } = await createTestDb();
  const { league, teams } = await seed(db, { bossSeat: true });
  await (db as any).update(hostedFranchises).set({ userId: "dana" }).where(eq(hostedFranchises.id, teams[2].id));
  const token = tokenOf((await makeHandoffLink(db as any, league, BOSS)).path);
  await assert.rejects(acceptHandoff(db as any, token, CHRIS, { franchiseId: teams[2].id }), new RegExp(HANDOFF_REFUSALS.taken));
  assert.equal((await fresh(db, league.id)).commissionerUserId, BOSS.id, "a refusal changes nothing");
  assert.ok(handoffOf((await fresh(db, league.id)).settings), "and leaves the link working");
  // Dana already runs Crowbars: she names no team, keeps hers and takes the league. The admin's team opens.
  const out = await acceptHandoff(db as any, token, { id: "dana" }, {});
  assert.equal(out.franchiseId, teams[2].id);
  assert.equal((await fresh(db, league.id)).commissionerUserId, "dana");
  assert.equal((await teamsNow(db, league.id)).find((t: any) => t.id === teams[0].id).userId, null);
});

test("the commissioner names a team nobody manages; a managed team stays its manager's to name", async () => {
  const { db } = await createTestDb();
  const { league, teams } = await seed(db, { bossSeat: true });
  const ok = await renameOpenTeam(db as any, league.id, teams[1].id, { name: "  Brokeback  " });
  assert.deepEqual(ok, { ok: true, rename: { name: "Brokeback" } });
  assert.equal((await teamsNow(db, league.id)).find((t: any) => t.id === teams[1].id).name, "Brokeback");
  const short = await renameOpenTeam(db as any, league.id, teams[1].id, { name: "x" });
  assert.equal(short.ok, false);
  assert.equal((await teamsNow(db, league.id)).find((t: any) => t.id === teams[1].id).name, "Brokeback", "a refused name writes nothing");
  await assert.rejects(renameOpenTeam(db as any, league.id, teams[0].id, { name: "Mine Now" }), new RegExp(MANAGED_TEAM_NAME_REFUSAL));
  await assert.rejects(renameOpenTeam(db as any, league.id, "no-such-team", { name: "Ghosts" }), /team not found/);
  const { teams: other } = await seed(db);
  await assert.rejects(renameOpenTeam(db as any, league.id, other[1].id, { name: "Wrong League" }), /team not found/, "a team of another league is not this league's to name");
});

test("a link stops working once the role has moved by any other path: it never takes the league from a commissioner who did not make it", async () => {
  const { db } = await createTestDb();
  const { league, teams } = await seed(db);
  const { path } = await makeHandoffLink(db as any, league, BOSS);
  const token = tokenOf(path);
  assert.ok(liveHandoffOf(await fresh(db, league.id)));
  // The role moves to Chris by another path; the old link is left in settings.
  await db.update(hostedLeagues).set({ commissionerUserId: CHRIS.id }).where(eq(hostedLeagues.id, league.id));
  const moved = await fresh(db, league.id);
  assert.ok(handoffOf(moved.settings), "the link is still stored");
  assert.equal(liveHandoffOf(moved), null);
  assert.equal(await handoffTarget(db as any, token), null, "the page finds nothing");
  await assert.rejects(acceptHandoff(db as any, token, { id: "stranger" }, { franchiseId: teams[1].id }), new RegExp(HANDOFF_REFUSALS.gone.slice(0, 20)));
  assert.equal((await fresh(db, league.id)).commissionerUserId, CHRIS.id, "Chris keeps the league");
  assert.equal(handoffLinkFor(moved, CHRIS), null);
});
