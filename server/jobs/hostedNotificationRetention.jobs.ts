/**
 * Nightly hosted_notifications retention.
 * Removes notifications in a finished state (sent, failed, superseded) whose
 * scheduled time is more than 400 days old, in bounded batches. pending and
 * sending rows are never touched.
 *
 * DRY RUN BY DEFAULT: it only logs how many rows it would delete until
 * Railway has HOSTED_NOTIFICATION_RETENTION_APPLY=true. Why: most enqueue
 * paths dedupe against these rows by a season, week or date key, which 400
 * days cannot break, but a few dedupe "once per league (or draft) ever" with
 * no time key: discord_connect (server/discord/guild.ts), picks_open
 * (server/hosted/fun/onboarding.ts), league_renewed (notifyEvents.ts),
 * seats_open_before_draft (draftNudges.ts) and bomb_alert keys (fun/gaps.ts).
 * A league that lives past 400 days could see one of those sent again once
 * its old row is gone, and the in-app inbox loses notices older than that. The logged count says how much is at stake.
 *
 * 07:55 UTC is 12:55 AM PDT, after sync snapshot retention (07:40) and clear
 * of the 09:00-11:00 UTC ingestion window. The (status, scheduled_at) index
 * serves the candidate scan.
 */
import { registerJob } from "./registry";
import { sql, type SQL } from "drizzle-orm";

export const HOSTED_NOTIFICATION_RETENTION_JOB = "hosted-notification-retention";

export const NOTIFICATION_RETENTION_DAYS = 400;
/** Finished states only; pending and sending are live. */
export const TERMINAL_NOTIFICATION_STATUSES = ["sent", "failed", "superseded"] as const;
const BATCH_ROWS = 5_000;
const MAX_BATCHES_PER_RUN = 200; // 1M rows a night at most

export interface RetentionExec {
  /** Runs a statement and returns its affected or counted rows. */
  count(q: SQL): Promise<number>;
}

export interface RetentionResult {
  dryRun: boolean;
  cutoffDays: number;
  wouldDelete: number;
  deleted: number;
  batches: number;
  finished: boolean;
}

export async function pruneHostedNotifications(
  exec: RetentionExec,
  opts: { apply: boolean; batchRows?: number; maxBatches?: number },
): Promise<RetentionResult> {
  const statuses = sql.join(TERMINAL_NOTIFICATION_STATUSES.map((s) => sql`${s}`), sql`, `);
  const old = sql`status in (${statuses}) and scheduled_at < now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`;
  const base = { dryRun: !opts.apply, cutoffDays: NOTIFICATION_RETENTION_DAYS, deleted: 0, batches: 0 };
  if (!opts.apply) {
    const n = await exec.count(sql`select count(*)::int as n from hosted_notifications where ${old}`);
    return { ...base, wouldDelete: n, finished: true };
  }
  const batchRows = opts.batchRows ?? BATCH_ROWS;
  const maxBatches = opts.maxBatches ?? MAX_BATCHES_PER_RUN;
  let deleted = 0;
  let batches = 0;
  while (batches < maxBatches) {
    const n = await exec.count(sql`delete from hosted_notifications where id in (
      select id from hosted_notifications where ${old} limit ${batchRows})`);
    batches++;
    deleted += n;
    if (n < batchRows) return { ...base, wouldDelete: deleted, deleted, batches, finished: true };
  }
  return { ...base, wouldDelete: deleted, deleted, batches, finished: false };
}

export function registerHostedNotificationRetentionJobs(): void {
  registerJob({
    name: HOSTED_NOTIFICATION_RETENTION_JOB,
    cron: "55 7 * * *",
    timeoutMs: 30 * 60_000,
    run: async () => {
      const { db } = await import("../db");
      const apply = process.env.HOSTED_NOTIFICATION_RETENTION_APPLY === "true";
      const r = await pruneHostedNotifications(
        {
          count: async (q) => {
            const res: any = await db.execute(q);
            const row = (Array.isArray(res) ? res : res?.rows ?? [])[0];
            return row && "n" in row ? Number(row.n) : Number(res?.rowCount ?? 0);
          },
        },
        { apply },
      );
      console.log(
        r.dryRun
          ? `[hosted-notification-retention] dry run: ${r.wouldDelete} finished notifications older than ${r.cutoffDays} days would be deleted (set HOSTED_NOTIFICATION_RETENTION_APPLY=true to delete)`
          : `[hosted-notification-retention] deleted ${r.deleted} finished notifications older than ${r.cutoffDays} days in ${r.batches} batch(es)${r.finished ? "" : " (budget reached, continues tomorrow)"}`,
      );
      return r;
    },
  });
}
