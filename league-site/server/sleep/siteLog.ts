/**
 * When the site was last up, and each job's last run, kept in admin_job_runs. One good row and one failed row a job, so
 * a site whose jobs run every five minutes does not fill a small free database with its history.
 */
import { sql } from "drizzle-orm";
import { db } from "../../../server/db";
import type { RunRecorder } from "../../../server/jobs/registry";
import { rowsOf } from "./due";

/** The row that says the server is up. */
const UP = "site-up";

export const recordJobRun: RunRecorder = async (r) => {
  await db.transaction(async (tx) => {
    // One writer a job: two copies of the site finishing together would otherwise leave two rows.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`job-log:${r.name}`}, 0))`);
    await tx.execute(sql`delete from admin_job_runs where job = ${r.name} and ok is not distinct from ${r.ok}`);
    await tx.execute(sql`insert into admin_job_runs (job, trigger, started_at, finished_at, duration_ms, ok, error, attempts)
      values (${r.name}, ${r.trigger}, ${r.startedAt}, ${r.finishedAt}, ${r.durationMs}, ${r.ok}, ${r.error?.slice(0, 2000) ?? null}, ${r.attempts})`);
  });
};

export const markUp = (nowMs = Date.now()): Promise<unknown> => {
  const at = new Date(nowMs).toISOString();
  return Promise.resolve(recordJobRun({ name: UP, trigger: "schedule", startedAt: at, finishedAt: at, durationMs: 0, ok: true, error: null, attempts: 1 }));
};

/** Null on a site that has never run. */
export async function lastRuns(): Promise<{ lastUpMs: number | null; lastOk: Map<string, number> }> {
  const lastOk = new Map(rowsOf(await db.execute(sql`select job, max(started_at) as at from admin_job_runs where ok group by job`))
    .map((r) => [String(r.job), new Date(r.at as string | Date).getTime()] as const));
  return { lastUpMs: lastOk.get(UP) ?? null, lastOk };
}
