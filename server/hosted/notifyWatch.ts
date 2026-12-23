/**
 * The notice sender's watchdog. The outbox drain is one loop on a 20-second tick, and the only alarm for
 * a stale worker used to be the first step of that same tick: a drain that hung on one send, or a process that never
 * got the tick's lock, sent nothing and could not say so. On Dec 4 2026 three notices for one league went out together
 * up to an hour after they were written, and nobody was told.
 *
 * This runs on its own timer, outside every worker tick and its lock, once a minute:
 *
 *  - the stale-worker check again (workerStatus.ts), with a floor of WATCH_STALE_FLOOR_MS so a process that has just
 *    started, and waits for the one it replaces to let go of the workers, is not an incident;
 *  - late notices: when rows have waited in the outbox more than NOTICE_LATE_AFTER_MS past the time they were due, the
 *    ADMIN_EMAILS list hears once per incident (how many, since when). It reads the outbox itself, so it reports the
 *    outcome whatever the cause: a stuck send, a lock nobody released, a backoff, a backlog.
 *
 * The stamp lives in memory, like the worker statuses: a deploy resets it, and a still-late outbox mails again.
 */
import { and, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { env } from "../config";
import { sendEmail } from "../email/resend";
import { hostedNotifications } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";
import { checkStaleWorkers, errorMessage } from "./workerStatus";
import { notDemoLeague } from "./demoLeagues";

/** How often the watchdog looks. */
export const NOTICE_WATCH_EVERY_MS = 60_000;
/** A notice still waiting this long after it was due is late. The main drain runs every 20 seconds. */
export const NOTICE_LATE_AFTER_MS = 5 * 60_000;
/** The watchdog reports a stale worker only after this long with no OK tick (see the file comment). */
export const WATCH_STALE_FLOOR_MS = 5 * 60_000;

export interface LateNotices { count: number; oldestDueAt: string | null }

/**
 * The outbox rows still waiting (pending, or claimed by a drain that has not finished them) more than `lateAfterMs`
 * past their due time. A row waiting on an email retry is due at its next attempt, so it does not count before then.
 * A demo league's rows are left out: its build writes a played season's notices dated on its own 2026 clock, and they
 * are closed unsent when the build ends.
 */
export async function lateNotices(db: HostedDb, nowMs: number, lateAfterMs = NOTICE_LATE_AFTER_MS): Promise<LateNotices> {
  const [row] = await (db as any).select({ count: sql<string>`count(*)`, oldest: sql<Date | string | null>`min(${hostedNotifications.scheduledAt})` }).from(hostedNotifications)
    .where(and(
      inArray(hostedNotifications.status, ["pending", "sending"]), lte(hostedNotifications.scheduledAt, new Date(nowMs - lateAfterMs)),
      or(isNull(hostedNotifications.leagueId), notDemoLeague(hostedNotifications.leagueId)),
    ));
  const count = Number(row?.count ?? 0);
  return { count, oldestDueAt: count > 0 && row?.oldest ? new Date(row.oldest).toISOString() : null };
}

/** The alert's words for a late outbox. */
export function lateNoticesLine(late: LateNotices, nowMs: number): string {
  const minutes = late.oldestDueAt ? Math.floor((nowMs - Date.parse(late.oldestDueAt)) / 60_000) : 0;
  return `League notices are running late: ${late.count} waiting, the oldest due ${late.oldestDueAt ?? "earlier"} (${minutes} minutes ago)`;
}

export interface LateCheckDeps {
  adminEmails?: string[];
  send?: (input: { to: string[]; subject: string; text: string }) => Promise<unknown>;
}

let lateAlertedAt: number | null = null;
/** Tests only. */
export function resetLateNoticeAlert(): void { lateAlertedAt = null; }

/**
 * One email to the ADMIN_EMAILS list when notices are late, once per incident: the stamp is set before the send (a
 * send that throws does not retry every minute) and clears when nothing is late any more, so the next incident mails
 * again.
 */
export async function checkLateNotices(db: HostedDb, nowMs: number, deps: LateCheckDeps = {}): Promise<{ late: number; alerted: boolean }> {
  const late = await lateNotices(db, nowMs);
  if (late.count === 0) { lateAlertedAt = null; return { late: 0, alerted: false }; }
  if (lateAlertedAt != null) return { late: late.count, alerted: false };
  lateAlertedAt = nowMs;
  const line = lateNoticesLine(late, nowMs);
  console.warn(`[hosted-notify] ${line}`);
  const admins = deps.adminEmails ?? (env.ADMIN_EMAILS || "").split(",").map((e) => e.trim()).filter(Boolean);
  if (admins.length === 0) return { late: late.count, alerted: true };
  const send = deps.send ?? ((input) => sendEmail({
    to: input.to, subject: input.subject, text: input.text,
    html: `<pre style="white-space:pre-wrap;font-family:inherit">${input.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`,
    replyTo: null, tags: [{ name: "kind", value: "notices-late" }], category: "internal",
  }));
  try {
    await send({
      to: admins,
      subject: `League notices running late: ${late.count} waiting`,
      text: `${line}.\n\nThe sender drains the outbox every 20 seconds; a notice more than ${NOTICE_LATE_AFTER_MS / 60_000} minutes past due means it is stuck, locked out or far behind. The draft reminder, trade offers and keeper notices ride this lane. Workers: ${env.PUBLIC_SITE_URL}/admin/jobs (notifySender), then the server log for [hosted-notify].`,
    });
  } catch (e) {
    console.warn(`[hosted-notify] late notices alert email failed: ${errorMessage(e)}`);
  }
  return { late: late.count, alerted: true };
}

/** One look: the stale workers, then the late notices. A failure in one never stops the other, or the next look. */
export async function watchNotices(db: HostedDb, nowMs: number = Date.now()): Promise<void> {
  await checkStaleWorkers(nowMs, { minStaleMs: WATCH_STALE_FLOOR_MS }).catch((e) => console.warn("[hosted-notify] watchdog stale check failed:", errorMessage(e)));
  await checkLateNotices(db, nowMs).catch((e) => console.warn("[hosted-notify] watchdog late check failed:", errorMessage(e)));
}
