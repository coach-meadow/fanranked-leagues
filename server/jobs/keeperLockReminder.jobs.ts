/**
 * Keeper-lock reminder (shared league access Phase 2, item 5): once a day,
 * emails the owner and every active member of a keeper league whose lock
 * deadline is 1-3 calendar days out (America/Los_Angeles) and not already
 * manually locked, "Keeper lock in N days for <League>".
 *
 * Dedupe rides on league_cap_audit (migration 0055): before sending for a
 * league+deadline pair, this reserves an action "keeper_reminder_sent" row
 * with recordCapAudit (best-effort, never throws). If that reservation
 * fails — either because an identical row already exists (dedupe: skip,
 * already sent) or because the table itself is missing (recordCapAudit
 * returns false with an empty listCapAudit read) — the reminder for that
 * league does NOT go out. The missing-table case logs once per run: without
 * this check the job would resend every single day forever, since a
 * guarded-empty read looks identical to "never sent" (server/storage/
 * capAudit.storage.ts docs this: writes log once and skip, reads degrade to
 * empty).
 */
import { eq } from "drizzle-orm";
import { db as realDb } from "../db";
import { leagueCapSettings, leagueConnections, users } from "@shared/schema";
import { env } from "../config";
import { registerJob } from "./registry";
import { listMembers } from "../storage/leagueMembers.storage";
import { listCapAudit, recordCapAudit, type CapAuditListRow } from "../storage/capAudit.storage";
import { sendKeeperLockReminderEmail } from "../email/leagueKeeperLock";

export const KEEPER_LOCK_REMINDER_JOB = "keeper-lock-reminder";
export const KEEPER_LOCK_REMINDER_CRON = "0 16 * * *";

// America/Los_Angeles as a FIXED -07:00 (PDT) offset. This is deliberately
// simple: the reminder window is 1-3 calendar days wide and the job runs
// once a day, so the ~1 hour drift during PST (Nov-Mar, UTC-8) cannot move a
// league in or out of the window — it can only shift which UTC instant the
// LA day boundary falls on, within the day the job already runs on.
const LA_FIXED_OFFSET_MS = -7 * 3600_000;

/** LA calendar date (yyyy-mm-dd) for a UTC instant, per the fixed offset above. */
export function laDateString(utcNow: Date): string {
  return new Date(utcNow.getTime() + LA_FIXED_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole days between two yyyy-mm-dd date strings (deadline - today). Negative = past. */
export function daysBetween(deadline: string, today: string): number {
  const d = Date.parse(`${deadline}T00:00:00Z`);
  const t = Date.parse(`${today}T00:00:00Z`);
  return Math.round((d - t) / 86_400_000);
}

/** True when `deadline` (yyyy-mm-dd) is 1, 2, or 3 LA-calendar-days from `now`. */
export function inReminderWindow(deadline: string, now: Date): boolean {
  const n = daysBetween(deadline, laDateString(now));
  return n >= 1 && n <= 3;
}

export interface ReminderCandidate {
  connectionId: string;
  leagueName: string;
  ownerUserId: string;
  /** ISO yyyy-mm-dd. */
  deadline: string;
  daysUntil: number;
}

export interface KeeperLockReminderResult {
  visited: number;
  sent: number;
  skippedDedupe: number;
  skippedNoRecipients: number;
  auditUnavailable: boolean;
}

export interface KeeperLockReminderDeps {
  now?: () => Date;
  findCandidates?: (now: Date) => Promise<ReminderCandidate[]>;
  listCapAudit?: (connectionId: string) => Promise<Pick<CapAuditListRow, "action" | "payload">[]>;
  recordCapAudit?: (entry: { connectionId: string; action: "keeper_reminder_sent"; payload: Record<string, unknown> }) => Promise<boolean>;
  buildRecipients?: (candidate: ReminderCandidate) => Promise<string[]>;
  sendReminder?: (input: { to: string; leagueName: string; leagueId: string; deadline: string; daysUntil: number; siteUrl: string }) => Promise<unknown>;
  siteUrl?: string;
  log?: (msg: string) => void;
}

async function findCandidatesDb(now: Date): Promise<ReminderCandidate[]> {
  const rows = await realDb
    .select({ connectionId: leagueCapSettings.leagueConnectionId, config: leagueCapSettings.config, leagueName: leagueConnections.leagueName, ownerUserId: leagueConnections.userId })
    .from(leagueCapSettings)
    .innerJoin(leagueConnections, eq(leagueConnections.id, leagueCapSettings.leagueConnectionId))
    .where(eq(leagueConnections.isActive, true));

  const today = laDateString(now);
  const out: ReminderCandidate[] = [];
  for (const row of rows) {
    // `locked` is item 2's field (shared/salaryCap/types.ts CapConfig.keepers);
    // read it off the raw jsonb rather than through normalizeCapConfig so this
    // file does not need to import or edit that type while the other agent's
    // PR is still in flight.
    const keepers = (row.config as unknown as { keepers?: { enabled?: boolean; deadline?: string | null; locked?: boolean | null } })?.keepers;
    if (!keepers?.enabled) continue;
    const deadline = keepers.deadline;
    if (typeof deadline !== "string" || !deadline) continue;
    if (keepers.locked === true) continue;
    if (!inReminderWindow(deadline, now)) continue;
    out.push({ connectionId: row.connectionId, leagueName: row.leagueName, ownerUserId: row.ownerUserId, deadline, daysUntil: daysBetween(deadline, today) });
  }
  return out;
}

async function buildRecipientsDb(candidate: ReminderCandidate): Promise<string[]> {
  const emails = new Set<string>();
  const [ownerRow] = await realDb.select({ email: users.email }).from(users).where(eq(users.id, candidate.ownerUserId)).limit(1);
  if (ownerRow?.email) emails.add(ownerRow.email.toLowerCase());
  const members = await listMembers(candidate.connectionId);
  for (const m of members) if (m.email) emails.add(m.email.toLowerCase());
  return Array.from(emails);
}

/** One reminder pass. Injectable so the test drives it without a database. */
export async function runKeeperLockReminder(deps: KeeperLockReminderDeps = {}): Promise<KeeperLockReminderResult> {
  const now = deps.now?.() ?? new Date();
  const findCandidates = deps.findCandidates ?? findCandidatesDb;
  const listAudit = deps.listCapAudit ?? ((connectionId: string) => listCapAudit(connectionId, 500));
  const record = deps.recordCapAudit ?? ((entry) => recordCapAudit(entry));
  const buildRecipients = deps.buildRecipients ?? buildRecipientsDb;
  const sendReminder = deps.sendReminder ?? sendKeeperLockReminderEmail;
  const log = deps.log ?? ((msg: string) => console.log(msg));
  const siteUrl = deps.siteUrl ?? env.PUBLIC_SITE_URL;

  const result: KeeperLockReminderResult = { visited: 0, sent: 0, skippedDedupe: 0, skippedNoRecipients: 0, auditUnavailable: false };

  const candidates = await findCandidates(now);
  let auditUnavailableLogged = false;

  for (const c of candidates) {
    result.visited++;

    const auditRows = await listAudit(c.connectionId);
    const already = auditRows.some((r) => r.action === "keeper_reminder_sent" && (r.payload as Record<string, unknown> | null)?.deadline === c.deadline);
    if (already) {
      result.skippedDedupe++;
      continue;
    }

    const recipients = await buildRecipients(c);
    if (recipients.length === 0) {
      result.skippedNoRecipients++;
      continue;
    }

    // Reserve the dedupe marker BEFORE sending. recordCapAudit is best-effort
    // and never throws, so a `false` here means either the table is missing
    // (matches the empty read above) or the write itself failed — either
    // way we cannot remember having sent this today, so we do not send it.
    const reserved = await record({ connectionId: c.connectionId, action: "keeper_reminder_sent", payload: { deadline: c.deadline, sent: recipients.length } });
    if (!reserved) {
      result.auditUnavailable = true;
      if (!auditUnavailableLogged) {
        auditUnavailableLogged = true;
        log(`[keeper-lock-reminder] league_cap_audit unavailable (migration 0055 not applied or write failed); skipping reminders this run to avoid duplicate sends`);
      }
      continue;
    }

    for (const to of recipients) {
      try {
        await sendReminder({ to, leagueName: c.leagueName, leagueId: c.connectionId, deadline: c.deadline, daysUntil: c.daysUntil, siteUrl });
        result.sent++;
      } catch (err) {
        log(`[keeper-lock-reminder] reminder to ${to} failed for ${c.connectionId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  log(`[keeper-lock-reminder] pass: visited=${result.visited} sent=${result.sent} skippedDedupe=${result.skippedDedupe} skippedNoRecipients=${result.skippedNoRecipients} auditUnavailable=${result.auditUnavailable}`);
  return result;
}

export function registerKeeperLockReminderJobs(): void {
  registerJob({
    name: KEEPER_LOCK_REMINDER_JOB,
    cron: KEEPER_LOCK_REMINDER_CRON,
    run: () => runKeeperLockReminder(),
    timeoutMs: 10 * 60 * 1000,
  });
  console.log(`[keeper-lock-reminder] registered (${KEEPER_LOCK_REMINDER_CRON} UTC)`);
}
