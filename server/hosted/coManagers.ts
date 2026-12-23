/**
 * Co-managers: the writes and the Managers card's read. Two or more people run one team in a
 * FanRanked-hosted league: its owner (hosted_franchises.user_id) and up to two co-managers (hosted_team_managers,
 * migration 0133). The rules and the words are shared/hosted/coManagers.ts; who manages a team, read from the
 * database, is server/hosted/teamManagers.ts. The website's routes (server/routes/hostedTeamManagers.routes.ts) and the
 * app's (server/routes/appApiTeamManagers.routes.ts) both run these, so a refusal, a log row and a chat line are one.
 *
 * Before the migration every write answers 409 `not_ready` and the read says `ready: false`; nothing else changes.
 */
import { randomBytes } from "crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedTeamManagerInvites, hostedTeamManagers } from "../../shared/models/hostedTeamManagers";
import {
  coManagerInviteCode, coManagerInvitePath, coManagerJoinRefusal, coManagerRefusalMessage, coManagersOf, isCoManager,
  isTeamOwner, MAX_CO_MANAGERS, mayEditCoManagers, type CoManagerRefusal,
} from "../../shared/hosted/coManagers";
import { clockNow } from "../lib/clock";
import { multiTeamOn } from "./actingFranchise";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { postSystemMessage } from "./fun/onboarding";
import { leagueNumberOf } from "./fun/leagueNumber";
import { poolIdentities } from "./managerNames";
import { bumpLeague } from "./leagueReadCache";
import { handOverSeat, runsAnotherTeam } from "./openSeats";
import { isSample } from "./leagueViewer";
import { attachCoManagers, coManagersReady } from "./teamManagers";
import { leagueById, teamRowsOf } from "./rows";

const fail = (code: string, message: string) => new DraftEngineError(code, message);
const NOT_READY = "Co-managers are not turned on yet.";

/** The HTTP status each co-manager refusal answers with, on the website and in the app. */
export function coManagerErrorStatus(code: string): number {
  if (code === "not_found" || code === "invite_not_found") return 404;
  if (code === "not_allowed" || code === "not_a_member" || code === "sample_league") return 403;
  if (code === "bad_request") return 400;
  return 409;
}

/** The part of a membership these read: the league, its teams with their co-managers, and the caller's place. */
export interface ManagersMembership {
  league: { id: string; name: string; settings: any; visibility?: string | null; commissionerUserId: string | null };
  franchises: { id: string; name: string; userId: string | null; coManagerUserIds?: readonly string[] | null }[];
  isCommissioner: boolean;
  isMember: boolean;
  viewer?: boolean;
}

export interface TeamManagerView {
  userId: string; name: string; role: "owner" | "co_manager"; addedAt: string | null; you: boolean;
  /** The caller may remove this co-manager (owner or commissioner; never the owner, never themselves: that is Leave). */
  canRemove: boolean;
  /** The caller, the owner, may make this co-manager the owner. */
  canMakeOwner: boolean;
}

export interface TeamManagersView {
  ready: boolean;
  franchiseId: string;
  teamName: string;
  max: number;
  managers: TeamManagerView[];
  isOwner: boolean;
  isCoManager: boolean;
  /** Invite and remove co-managers: the owner or the commissioner. */
  canEdit: boolean;
  /** A co-manager may leave on their own. */
  canLeave: boolean;
  /** The owner may hand the team to a co-manager. */
  canHandOver: boolean;
  full: boolean;
  /** The live invite link, for someone who can edit; null otherwise or when none is live. */
  invite: { code: string; path: string } | null;
}

async function namesOf(db: HostedDb, ids: string[]): Promise<Map<string, string>> {
  const identity = await poolIdentities(db, ids);
  return new Map(ids.map((id) => [id, identity.get(id)?.manager ?? identity.get(id)?.name ?? "Member"]));
}

/** The team's row now, with its co-managers attached; 404 when it is not in the league. */
async function teamNow(db: HostedDb, leagueId: string, franchiseId: string) {
  const [row] = await db.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, leagueId)));
  if (!row) throw fail("not_found", "Team not found");
  await attachCoManagers(db, [row], [leagueId]);
  return row as typeof hostedFranchises.$inferSelect & { coManagerUserIds?: string[] };
}

async function liveInvite(db: HostedDb, franchiseId: string): Promise<{ code: string } | null> {
  const [row] = await db.select({ code: hostedTeamManagerInvites.code }).from(hostedTeamManagerInvites)
    .where(and(eq(hostedTeamManagerInvites.franchiseId, franchiseId), sql`${hostedTeamManagerInvites.revokedAt} is null`))
    .orderBy(sql`${hostedTeamManagerInvites.createdAt} desc`).limit(1);
  return row ?? null;
}

async function audit(db: HostedDb, leagueId: string, actorUserId: string, action: string, payload: Record<string, unknown>) {
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload }).catch((e) => console.warn("[co-managers] log row:", e?.message ?? e));
}

function refuseWrites(m: ManagersMembership) {
  if (isSample(m.league as any) || m.viewer) throw fail("sample_league", coManagerRefusalMessage.sample_league);
  if (!m.isMember) throw fail("not_a_member", "Not a member of this league");
}

async function requireReady(db: HostedDb) {
  if (!(await coManagersReady(db))) throw fail("not_ready", NOT_READY);
}

/** The Managers card: who runs the team, and what the caller may do there. Any member of the league reads it. */
export async function teamManagersRead(db: HostedDb, m: ManagersMembership, franchiseId: string, viewerId: string | null): Promise<TeamManagersView> {
  if (!m.isMember) throw fail("not_a_member", "Not a member of this league");
  const team = m.franchises.find((f) => f.id === franchiseId);
  if (!team) throw fail("not_found", "Team not found");
  const ready = await coManagersReady(db);
  const co = coManagersOf(team);
  const added = new Map<string, string | null>();
  if (ready && co.length) {
    const rows = await db.select({ userId: hostedTeamManagers.userId, addedAt: hostedTeamManagers.addedAt }).from(hostedTeamManagers)
      .where(eq(hostedTeamManagers.franchiseId, franchiseId)).orderBy(asc(hostedTeamManagers.addedAt));
    for (const r of rows) added.set(String(r.userId), r.addedAt ? new Date(r.addedAt).toISOString() : null);
  }
  const ids = team.userId ? [team.userId, ...co] : [];
  const names = await namesOf(db, ids);
  const isOwner = isTeamOwner(team, viewerId);
  const coManager = isCoManager(team, viewerId);
  const canEdit = ready && !!team.userId && mayEditCoManagers({ isOwner, isCommissioner: m.isCommissioner }) && !isSample(m.league as any) && !m.viewer;
  const invite = canEdit ? await liveInvite(db, franchiseId) : null;
  return {
    ready,
    franchiseId,
    teamName: team.name,
    max: MAX_CO_MANAGERS,
    managers: ids.map((id, i) => ({
      userId: id, name: names.get(id) ?? "Member", role: i === 0 ? "owner" : "co_manager", addedAt: i === 0 ? null : added.get(id) ?? null, you: id === viewerId,
      canRemove: canEdit && i > 0 && id !== viewerId,
      canMakeOwner: ready && isOwner && i > 0 && !m.viewer,
    })),
    isOwner,
    isCoManager: coManager,
    canEdit,
    canLeave: ready && coManager && !m.viewer,
    canHandOver: ready && isOwner && co.length > 0 && !m.viewer,
    full: co.length >= MAX_CO_MANAGERS,
    invite: invite ? { code: invite.code, path: coManagerInvitePath(invite.code) } : null,
  };
}

/** The owner or the commissioner may change this team's co-managers; anyone else is refused. */
function requireEditor(m: ManagersMembership, team: { userId: string | null }, actorUserId: string) {
  if (!team.userId) throw fail("team_open", coManagerRefusalMessage.team_open);
  if (!mayEditCoManagers({ isOwner: isTeamOwner(team, actorUserId), isCommissioner: m.isCommissioner })) {
    throw fail("not_allowed", "Only the team's owner or the commissioner can change its co-managers");
  }
}

/** A new co-manager link for the team (any older one stops working). The owner or the commissioner. */
export async function createCoManagerInvite(db: HostedDb, m: ManagersMembership, franchiseId: string, actorUserId: string): Promise<{ code: string; path: string }> {
  refuseWrites(m);
  await requireReady(db);
  const team = await teamNow(db, m.league.id, franchiseId);
  requireEditor(m, team, actorUserId);
  const code = coManagerInviteCode(randomBytes(8).toString("hex"));
  const at = new Date(clockNow());
  await db.transaction(async (tx) => {
    await tx.update(hostedTeamManagerInvites).set({ revokedAt: at })
      .where(and(eq(hostedTeamManagerInvites.franchiseId, franchiseId), sql`${hostedTeamManagerInvites.revokedAt} is null`));
    await tx.insert(hostedTeamManagerInvites).values({ code, leagueId: m.league.id, franchiseId, createdBy: actorUserId, createdAt: at });
  });
  await audit(db, m.league.id, actorUserId, "co_manager_link", { franchiseId, franchiseName: team.name, on: true });
  return { code, path: coManagerInvitePath(code) };
}

/** Turn the team's link off. Turning off a link that is already off is the same answer. */
export async function revokeCoManagerInvite(db: HostedDb, m: ManagersMembership, franchiseId: string, actorUserId: string): Promise<{ ok: true }> {
  refuseWrites(m);
  await requireReady(db);
  const team = await teamNow(db, m.league.id, franchiseId);
  requireEditor(m, team, actorUserId);
  const off = await db.update(hostedTeamManagerInvites).set({ revokedAt: new Date(clockNow()) })
    .where(and(eq(hostedTeamManagerInvites.franchiseId, franchiseId), sql`${hostedTeamManagerInvites.revokedAt} is null`)).returning({ code: hostedTeamManagerInvites.code });
  if (off.length) await audit(db, m.league.id, actorUserId, "co_manager_link", { franchiseId, franchiseName: team.name, on: false });
  return { ok: true };
}

export interface CoManagerInvitePreview {
  leagueId: string;
  leagueNumber: number | null;
  leagueName: string;
  franchiseId: string;
  teamName: string;
  ownerName: string | null;
  /** They already co-manage this team: accepting again changes nothing. */
  already: boolean;
  /** Why accepting would be refused, or null. */
  refusal: CoManagerRefusal | null;
}

/**
 * The league and team a link names. A turned-off link names nothing, except to `reader` when they already co-manage
 * its team: a link works once, so their own retry, or a second look at the page, still answers "already".
 */
async function inviteTarget(db: HostedDb, code: string, reader?: string) {
  if (!(await coManagersReady(db))) throw fail("invite_not_found", coManagerRefusalMessage.invite_not_found);
  const [inv] = await db.select().from(hostedTeamManagerInvites).where(eq(hostedTeamManagerInvites.code, String(code).slice(0, 24)));
  if (!inv) throw fail("invite_not_found", coManagerRefusalMessage.invite_not_found);
  const league = await leagueById(db, inv.leagueId);
  if (!league) throw fail("invite_not_found", coManagerRefusalMessage.invite_not_found);
  const franchises = await teamRowsOf(db, league.id);
  await attachCoManagers(db, franchises, [league.id]);
  const team = franchises.find((f) => f.id === inv.franchiseId);
  if (!team) throw fail("invite_not_found", coManagerRefusalMessage.invite_not_found);
  if (inv.revokedAt && !(reader && coManagersOf(team).includes(reader))) throw fail("invite_not_found", coManagerRefusalMessage.invite_not_found);
  return { league, franchises, team, code: String(inv.code) };
}

/** Turns off the team's live link. */
async function revokeLiveInvite(db: HostedDb, franchiseId: string): Promise<void> {
  await db.update(hostedTeamManagerInvites).set({ revokedAt: new Date(clockNow()) })
    .where(and(eq(hostedTeamManagerInvites.franchiseId, franchiseId), sql`${hostedTeamManagerInvites.revokedAt} is null`));
}

function refusalFor(t: Awaited<ReturnType<typeof inviteTarget>>, userId: string): CoManagerRefusal | null {
  if (isSample(t.league)) return { code: "sample_league", message: coManagerRefusalMessage.sample_league };
  return coManagerJoinRefusal({ team: t.team, franchises: t.franchises, userId, multiTeam: multiTeamOn(t.league.settings) });
}

/** What the link's page shows before the signed-in person accepts. */
export async function coManagerInvitePreview(db: HostedDb, code: string, userId: string): Promise<CoManagerInvitePreview> {
  const t = await inviteTarget(db, code, userId);
  const names = t.team.userId ? await namesOf(db, [t.team.userId]) : new Map<string, string>();
  return {
    leagueId: t.league.id, leagueNumber: leagueNumberOf(t.league), leagueName: t.league.name,
    franchiseId: t.team.id, teamName: t.team.name, ownerName: t.team.userId ? names.get(t.team.userId) ?? null : null,
    already: coManagersOf(t.team).includes(userId),
    refusal: refusalFor(t, userId),
  };
}

export interface CoManagerAccepted { leagueId: string; leagueNumber: number | null; franchiseId: string; teamName: string; already: boolean }

/**
 * The signed-in person joins the link's team as a co-manager. Safe to repeat: someone already on the team gets
 * `already: true`. The count and the owner are read again under a lock on the team's row, so two people racing for the
 * last place never both get it.
 */
export async function acceptCoManagerInvite(db: HostedDb, code: string, userId: string): Promise<CoManagerAccepted> {
  const t = await inviteTarget(db, code, userId);
  const answer = (already: boolean): CoManagerAccepted => ({ leagueId: t.league.id, leagueNumber: leagueNumberOf(t.league), franchiseId: t.team.id, teamName: t.team.name, already });
  if (coManagersOf(t.team).includes(userId)) return answer(true);
  const refusal = refusalFor(t, userId);
  if (refusal) throw fail(refusal.code, refusal.message);
  const added: boolean = await db.transaction(async (tx) => {
    // One team per person, read again under the person's seat lock: a join and an accept at once, or two
    // links, never leave them running two teams where the league allows one. The lock comes before the team's row.
    if (!multiTeamOn(t.league.settings) && (await runsAnotherTeam(tx, t.league.id, userId, t.team.id))) throw fail("has_team", coManagerRefusalMessage.has_team);
    await tx.execute(sql`select id from hosted_franchises where id = ${t.team.id} for update`);
    const [owner] = await tx.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, t.team.id));
    if (!owner?.userId || owner.userId !== t.team.userId) throw fail("team_open", coManagerRefusalMessage.team_open);
    const now = await tx.select({ userId: hostedTeamManagers.userId }).from(hostedTeamManagers).where(eq(hostedTeamManagers.franchiseId, t.team.id));
    if (now.some((r) => r.userId === userId)) return false;
    if (now.length >= MAX_CO_MANAGERS) throw fail("team_full", coManagerRefusalMessage.team_full);
    // A link works once: it turns off as it seats someone, so a removed co-manager, or anyone it was
    // forwarded to, can't use it again. Someone who used it a moment earlier holds it now.
    const used = await tx.update(hostedTeamManagerInvites).set({ revokedAt: new Date(clockNow()) })
      .where(and(eq(hostedTeamManagerInvites.code, t.code), sql`${hostedTeamManagerInvites.revokedAt} is null`)).returning({ code: hostedTeamManagerInvites.code });
    if (!used.length) throw fail("invite_not_found", coManagerRefusalMessage.invite_not_found);
    await tx.insert(hostedTeamManagers).values({ leagueId: t.league.id, franchiseId: t.team.id, userId, role: "co_manager", addedBy: userId, addedAt: new Date(clockNow()) });
    return true;
  });
  if (!added) return answer(true);
  bumpLeague(t.league.id);
  const name = (await namesOf(db, [userId])).get(userId) ?? "A new manager";
  await audit(db, t.league.id, userId, "co_manager_added", { franchiseId: t.team.id, franchiseName: t.team.name, userId, managerName: name });
  await postSystemMessage(db, t.league.id, `${name} now co-manages ${t.team.name}.`).catch(() => {});
  return answer(false);
}

/**
 * Take `targetUserId` off the team's co-managers: the owner or the commissioner removes anyone; a co-manager removes
 * themselves (leaves). The owner is never removed here: they hand the team over or leave the league. `left` says
 * which it was.
 */
export async function removeTeamManager(db: HostedDb, m: ManagersMembership, franchiseId: string, targetUserId: string, actorUserId: string): Promise<{ left: boolean }> {
  refuseWrites(m);
  await requireReady(db);
  const team = await teamNow(db, m.league.id, franchiseId);
  if (isTeamOwner(team, targetUserId)) throw fail("bad_request", "The owner cannot be removed. Hand the team over first.");
  if (!coManagersOf(team).includes(targetUserId)) throw fail("not_found", "That person does not co-manage this team");
  const leaving = targetUserId === actorUserId;
  if (!leaving) requireEditor(m, team, actorUserId);
  await db.delete(hostedTeamManagers).where(and(eq(hostedTeamManagers.franchiseId, franchiseId), eq(hostedTeamManagers.userId, targetUserId)));
  await revokeLiveInvite(db, franchiseId);
  bumpLeague(m.league.id);
  const name = (await namesOf(db, [targetUserId])).get(targetUserId) ?? null;
  await audit(db, m.league.id, actorUserId, leaving ? "co_manager_left" : "co_manager_removed", { franchiseId, franchiseName: team.name, userId: targetUserId, managerName: name });
  return { left: leaving };
}

/**
 * A co-manager's Leave League (the website's and the app's leave, server/hosted/leaveLeague.ts): they stop managing the
 * team; the team and its owner stay. Null when `userId` is not a co-manager of it, so the caller's own leave runs.
 */
export async function leaveCoManagedTeam(db: HostedDb, league: { id: string }, team: { id: string; name: string; userId?: string | null; coManagerUserIds?: readonly string[] | null }, userId: string): Promise<{ left: true } | null> {
  if (!isCoManager(team, userId) || !(await coManagersReady(db))) return null;
  await db.delete(hostedTeamManagers).where(and(eq(hostedTeamManagers.franchiseId, team.id), eq(hostedTeamManagers.userId, userId)));
  await revokeLiveInvite(db, team.id);
  bumpLeague(league.id);
  const name = (await namesOf(db, [userId])).get(userId) ?? null;
  await audit(db, league.id, userId, "co_manager_left", { franchiseId: team.id, franchiseName: team.name, userId, managerName: name });
  return { left: true };
}

/**
 * The owner hands the team to one of its co-managers: they become the owner and the old owner stays on as a
 * co-manager (who can then leave). Only the owner; the commissioner opens or reassigns a seat from Members instead.
 */
export async function handOverTeam(db: HostedDb, m: ManagersMembership, franchiseId: string, toUserId: string, actorUserId: string): Promise<{ ok: true }> {
  refuseWrites(m);
  await requireReady(db);
  const team = await teamNow(db, m.league.id, franchiseId);
  if (!isTeamOwner(team, actorUserId)) throw fail("not_allowed", "Only the team's owner can hand it over");
  if (!coManagersOf(team).includes(toUserId)) throw fail("not_found", "That person does not co-manage this team");
  await db.transaction(async (tx) => {
    if (!(await handOverSeat(tx, franchiseId, actorUserId, toUserId))) throw fail("conflict", "The team changed hands. Try again.");
    await tx.delete(hostedTeamManagers).where(and(eq(hostedTeamManagers.franchiseId, franchiseId), eq(hostedTeamManagers.userId, toUserId)));
    await tx.insert(hostedTeamManagers).values({ leagueId: m.league.id, franchiseId, userId: actorUserId, role: "co_manager", addedBy: toUserId, addedAt: new Date(clockNow()) });
  });
  bumpLeague(m.league.id);
  const name = (await namesOf(db, [toUserId])).get(toUserId) ?? null;
  await audit(db, m.league.id, actorUserId, "team_handed_over", { franchiseId, franchiseName: team.name, userId: toUserId, managerName: name });
  await postSystemMessage(db, m.league.id, `${name ?? "A co-manager"} now owns ${team.name}.`).catch(() => {});
  return { ok: true };
}

/** Each team's co-managers by name, for the league page, the Members table and the team page; empty map when none. */
export async function coManagerNames(db: HostedDb, franchises: readonly { id: string; userId: string | null; coManagerUserIds?: readonly string[] | null }[]): Promise<Map<string, string[]>> {
  const ids = Array.from(new Set(franchises.flatMap((f) => (f.userId ? coManagersOf(f) : []))));
  if (!ids.length) return new Map();
  const names = await namesOf(db, ids);
  return new Map(franchises.filter((f) => f.userId && coManagersOf(f).length).map((f) => [f.id, coManagersOf(f).map((u) => names.get(u) ?? "Member")]));
}

/**
 * Who acted, for ledger rows a co-manager made (Activity names who acted, Nov 16 2026): row id to the co-manager's
 * name. A move the owner (or the commissioner, or a job) made is left out, so a team with no co-managers reads as before.
 */
export async function coManagerActors(db: HostedDb, franchises: readonly { id: string; userId: string | null; coManagerUserIds?: readonly string[] | null }[], rows: readonly { id: string; franchiseId?: string | null; actorUserId?: string | null }[]): Promise<Map<string, string>> {
  const byId = new Map(franchises.map((f) => [f.id, f]));
  const hits = rows.filter((r) => r.franchiseId && r.actorUserId && isCoManager(byId.get(r.franchiseId), r.actorUserId));
  if (!hits.length) return new Map();
  const names = await namesOf(db, Array.from(new Set(hits.map((r) => String(r.actorUserId)))));
  return new Map(hits.map((r) => [r.id, names.get(String(r.actorUserId)) ?? "Member"]));
}
