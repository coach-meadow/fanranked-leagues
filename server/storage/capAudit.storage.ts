/**
 * league_cap_audit reads/writes (shared league access Phase 2, migration 0055).
 *
 `recordCapAudit` is best-effort and never
 * throws — a missing table logs once and
 * skips, and any other insert failure logs and skips, so the cap write it
 * describes always succeeds or fails on its own merits. Reads degrade to
 * empty on a missing table so the Changes panel renders "no changes yet".
 */
import { desc, eq } from "drizzle-orm";
import { db as realDb } from "../db";
import { leagueCapAudit, users, type CapAuditAction, type DbLeagueCapAudit } from "@shared/schema";

export type CapAuditDb = typeof realDb;

export function isUndefinedCapAuditTable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42P01" || /relation "league_cap_audit" does not exist/i.test(String((err as Error)?.message ?? ""));
}

let warnedMissing = false;
/** Test hook: reset the log-once latch. */
export function resetCapAuditWarn(): void {
  warnedMissing = false;
}
function warnMissingOnce(where: string): void {
  if (warnedMissing) return;
  warnedMissing = true;
  console.warn(`[cap-audit] ${where}: league_cap_audit missing (migration 0055 not applied); change log is off until it exists`);
}

export interface CapAuditEntry {
  connectionId: string;
  actorUserId?: string | null;
  action: CapAuditAction;
  teamId?: string | null;
  payload?: Record<string, unknown> | null;
}

/** Best-effort insert; NEVER throws. Returns true when a row was written. */
export async function recordCapAudit(entry: CapAuditEntry, db: CapAuditDb = realDb): Promise<boolean> {
  try {
    await db.insert(leagueCapAudit).values({
      leagueConnectionId: entry.connectionId,
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      teamId: entry.teamId ?? null,
      payload: entry.payload ?? null,
    });
    return true;
  } catch (err) {
    if (isUndefinedCapAuditTable(err)) warnMissingOnce("recordCapAudit");
    else console.error("[cap-audit] recordCapAudit failed (change not logged):", err);
    return false;
  }
}

export interface CapAuditListRow extends DbLeagueCapAudit {
  actorEmail: string | null;
  actorDisplayName: string | null;
}

/** Newest first; missing table = empty; other errors throw (the read has no write to protect). */
export async function listCapAudit(connectionId: string, limit = 100, db: CapAuditDb = realDb): Promise<CapAuditListRow[]> {
  try {
    const rows = await db.select({
      row: leagueCapAudit,
      actorEmail: users.email,
      actorDisplayName: users.displayName,
    }).from(leagueCapAudit)
      .leftJoin(users, eq(users.id, leagueCapAudit.actorUserId))
      .where(eq(leagueCapAudit.leagueConnectionId, connectionId))
      .orderBy(desc(leagueCapAudit.createdAt))
      .limit(Math.min(Math.max(1, limit), 500));
    return rows.map((r) => ({ ...r.row, actorEmail: r.actorEmail ?? null, actorDisplayName: r.actorDisplayName ?? null }));
  } catch (err) {
    if (isUndefinedCapAuditTable(err)) {
      warnMissingOnce("listCapAudit");
      return [];
    }
    throw err;
  }
}
