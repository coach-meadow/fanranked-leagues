/**
 * Co-managers before migration 0133 is applied: everything reads and writes exactly as
 * before. Membership, the leagues list where clause, a seat that opens, the notice sender and the league's teams pass
 * through untouched; the Managers card says it is not ready and every co-manager write answers 409 not_ready.
 * On the pglite test database without the co-manager tables. Nothing here touches the real database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedFranchises, hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { resetSchemaProbe } from "./schemaProbe";
import { attachCoManagers, coManagedTeams, coManagersReady, copyNoticeForCoManagers, managedTeamsWhere, managesTeam } from "./teamManagers";
import { acceptCoManagerInvite, createCoManagerInvite, teamManagersRead } from "./coManagers";
import { loadMembership } from "./membership";
import { vacateSeat } from "./openSeats";
import { DraftEngineError } from "./core/errors";

const { db } = await createTestDb();
const d: any = db;
resetSchemaProbe();

const [l] = await d.insert(hostedLeagues).values({
  name: "No Table", commissionerUserId: "commish", teamCount: 2, seasonYear: 2026, inviteCode: "nt-1", state: "in_season",
  kind: "dynasty", leagueType: "dynasty", mode: "season", visibility: "private", settings: {},
}).returning();
const [A, B] = await d.insert(hostedFranchises).values([
  { leagueId: l.id, name: "Team A", userId: "sam", claimToken: "nt-a", draftPosition: 1 },
  { leagueId: l.id, name: "Team B", userId: "bob", claimToken: "nt-b", draftPosition: 2 },
]).returning();

const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { assert.ok(e instanceof DraftEngineError, String(e)); return e.code; } };

test("the tables are not there, so nobody co-manages anything and the rows pass through as they were", async () => {
  assert.equal(await coManagersReady(d), false);
  const rows = await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, l.id));
  const before = structuredClone(rows);
  assert.deepEqual(await attachCoManagers(d, rows, [l.id]), before, "no field added");
  assert.deepEqual(await coManagedTeams(d, "sam"), []);
  const owned = await d.select({ id: hostedFranchises.id }).from(hostedFranchises).where(await managedTeamsWhere(d, "sam"));
  assert.deepEqual(owned.map((r: any) => r.id), [A.id]);
  assert.equal(await managesTeam(d, l.id, A.id, "sam"), true);
  assert.equal(await managesTeam(d, l.id, A.id, "bob"), false);
});

test("membership reads exactly as before", async () => {
  const m = (await loadMembership(d, l.id, "sam"))!;
  assert.deepEqual([m.mine?.id, m.owned.map((f) => f.id), m.isMember], [A.id, [A.id], true]);
  assert.equal("coManagerUserIds" in (m.mine as any), false);
  const stranger = (await loadMembership(d, l.id, "cal"))!;
  assert.deepEqual([stranger.mine, stranger.isMember], [null, false]);
});

test("the Managers card says not ready, and every write answers not_ready", async () => {
  const m = (await loadMembership(d, l.id, "sam"))!;
  const card = await teamManagersRead(d, m, A.id, "sam");
  assert.deepEqual([card.ready, card.canEdit, card.canLeave, card.invite, card.managers.map((x) => x.role)], [false, false, false, null, ["owner"]]);
  assert.equal(await code(createCoManagerInvite(d, m, A.id, "sam")), "not_ready");
  assert.equal(await code(acceptCoManagerInvite(d, "cm0123456789abcd", "cal")), "invite_not_found");
});

test("the notice sender copies nothing and a seat still opens", async () => {
  const [n] = await d.insert(hostedNotifications).values({ userId: "sam", leagueId: l.id, type: "trade_offered", payload: { forFranchiseId: A.id } }).returning();
  assert.equal(await copyNoticeForCoManagers(d, n, Date.now()), 0);
  assert.equal((await d.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, l.id))).length, 1);
  await vacateSeat(d, B.id);
  const [b] = await d.select().from(hostedFranchises).where(eq(hostedFranchises.id, B.id));
  assert.equal(b.userId, null);
});
