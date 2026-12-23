/**
 * Who manages a team, read from the database (co-managers, Nov 16 2026). The rule is shared/hosted/coManagers.ts
 * isTeamManager; this module is its one I/O side, kept small and free of the league engines so the membership loader,
 * the acting-team middleware, the seat writes and the notice sender can all import it without a cycle. The feature's
 * own writes (invite, accept, remove, hand over) are server/hosted/coManagers.ts.
 *
 * Every read here answers as today while migration 0133 is not applied: no co-managers anywhere, and the franchise rows
 * pass through untouched (tableExists, cached per process; a miss re-probes every minute).
 */
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { coManagersOf, noticeReachesCoManagers } from "../../shared/hosted/coManagers";
import { hostedTeamManagerInvites, hostedTeamManagers } from "../../shared/models/hostedTeamManagers";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";

/** Whether the co-manager tables are there (migration 0133). */
export async function coManagersReady(db: HostedDb): Promise<boolean> {
  return (await tableExists(db, "hosted_team_managers")) && (await tableExists(db, "hosted_team_manager_invites"));
}

export interface CoManagerRow { leagueId: string; franchiseId: string; userId: string; addedAt: Date | string; addedBy: string | null }

/** Every co-manager row in these leagues, oldest first; [] before the migration. */
export async function coManagerRows(db: HostedDb, leagueIds: readonly string[]): Promise<CoManagerRow[]> {
  if (!leagueIds.length || !(await coManagersReady(db))) return [];
  return (db as any).select({
    leagueId: hostedTeamManagers.leagueId, franchiseId: hostedTeamManagers.franchiseId, userId: hostedTeamManagers.userId,
    addedAt: hostedTeamManagers.addedAt, addedBy: hostedTeamManagers.addedBy,
  }).from(hostedTeamManagers).where(inArray(hostedTeamManagers.leagueId, [...new Set(leagueIds)])).orderBy(hostedTeamManagers.addedAt);
}

/**
 * Puts each team's co-managers on its row as `coManagerUserIds` (in the order they were added), in place, and returns
 * the rows. A team with none, or any team before the migration, is left exactly as it was: no field added.
 */
export async function attachCoManagers<T extends { id: string; leagueId?: string | null; coManagerUserIds?: readonly string[] | null }>(db: HostedDb, franchises: T[], leagueIds?: readonly string[]): Promise<T[]> {
  if (!franchises.length) return franchises;
  const ids = leagueIds ?? [...new Set(franchises.map((f) => f.leagueId).filter((x): x is string => !!x))];
  const rows = await coManagerRows(db, ids);
  if (!rows.length) return franchises;
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.franchiseId, [...(by.get(r.franchiseId) ?? []), String(r.userId)]);
  for (const f of franchises) {
    const list = by.get(f.id);
    if (list?.length) (f as any).coManagerUserIds = list;
  }
  return franchises;
}

/** The teams `userId` co-manages anywhere (not the ones they own), with their leagues; [] before the migration. */
export async function coManagedTeams(db: HostedDb, userId: string): Promise<{ franchiseId: string; leagueId: string }[]> {
  if (!userId || !(await coManagersReady(db))) return [];
  const rows = await (db as any).select({ franchiseId: hostedTeamManagers.franchiseId, leagueId: hostedTeamManagers.leagueId })
    .from(hostedTeamManagers).where(eq(hostedTeamManagers.userId, userId));
  return rows.map((r: any) => ({ franchiseId: String(r.franchiseId), leagueId: String(r.leagueId) }));
}

/**
 * The where clause for "the teams this person manages" on hosted_franchises: owned, or co-managed. Before the migration
 * (or with no co-managed team) it is the plain owner match every list used.
 */
export async function managedTeamsWhere(db: HostedDb, userId: string): Promise<SQL> {
  const co = await coManagedTeams(db, userId);
  const owned = eq(hostedFranchises.userId, userId);
  return co.length ? (or(owned, inArray(hostedFranchises.id, co.map((c) => c.franchiseId))) as SQL) : owned;
}

/** Whether `userId` manages the team `franchiseId` in `leagueId` (owner or co-manager), read now. */
export async function managesTeam(db: HostedDb, leagueId: string, franchiseId: string, userId: string): Promise<boolean> {
  const [own] = await (db as any).select({ id: hostedFranchises.id }).from(hostedFranchises)
    .where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, leagueId), eq(hostedFranchises.userId, userId)));
  if (own) return true;
  if (!(await coManagersReady(db))) return false;
  const [co] = await (db as any).select({ id: hostedTeamManagers.id }).from(hostedTeamManagers).innerJoin(hostedFranchises, eq(hostedFranchises.id, hostedTeamManagers.franchiseId))
    .where(and(eq(hostedTeamManagers.franchiseId, franchiseId), eq(hostedFranchises.leagueId, leagueId), eq(hostedTeamManagers.userId, userId), sql`${hostedFranchises.userId} is not null`));
  return !!co;
}

/**
 * A team's seat changed hands or opened (server/hosted/openSeats.ts vacateSeat): its co-managers and its live link go
 * with the old owner, so a new manager starts with the team to themselves. Runs in the caller's transaction when given one.
 */
export async function clearTeamManagers(db: HostedDb, franchiseId: string): Promise<void> {
  if (!(await coManagersReady(db))) return;
  await (db as any).delete(hostedTeamManagers).where(eq(hostedTeamManagers.franchiseId, franchiseId));
  await (db as any).update(hostedTeamManagerInvites).set({ revokedAt: new Date() })
    .where(and(eq(hostedTeamManagerInvites.franchiseId, franchiseId), sql`${hostedTeamManagerInvites.revokedAt} is null`));
}

// ── Alerts reach every manager ──────────────────────────────────────────────────────────────────────────────────────

/** One drain's memo of each league's teams and co-managers, so a batch reads each league once. */
export type CoManagerNoticeCache = Map<string, Promise<{ id: string; userId: string | null; coManagerUserIds?: string[] }[]>>;

/**
 * Copies an outbox row for the team's co-managers (co-managers, Nov 16 2026: alerts for the team go to every manager).
 * The notice sender calls it once per row it delivers; a row about the team (shared/hosted/coManagers.ts
 * noticeReachesCoManagers) addressed to its owner gets one pending copy per co-manager, marked `coManagerCopyOf` so a
 * copy is never copied again. The team is the row's `forFranchiseId`, else every team the addressee owns in the
 * league. Each copy then goes through the sender like any row, under its own reader's alert settings. Returns how many.
 */
export async function copyNoticeForCoManagers(db: HostedDb, n: { id: string; userId: string; leagueId?: string | null; draftId?: string | null; type: string; channel?: string | null; payload?: any }, nowMs: number, cache: CoManagerNoticeCache = new Map()): Promise<number> {
  if (!n.leagueId || !noticeReachesCoManagers(n.type, n.payload)) return 0;
  if (!(await coManagersReady(db))) return 0;
  let teams = cache.get(n.leagueId);
  if (!teams) {
    const leagueId = n.leagueId;
    teams = (async () => attachCoManagers(db, await (db as any).select({ id: hostedFranchises.id, userId: hostedFranchises.userId, leagueId: hostedFranchises.leagueId })
      .from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)), [leagueId]))();
    cache.set(n.leagueId, teams);
  }
  const all = await teams;
  const tagged = typeof n.payload?.forFranchiseId === "string" ? String(n.payload.forFranchiseId) : null;
  const targets = all.filter((f) => f.userId === n.userId && (!tagged || f.id === tagged));
  const to = Array.from(new Set(targets.flatMap((f) => coManagersOf(f)))).filter((u) => u !== n.userId);
  if (!to.length) return 0;
  await (db as any).insert(hostedNotifications).values(to.map((userId) => ({
    userId, leagueId: n.leagueId, draftId: n.draftId ?? null, type: n.type, ...(n.channel ? { channel: n.channel } : {}),
    payload: { ...(n.payload ?? {}), coManagerCopyOf: n.id, retry: undefined }, scheduledAt: new Date(nowMs),
  })));
  return to.length;
}
