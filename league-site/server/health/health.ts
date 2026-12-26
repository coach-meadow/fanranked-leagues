/** How the site is doing, for its admins (shared/hosted/siteHealth.ts). Every figure is read as it is asked for. */
import { readFile } from "fs/promises";
import { sql } from "drizzle-orm";
import { addressProblem, BACKUP_DUE_AFTER_DAYS, type SiteHealth } from "../../../shared/hosted/siteHealth";
import { db } from "../../../server/db";
import { workerStatuses } from "../../../server/hosted/workerStatus";
import { readPlayerLoad } from "../../../server/players/loadProgress";
import { sendsEmail, siteSettings } from "../settings";
import { wakeStatus } from "../sleep/wakeInstall";
import { FREE_LIMITS } from "./limits";
import { trafficThisMonth } from "./traffic";
import { newerVersion } from "./updates";
import { SITE_VERSION } from "./version";

const DAY = 86_400_000;
const iso = (v: unknown) => (v == null ? null : new Date(v as string | number | Date).toISOString());

/** The memory a container may use: cgroup version 2, then 1. Null on a machine with no such limit. */
const MEMORY_LIMIT_FILES = ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"];
/** Pure: "max", and version 1's enormous number, both mean no limit. */
export const memoryLimitOf = (text: string | null): number | null => {
  const n = Number(text?.trim() || NaN);
  return Number.isFinite(n) && n > 0 && n < 2 ** 50 ? n : null;
};
async function memoryLimit(): Promise<number | null> {
  for (const file of MEMORY_LIMIT_FILES) {
    const text = await readFile(file, "utf8").catch(() => null);
    if (text !== null) return memoryLimitOf(text);
  }
  return null;
}

/** Pure: none yet, or older than a week. */
export const backupDue = (lastAt: string | undefined, nowMs: number): boolean => !lastAt || nowMs - Date.parse(lastAt) > BACKUP_DUE_AFTER_DAYS * DAY;

async function wakeCalls(): Promise<SiteHealth["wakeUp"]["calls"]> {
  const { rows: [t] } = await db.execute(sql`select to_regclass('league_wake.state') is not null as there`);
  if (!t.there) return null;
  const { rows: [r] } = await db.execute(sql`select called_at, told_at, next_at, what from league_wake.state`);
  return r ? { calledAt: iso(r.called_at), toldAt: iso(r.told_at), nextAt: iso(r.next_at)!, nextFor: (r.what as string | null) ?? null } : null;
}

/** Jobs whose last word was a failure: siteLog.ts keeps one good and one failed row each. */
const FAILED = sql`
  select f.job, f.started_at as at, f.error from admin_job_runs f
  where not f.ok and f.started_at > now() - interval '7 days'
    and not exists (select 1 from admin_job_runs g where g.job = f.job and g.ok and g.started_at > f.started_at)
  order by f.started_at desc`;

/** The five-minute read of the box scores; its in-game twin runs the same one. */
export function boxScores(nowMs: number): SiteHealth["stats"] {
  const stats = workerStatuses(nowMs).find((w) => /^statSync:(?!.*(?:statcast|:inGame))/i.test(w.name));
  return { lastGoodAt: iso(stats?.lastOkAt), problem: stats?.consecutiveErrors ? stats.lastError : null };
}

export async function siteHealth(nowMs = Date.now()): Promise<SiteHealth> {
  const [{ rows: [size] }, { rows: [listed] }, load, limit, traffic, calls, { rows: failed }, newer] = await Promise.all([
    db.execute<{ n: string }>(sql`select pg_database_size(current_database()) as n`),
    db.execute<{ n: string }>(sql`select count(*) as n from players`),
    readPlayerLoad(), memoryLimit(), trafficThisMonth(), wakeCalls(),
    db.execute<{ job: string; at: string; error: string | null }>(FAILED), newerVersion(SITE_VERSION.number),
  ]);
  const { backedUpAt, noUpdateEmail, sourceUrl, noDailyCount } = siteSettings().choices;
  const wake = wakeStatus();
  return {
    database: { up: true, size: { used: Number(size.n), limit: process.env.SUPABASE_URL?.includes(".supabase.co") ? FREE_LIMITS.supabaseDatabase : null } },
    memory: { used: process.memoryUsage().rss, limit },
    traffic: { ...traffic, limit: process.env.RENDER ? FREE_LIMITS.renderTraffic : null },
    stats: boxScores(nowMs),
    players: { loadedAt: load.finishedAt, count: Number(listed.n) },
    wakeUp: { on: wake.state === "on", reason: wake.reason, calls },
    backup: { lastAt: backedUpAt ?? null, due: backupDue(backedUpAt, nowMs) },
    version: { ...SITE_VERSION, newer, updateEmail: sendsEmail() ? !noUpdateEmail : null, sourceUrl: sourceUrl ?? null },
    dailyCount: !noDailyCount,
    failedJobs: failed.map((r) => ({ job: r.job, at: iso(r.at)!, error: r.error })),
    address: { url: process.env.PUBLIC_SITE_URL ?? "", problem: addressProblem(process.env.PUBLIC_SITE_URL ?? "") },
  };
}
