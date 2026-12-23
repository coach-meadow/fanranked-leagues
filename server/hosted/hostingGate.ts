/**
 * Server side of the hosting rule (WP2, Oct 3 2026): the pure rule lives in
 * shared/hosted/hosting.ts; this wraps it with the admin check and the per-user
 * create cap, which needs the database. Routes call these and never re-derive
 * the rule.
 */
import { and, eq, gt, sql } from "drizzle-orm";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { getAdminEmails } from "../routes/middleware";
import type { HostedDb } from "./core/db";
import {
  FULL_SEASON_HOSTING_OPEN, HOSTING_CLOSED_MESSAGE, CREATE_CAP_PER_DAY, CREATE_CAP_WINDOW_MS, CREATE_CAP_MESSAGE,
  hostingOpenForKind, openHostedKinds,
} from "../../shared/hosted/hosting";
import { notDemo } from "./demoLeagues";

export { FULL_SEASON_HOSTING_OPEN, HOSTING_CLOSED_MESSAGE, CREATE_CAP_PER_DAY, CREATE_CAP_MESSAGE };

type UserLike = { id?: string; email?: string | null } | null | undefined;

/** A league site's own rule on who may start a league: why this person may not, or null. FanRanked has none. */
let siteRule: (userId: string | undefined) => string | null = () => null;
export const setHostingRule = (rule: typeof siteRule): void => { siteRule = rule; };

export const isAdminUser = (user: UserLike): boolean =>
  !!user?.email && getAdminEmails().includes(user.email.toLowerCase());

/** May this user create a league of this kind right now? */
export function hostingOpenFor(kind: string, user: UserLike): { open: boolean; reason?: string } {
  const admin = isAdminUser(user);
  const refused = admin ? null : siteRule(user?.id);
  return refused ? { open: false, reason: refused } : hostingOpenForKind(kind, admin);
}

/** What GET /api/hosted/hosting returns: the same rule, read by the client gate. */
export function hostingStatusFor(user: UserLike) {
  const admin = isAdminUser(user);
  return { openKinds: openHostedKinds(admin).filter((k) => hostingOpenFor(k, user).open), fullSeasonOpen: FULL_SEASON_HOSTING_OPEN, admin };
}

/** True when the user has already created CREATE_CAP_PER_DAY leagues in the last 24 hours. Admins are never capped. */
export async function createCapExceeded(db: HostedDb, userId: string, nowMs: number): Promise<boolean> {
  const since = new Date(nowMs - CREATE_CAP_WINDOW_MS);
  const [row] = await (db as any).select({ n: sql<number>`count(*)::int` }).from(hostedLeagues)
    .where(and(eq(hostedLeagues.commissionerUserId, userId), gt(hostedLeagues.createdAt, since), notDemo()));
  return Number(row?.n ?? 0) >= CREATE_CAP_PER_DAY;
}
