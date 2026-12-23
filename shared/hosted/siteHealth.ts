/**
 * What a self-hosted league site tells its admins about itself (GET /api/admin/site-health, league-site/server/health).
 * Plain values: the page decides how they read.
 */

/** How much of something is used, in bytes. `limit` is null where the free plan's own could not be confirmed. */
export interface SiteUsage { used: number; limit: number | null }

export interface SiteUpdate { number: string; url: string }

export interface SiteHealth {
  database: { up: true; size: SiteUsage };
  /** The server's memory now, against what its host gives it. */
  memory: SiteUsage;
  /** Sent to visitors since the first of the month (UTC). */
  traffic: SiteUsage & { month: string };
  /** The box scores: when they were last read without a problem since the server started, and what went wrong if they were not. */
  stats: { lastGoodAt: string | null; problem: string | null };
  /** When the player list last finished loading. */
  players: { loadedAt: string | null; count: number };
  /**
   * The database's wake-up calls. `reason` says why they are off. `calls` is null until the database is set up for them:
   * when it last called, when the server last told it a time, and what it is next needed for.
   */
  wakeUp: { on: boolean; reason: string | null; calls: { calledAt: string | null; toldAt: string | null; nextAt: string; nextFor: string | null } | null };
  backup: { lastAt: string | null; /** None yet, or the last is over a week old. */ due: boolean };
  /**
   * `newer`: a later version that is out, with the page that says what changed. `updateEmail`: whether the owner is
   * emailed about one, null on a site that cannot send email. `sourceUrl`: the site's own changed code, null for none.
   */
  version: { number: string; commit: string | null; newer: SiteUpdate | null; updateEmail: boolean | null; sourceUrl: string | null };
  /** The site sends its daily count (siteCount.ts). */
  dailyCount: boolean;
  /** Jobs whose latest run failed, in the last week, newest first. */
  failedJobs: { job: string; at: string; error: string | null }[];
}

export const BACKUP_DUE_AFTER_DAYS = 7;

/** POST /api/admin/site-backup: where the browser fetches the file, once, within a minute. */
export interface SiteBackupLink { url: string }

/**
 * POST /api/setup/restore answers this. The request's body is one line of JSON, { "password": "..." }, a line break, then
 * the backup file's own bytes: `new Blob([JSON.stringify({ password }) + "\n", file])`.
 */
export interface SiteRestored {
  /** The owner's email, whose password was set. Everyone else needs a reset link. */
  owner: string;
  accounts: number;
  /** The server is starting again: wait for /healthz before going on. */
  restarting: boolean;
}
