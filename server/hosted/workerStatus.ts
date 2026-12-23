/**
 * Worker health. The hosted workers (draft clock, notify
 * sender, lineup reminders, day snapshots, stat sync, Statcast sync, fun
 * worker) self-schedule on setInterval, so until now nothing recorded whether
 * a tick ran, failed or stopped. This module is the one in-memory record of
 * each worker: its last tick, last OK, last error, error streak and backoff.
 * server/hosted/tick.ts (workerTick) writes it; the admin Jobs route reads it.
 *
 * In memory on purpose: no table, no migration. A deploy resets it, which is
 * fine because the workers restart with the process.
 *
 * Stale: no OK tick for STALE_INTERVALS times the worker's interval (from its
 * last OK, or from registration when it never ticked). checkStaleWorkers emails
 * the operator (OPS_ALERT_EMAIL, else the ADMIN_EMAILS list) once per incident and stamps the status; the stamp
 * clears when the worker records an OK tick again, so the next incident mails
 * again.
 *
 * Backoff: a tick that fails because a table is missing used to switch the worker off for the life of the process.
 * Now the worker backs off MISSING_TABLE_BACKOFF_MS and tries again, for as
 * long as it keeps failing; a tick inside the window is skipped and records
 * nothing.
 */
import { env } from "../config";
import { sendEmail } from "../email/resend";
import { opsEmailRecipients } from "../lib/opsAlert";

export interface WorkerStatus {
  name: string;
  intervalMs: number;
  /** Registration time in this process; the stale baseline until the first OK tick. */
  startedAt: number;
  lastTickAt: number | null;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  consecutiveErrors: number;
  /** Ticks are skipped until this time (a missing table backs off 15 minutes). */
  backoffUntil: number | null;
  /** When the stale alert for the current incident went out; null once the worker recovers. */
  staleAlertedAt: number | null;
}

export type WorkerStatusView = WorkerStatus & { stale: boolean };

/** Missed intervals before a worker counts as stale. */
export const STALE_INTERVALS = 3;
/** How long a worker waits after a "does not exist" failure before trying again. */
export const MISSING_TABLE_BACKOFF_MS = 15 * 60_000;

const statuses = new Map<string, WorkerStatus>();

/** Cross-instance lock key for a worker: by name only, so one process owns the worker while it runs. */
export const workerLockKey = (name: string) => `worker:${name}`;

/** Create (or re-create) the record for a worker. Called once per worker at registration. */
export function registerWorker(name: string, intervalMs: number, nowMs: number = Date.now()): WorkerStatus {
  const s: WorkerStatus = {
    name, intervalMs, startedAt: nowMs,
    lastTickAt: null, lastOkAt: null, lastError: null, lastErrorAt: null,
    consecutiveErrors: 0, backoffUntil: null, staleAlertedAt: null,
  };
  statuses.set(name, s);
  return s;
}

function ensure(name: string, nowMs: number): WorkerStatus {
  return statuses.get(name) ?? registerWorker(name, 0, nowMs);
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/** One finished tick. An OK tick clears the error streak and the backoff; a failed one extends the streak. */
export function recordTick(name: string, ok: boolean, error?: unknown, nowMs: number = Date.now()): WorkerStatus {
  const s = ensure(name, nowMs);
  s.lastTickAt = nowMs;
  if (ok) {
    s.lastOkAt = nowMs;
    s.consecutiveErrors = 0;
    s.backoffUntil = null;
  } else {
    s.consecutiveErrors++;
    s.lastError = error === undefined ? "unknown error" : errorMessage(error);
    s.lastErrorAt = nowMs;
  }
  return s;
}

/** Skip ticks until `untilMs`. */
export function setBackoff(name: string, untilMs: number, nowMs: number = Date.now()): WorkerStatus {
  const s = ensure(name, nowMs);
  s.backoffUntil = untilMs;
  return s;
}

export function inBackoff(name: string, nowMs: number = Date.now()): boolean {
  const until = statuses.get(name)?.backoffUntil;
  return until != null && nowMs < until;
}

/** Postgres "relation ... does not exist" (a migration not yet applied), including drizzle's wrapped form. */
export function isMissingTableError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { message?: unknown; cause?: unknown };
  if (String(typeof e.message === "string" ? e.message : err).includes("does not exist")) return true;
  return Boolean(e.cause && e.cause !== err && isMissingTableError(e.cause));
}

/** No OK tick in STALE_INTERVALS intervals. A worker with intervalMs 0 (unknown cadence) is never stale. */
export function isStale(s: WorkerStatus, nowMs: number = Date.now()): boolean {
  if (s.intervalMs <= 0) return false;
  return nowMs - (s.lastOkAt ?? s.startedAt) > STALE_INTERVALS * s.intervalMs;
}

export function workerStatus(name: string): WorkerStatus | null {
  return statuses.get(name) ?? null;
}

/** Every worker, with the stale flag computed here (not in the client). Sorted by name. */
export function workerStatuses(nowMs: number = Date.now()): WorkerStatusView[] {
  return Array.from(statuses.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ ...s, stale: isStale(s, nowMs) }));
}

/** Tests only. */
export function resetWorkerStatuses(): void {
  statuses.clear();
}

const fmtTime = (ms: number | null) => (ms == null ? "never" : new Date(ms).toISOString());

/** The alert line for one stale worker. */
export function staleLine(s: WorkerStatus): string {
  return `Worker stale: ${s.name}, last OK ${fmtTime(s.lastOkAt)}, last error ${s.lastError ?? "none"}`;
}

export interface StaleCheckDeps {
  /**
   * Report a worker only once it has gone this long with no OK tick, on top of the stale rule. The notice watchdog
   * (notifyWatch.ts) passes it: it runs in every process, and a process that has just started waits for the one it
   * replaces to let go of the workers' locks, which is not an incident.
   */
  minStaleMs?: number;
  adminEmails?: string[];
  send?: (input: { to: string[]; subject: string; text: string }) => Promise<unknown>;
}

/**
 * Runs inside the notify sender's tick, and from the notice watchdog's own timer (notifyWatch.ts) for the case that
 * tick cannot report: the sender itself stuck or never running. Every stale worker without a stamp is
 * reported in one email to the operator (OPS_ALERT_EMAIL, else ADMIN_EMAILS) and stamped; a worker that is
 * no longer stale loses its stamp. The stamp is set before the send, so a send
 * that throws does not retry every 20 seconds; the failure is logged.
 */
export async function checkStaleWorkers(nowMs: number = Date.now(), deps: StaleCheckDeps = {}): Promise<{ alerted: string[]; recovered: string[] }> {
  const admins = deps.adminEmails ?? opsEmailRecipients();
  const send = deps.send ?? ((input) => sendEmail({
    to: input.to, subject: input.subject, text: input.text,
    html: `<pre style="white-space:pre-wrap;font-family:inherit">${input.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`,
    replyTo: null, tags: [{ name: "kind", value: "worker-stale" }], category: "internal",
  }));
  const alerted: string[] = [];
  const recovered: string[] = [];
  const fresh: WorkerStatus[] = [];
  for (const s of statuses.values()) {
    if (isStale(s, nowMs)) {
      if (s.staleAlertedAt == null && nowMs - (s.lastOkAt ?? s.startedAt) > (deps.minStaleMs ?? 0)) fresh.push(s);
    } else if (s.staleAlertedAt != null) {
      s.staleAlertedAt = null;
      recovered.push(s.name);
    }
  }
  if (fresh.length === 0) return { alerted, recovered };
  for (const s of fresh) { s.staleAlertedAt = nowMs; alerted.push(s.name); }
  const lines = fresh.map(staleLine);
  for (const l of lines) console.warn(`[hosted] ${l}`);
  if (admins.length === 0) return { alerted, recovered };
  try {
    await send({
      to: admins,
      subject: `Worker stale: ${fresh.map((s) => s.name).join(", ")}`,
      text: `${lines.join("\n")}\n\nStale means no successful tick in ${STALE_INTERVALS} intervals. Workers: ${env.PUBLIC_SITE_URL}/admin/jobs`,
    });
  } catch (e) {
    console.warn(`[hosted] stale worker alert email failed: ${errorMessage(e)}`);
  }
  return { alerted, recovered };
}
