/**
 * league_members / league_invites reads and writes.
 *
 * The tables may not exist yet, so every
 * READ is guarded against 42P01 (undefined_table) and returns empty, which the
 * middleware reads as "no members" (the owner keeps working). WRITES surface
 * SharingNotEnabledError so routes can answer 503 "Sharing is not enabled
 * yet" instead of a 500. Nothing else in the app changes until 0054 lands.
 *
 * All functions take an optional db so tests can pass a fake; the default is
 * the Drizzle db.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db as realDb } from "../db";
import {
  leagueMembers,
  leagueInvites,
  leagueConnections,
  users,
  inviteAvailability,
  type DbLeagueMember,
  type DbLeagueInvite,
  type DbLeagueConnection,
  type InviteRole,
  type LeagueRole,
} from "@shared/schema";

export type MembersDb = typeof realDb;
/** The db or a transaction on it, for writes that are one step of a bigger move. */
export type MembersExecutor = MembersDb | Parameters<Parameters<MembersDb["transaction"]>[0]>[0];

export class SharingNotEnabledError extends Error {
  readonly code = "SHARING_NOT_ENABLED";
  constructor() {
    super("Sharing is not enabled yet (migration 0054 not applied)");
  }
}

export function isUndefinedMembersTable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42P01" || /relation "league_(members|invites)" does not exist/i.test(String((err as Error)?.message ?? ""));
}

let warnedMissing = false;
/** Test hook: reset the log-once latch. */
export function resetMembersWarn(): void {
  warnedMissing = false;
}
function warnMissingOnce(where: string): void {
  if (warnedMissing) return;
  warnedMissing = true;
  console.warn(`[league-members] ${where}: league_members/league_invites missing (migration 0054 not applied); sharing is off until it exists`);
}

/** Run a read; a missing table yields `fallback` instead of throwing. */
export async function guardedRead<T>(where: string, fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUndefinedMembersTable(err)) {
      warnMissingOnce(where);
      return fallback;
    }
    throw err;
  }
}

/** Run a write; a missing table becomes SharingNotEnabledError. */
async function guardedWrite<T>(where: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUndefinedMembersTable(err)) {
      warnMissingOnce(where);
      throw new SharingNotEnabledError();
    }
    throw err;
  }
}

// ─── Members ────────────────────────────────────────────────────────────────

/** The ACTIVE membership of one user in one league, or undefined. */
export async function getMembership(connectionId: string, userId: string, db: MembersDb = realDb): Promise<DbLeagueMember | undefined> {
  return guardedRead("getMembership", undefined, async () => {
    const [row] = await db.select().from(leagueMembers)
      .where(and(eq(leagueMembers.leagueConnectionId, connectionId), eq(leagueMembers.userId, userId), eq(leagueMembers.status, "active")))
      .limit(1);
    return row;
  });
}

/** The user's row in a league whatever its status (an active or a removed one), for the join's rejoin rule. */
export async function getMembershipRow(connectionId: string, userId: string, db: MembersDb = realDb): Promise<DbLeagueMember | undefined> {
  return guardedRead("getMembershipRow", undefined, async () => {
    const [row] = await db.select().from(leagueMembers)
      .where(and(eq(leagueMembers.leagueConnectionId, connectionId), eq(leagueMembers.userId, userId)))
      .limit(1);
    return row;
  });
}

/** The user's rows (any status) on these connections: a league group's seasons, for readableGroupSeasons. */
export async function membershipRowsIn(connectionIds: readonly string[], userId: string, db: MembersDb = realDb): Promise<DbLeagueMember[]> {
  if (!connectionIds.length) return [];
  return guardedRead("membershipRowsIn", [], async () =>
    db.select().from(leagueMembers).where(and(inArray(leagueMembers.leagueConnectionId, [...connectionIds]), eq(leagueMembers.userId, userId))),
  );
}

export interface LeagueMemberListRow extends DbLeagueMember {
  email: string | null;
  displayName: string | null;
}

/** Active members of a league with the user's email/name for the Members card. */
export async function listMembers(connectionId: string, db: MembersDb = realDb): Promise<LeagueMemberListRow[]> {
  return guardedRead("listMembers", [], async () => {
    const rows = await db.select({
      member: leagueMembers,
      email: users.email,
      displayName: users.displayName,
    }).from(leagueMembers)
      .leftJoin(users, eq(users.id, leagueMembers.userId))
      .where(and(eq(leagueMembers.leagueConnectionId, connectionId), eq(leagueMembers.status, "active")))
      .orderBy(desc(leagueMembers.role), leagueMembers.joinedAt);
    return rows.map((r) => ({ ...r.member, email: r.email ?? null, displayName: r.displayName ?? null }));
  });
}

/** Provider team ids already claimed by ACTIVE members (plus the owner's team). */
export async function claimedTeamIds(connection: Pick<DbLeagueConnection, "id" | "providerTeamId">, db: MembersDb = realDb): Promise<Set<string>> {
  const set = new Set<string>();
  if (connection.providerTeamId) set.add(connection.providerTeamId);
  const rows = await guardedRead("claimedTeamIds", [] as { teamId: string | null }[], () =>
    db.select({ teamId: leagueMembers.teamId }).from(leagueMembers)
      .where(and(eq(leagueMembers.leagueConnectionId, connection.id), eq(leagueMembers.status, "active"))),
  );
  for (const r of rows) if (r.teamId) set.add(r.teamId);
  return set;
}

export interface UpsertMemberInput {
  connectionId: string;
  userId: string;
  role: LeagueRole;
  teamId?: string | null;
  invitedBy?: string | null;
  inviteId?: string | null;
}

/**
 * Create or re-activate a membership. A removed row comes back active with the
 * new role/team (the unique (connection, user) index means there is at most
 * one row per user). Team claim conflicts surface as the unique-violation
 * error (23505) for the caller to turn into a 409.
 */
export async function upsertMember(input: UpsertMemberInput, db: MembersDb = realDb): Promise<DbLeagueMember> {
  return guardedWrite("upsertMember", async () => {
    const [row] = await db.insert(leagueMembers).values({
      leagueConnectionId: input.connectionId,
      userId: input.userId,
      role: input.role,
      teamId: input.teamId ?? null,
      status: "active",
      invitedBy: input.invitedBy ?? null,
      inviteId: input.inviteId ?? null,
    }).onConflictDoUpdate({
      target: [leagueMembers.leagueConnectionId, leagueMembers.userId],
      set: {
        role: input.role,
        teamId: input.teamId ?? null,
        status: "active",
        invitedBy: input.invitedBy ?? null,
        inviteId: input.inviteId ?? null,
        joinedAt: sql`now()`,
        updatedAt: sql`now()`,
      },
    }).returning();
    return row;
  });
}

/**
 * A league's members copied onto its next season's connection (server/sync/seasonRollover.ts), each claim carried by
 * `carry`. The rows on `fromId` stay, so leaguemates keep last season. A user already in `toId` keeps that seat, and a
 * carried claim someone there already holds is dropped (one active claim per team). Returns how many were copied.
 */
export async function copyMembersToConnection(
  fromId: string,
  toId: string,
  carry: (teamId: string | null) => string | null,
  db: MembersExecutor = realDb,
): Promise<number> {
  return guardedWrite("copyMembersToConnection", async () => {
    const there = await db.select({ userId: leagueMembers.userId, teamId: leagueMembers.teamId }).from(leagueMembers)
      .where(and(eq(leagueMembers.leagueConnectionId, toId), eq(leagueMembers.status, "active")));
    const seated = new Set(there.map((m) => m.userId));
    const claimed = new Set(there.map((m) => m.teamId).filter((t): t is string => !!t));
    const rows = await db.select().from(leagueMembers).where(and(eq(leagueMembers.leagueConnectionId, fromId), eq(leagueMembers.status, "active")));
    let copied = 0;
    for (const m of rows) {
      if (seated.has(m.userId)) continue;
      const carried = carry(m.teamId);
      const teamId = carried && !claimed.has(carried) ? carried : null;
      if (teamId) claimed.add(teamId);
      await db.insert(leagueMembers).values({
        leagueConnectionId: toId, userId: m.userId, role: m.role, teamId, status: "active", invitedBy: m.invitedBy, inviteId: m.inviteId,
      }).onConflictDoNothing();
      seated.add(m.userId);
      copied++;
    }
    return copied;
  });
}

/** A league's invites moved onto its next season's connection, pinned teams carried. Returns how many moved. */
export async function moveInvitesToConnection(
  fromId: string,
  toId: string,
  carry: (teamId: string | null) => string | null,
  db: MembersExecutor = realDb,
): Promise<number> {
  return guardedWrite("moveInvitesToConnection", async () => {
    const rows = await db.select({ id: leagueInvites.id, teamId: leagueInvites.teamId }).from(leagueInvites).where(eq(leagueInvites.leagueConnectionId, fromId));
    for (const i of rows) await db.update(leagueInvites).set({ leagueConnectionId: toId, teamId: carry(i.teamId) }).where(eq(leagueInvites.id, i.id));
    return rows.length;
  });
}

/** Members' claims on one league renamed from old team ids to new ones (a renewed league that renumbered teams). */
export async function remapMemberTeams(connectionId: string, mapping: ReadonlyMap<string, string>, db: MembersExecutor = realDb): Promise<void> {
  return guardedWrite("remapMemberTeams", async () => {
    for (const [was, now] of mapping) {
      await db.update(leagueMembers).set({ teamId: now, updatedAt: sql`now()` }).where(and(eq(leagueMembers.leagueConnectionId, connectionId), eq(leagueMembers.teamId, was)));
    }
  });
}

/** Change role and/or team of an active member. Returns the row or undefined when absent. */
export async function updateMember(
  connectionId: string,
  userId: string,
  patch: { role?: LeagueRole; teamId?: string | null },
  db: MembersDb = realDb,
): Promise<DbLeagueMember | undefined> {
  return guardedWrite("updateMember", async () => {
    const set: Partial<typeof leagueMembers.$inferInsert> = { updatedAt: sql`now()` as unknown as Date };
    if (patch.role !== undefined) set.role = patch.role;
    if (patch.teamId !== undefined) set.teamId = patch.teamId;
    const [row] = await db.update(leagueMembers).set(set)
      .where(and(eq(leagueMembers.leagueConnectionId, connectionId), eq(leagueMembers.userId, userId), eq(leagueMembers.status, "active")))
      .returning();
    return row;
  });
}

/** Soft-remove: keeps the row, frees the team claim. */
export async function removeMember(connectionId: string, userId: string, db: MembersDb = realDb): Promise<boolean> {
  return guardedWrite("removeMember", async () => {
    const rows = await db.update(leagueMembers)
      .set({ status: "removed", teamId: null, updatedAt: sql`now()` as unknown as Date })
      .where(and(eq(leagueMembers.leagueConnectionId, connectionId), eq(leagueMembers.userId, userId), eq(leagueMembers.status, "active")))
      .returning({ id: leagueMembers.id });
    return rows.length > 0;
  });
}

export interface MembershipWithLeague {
  membership: DbLeagueMember;
  connection: DbLeagueConnection;
}

/** Every league the user is an active member of (not the ones they own). */
export async function listMembershipsForUser(userId: string, db: MembersDb = realDb): Promise<MembershipWithLeague[]> {
  return guardedRead("listMembershipsForUser", [], async () => {
    const rows = await db.select({ membership: leagueMembers, connection: leagueConnections })
      .from(leagueMembers)
      .innerJoin(leagueConnections, eq(leagueConnections.id, leagueMembers.leagueConnectionId))
      .where(and(eq(leagueMembers.userId, userId), eq(leagueMembers.status, "active"), eq(leagueConnections.isActive, true)))
      .orderBy(desc(leagueMembers.joinedAt));
    return rows;
  });
}

// ─── Invites ────────────────────────────────────────────────────────────────

/** URL-safe token, 32 chars of base64url (24 random bytes). */
export function newInviteToken(): string {
  return randomBytes(24).toString("base64url");
}

export interface CreateInviteInput {
  connectionId: string;
  createdBy: string;
  defaultRole?: InviteRole;
  teamId?: string | null;
  email?: string | null;
  expiresAt?: Date | null;
  maxUses?: number | null;
}

export async function createInvite(input: CreateInviteInput, db: MembersDb = realDb): Promise<DbLeagueInvite> {
  return guardedWrite("createInvite", async () => {
    const [row] = await db.insert(leagueInvites).values({
      leagueConnectionId: input.connectionId,
      token: newInviteToken(),
      createdBy: input.createdBy,
      defaultRole: input.defaultRole ?? "member",
      teamId: input.teamId ?? null,
      email: input.email ?? null,
      expiresAt: input.expiresAt ?? null,
      maxUses: input.maxUses ?? null,
    }).returning();
    return row;
  });
}

export async function getInviteByToken(token: string, db: MembersDb = realDb): Promise<DbLeagueInvite | undefined> {
  if (!token || token.length < 16 || token.length > 64) return undefined;
  return guardedRead("getInviteByToken", undefined, async () => {
    const [row] = await db.select().from(leagueInvites).where(eq(leagueInvites.token, token)).limit(1);
    return row;
  });
}

export async function getInviteById(connectionId: string, inviteId: string, db: MembersDb = realDb): Promise<DbLeagueInvite | undefined> {
  return guardedRead("getInviteById", undefined, async () => {
    const [row] = await db.select().from(leagueInvites)
      .where(and(eq(leagueInvites.id, inviteId), eq(leagueInvites.leagueConnectionId, connectionId))).limit(1);
    return row;
  });
}

/** Live invites first (revoked/expired/used-up still listed, flagged by inviteAvailability). */
export async function listInvites(connectionId: string, db: MembersDb = realDb): Promise<DbLeagueInvite[]> {
  return guardedRead("listInvites", [], async () =>
    db.select().from(leagueInvites).where(eq(leagueInvites.leagueConnectionId, connectionId)).orderBy(desc(leagueInvites.createdAt)),
  );
}

export async function revokeInvite(connectionId: string, inviteId: string, db: MembersDb = realDb): Promise<boolean> {
  return guardedWrite("revokeInvite", async () => {
    const rows = await db.update(leagueInvites).set({ revokedAt: sql`now()` as unknown as Date })
      .where(and(eq(leagueInvites.id, inviteId), eq(leagueInvites.leagueConnectionId, connectionId), sql`${leagueInvites.revokedAt} is null`))
      .returning({ id: leagueInvites.id });
    return rows.length > 0;
  });
}

/**
 * Count one successful join against the invite. Re-checks availability in
 * the same UPDATE so two joiners racing on the last use cannot both win:
 * returns false when the invite was not usable at that instant.
 */
export async function consumeInvite(inviteId: string, db: MembersDb = realDb): Promise<boolean> {
  return guardedWrite("consumeInvite", async () => {
    const rows = await db.update(leagueInvites).set({ uses: sql`${leagueInvites.uses} + 1` })
      .where(and(
        eq(leagueInvites.id, inviteId),
        sql`${leagueInvites.revokedAt} is null`,
        sql`(${leagueInvites.expiresAt} is null or ${leagueInvites.expiresAt} > now())`,
        sql`(${leagueInvites.maxUses} is null or ${leagueInvites.uses} < ${leagueInvites.maxUses})`,
      ))
      .returning({ id: leagueInvites.id });
    return rows.length > 0;
  });
}

export { inviteAvailability };
