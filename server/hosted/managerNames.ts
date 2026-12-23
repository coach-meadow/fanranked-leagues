/**
 * The manager behind each franchise, by name. A claimed seat names its user (display name, first name, then
 * username); an unclaimed seat keeps the Yahoo nickname that came over with
 * the league in settings.importedFrom.teams. Null when there is neither.
 */
import { inArray } from "drizzle-orm";
import { users } from "../../shared/models/auth";
import { clampTeamName } from "../../shared/hosted/names";
import type { HostedDb } from "./core/db";

export async function managerNames(db: HostedDb, settings: any, franchises: { id: string; userId?: string | null }[]): Promise<Map<string, string | null>> {
  const userIds = franchises.map((f) => f.userId).filter((x): x is string => !!x);
  const rows: { id: string; displayName: string | null; firstName: string | null; username: string | null }[] = userIds.length
    ? await (db as any).select({ id: users.id, displayName: users.displayName, firstName: users.firstName, username: users.username }).from(users).where(inArray(users.id, userIds)).catch(() => [])
    : [];
  const byUser = new Map(rows.map((u) => [u.id, u.displayName || u.firstName || u.username || null]));
  const imported: Record<string, any> = settings?.importedFrom?.teams ?? {};
  const out = new Map<string, string | null>();
  for (const f of franchises) {
    const nick = typeof imported[f.id]?.manager === "string" ? String(imported[f.id].manager).trim() : "";
    out.set(f.id, (f.userId && byUser.get(f.userId)) || nick || null);
  }
  return out;
}

/**
 * Pool identity: in the site pool a member plays under the
 * FanRanked username and profile picture, not a typed entry name. The handle
 * falls back through display name, first name and the email's local part.
 */
export interface PoolIdentity { name: string; logoUrl: string | null; /** The manager's own name (display name, username, first + last), or null when the account carries none. Never the email. */ manager: string | null }
type NameFields = { username?: string | null; displayName?: string | null; firstName?: string | null; lastName?: string | null; /** Accepted and never read: a manager name is never derived from the email. */ email?: string | null };
/** The manager's own name, same order as a league's host name: display name, then username, then first + last. Null when none; never the email. */
export function managerPick(u: NameFields | null | undefined): string | null {
  const full = [u?.firstName, u?.lastName].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  return [u?.displayName, u?.username, full].map((x) => String(x ?? "").trim()).find((x) => x.length >= 2) ?? null;
}
/** A manager's name for the League tab members table: their own name, else the team name, else "Member". Never derived from the email. */
export function managerName(u: NameFields | null | undefined, teamName?: string | null): string {
  return managerPick(u) ?? (String(teamName ?? "").trim() || "Member");
}
/**
 * The manager a league page names for a team: the
 * account's own name, else the team's name. Null for an open seat, and in a sample league for every real account but
 * the reader's own. `identity` is poolIdentities for the seats.
 */
export function teamManagerName(f: { userId: string | null; name: string }, identity: ReadonlyMap<string, PoolIdentity>, o: { sample: boolean; readerId: string | null }): string | null {
  return f.userId && !(o.sample && f.userId !== o.readerId) ? (identity.get(f.userId)?.manager ?? managerName(null, f.name)) : null;
}
export function poolHandle(u: { username?: string | null; displayName?: string | null; firstName?: string | null; email?: string | null } | null | undefined): string {
  const pick = [u?.username, u?.displayName, u?.firstName, u?.email?.split("@")[0]].map((x) => String(x ?? "").trim()).find((x) => x.length >= 2);
  return clampTeamName(pick ?? "") || "Member";
}
export async function poolIdentities(db: HostedDb, userIds: (string | null | undefined)[]): Promise<Map<string, PoolIdentity>> {
  const ids = Array.from(new Set(userIds.filter(Boolean))) as string[];
  const out = new Map<string, PoolIdentity>();
  if (!ids.length) return out;
  try {
    const rows = await db.select({ id: users.id, username: users.username, displayName: users.displayName, firstName: users.firstName, lastName: users.lastName, email: users.email, profileImageUrl: users.profileImageUrl })
      .from(users).where(inArray(users.id, ids));
    for (const u of rows) out.set(u.id, { name: poolHandle(u), logoUrl: u.profileImageUrl ?? null, manager: managerPick(u) });
  } catch {
    // A database without the users table (tests) keeps the stored entry names.
  }
  return out;
}
