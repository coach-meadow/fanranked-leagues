/**
 * Nightly full-league backups for hosted leagues (Fantrax Premium parity, Sep 26 2026):
 * one snapshot per live league at 10:30 UTC (3:30 AM Pacific in summer, 2:30 AM in winter),
 * after the late West Coast games and the overnight stat corrections have landed.
 * Keeps 30 nightly copies per league. Stands down until migration 0089 is applied.
 */
import { db } from "../db";
import { alertOps } from "../lib/opsAlert";
import { registerJob } from "./registry";

export function registerHostedLeagueBackupJobs(): void {
  registerJob({
    name: "hosted-league-backups",
    cron: "30 10 * * *",
    timeoutMs: 30 * 60 * 1000,
    // Safe to run twice a day: nightlyBackups skips leagues with tonight's (ET date) snapshot.
    catchUp: true,
    run: async () => {
      const { nightlyBackups } = await import("../hosted/leagueBackup");
      const r = await nightlyBackups(db as any);
      console.log(`[league-backup] ${r.leagues} leagues: ${r.taken} backed up, ${r.skipped} already done, ${r.failed} failed`);
      // A league whose backup failed is reported to the operator, and the run still counts as done.
      // It used to fail the run, and a failed run repeats on every boot: one league
      // that timed out every time was retried at each deploy, two minutes of heavy reading apiece
      // . The next nightly run tries that league again.
      if (r.failed > 0) {
        await alertOps(
          "league-backup-failed",
          "League backup failed",
          `${r.failed} of ${r.leagues} hosted league backups failed tonight (${r.taken} taken, ${r.skipped} already done). The "[league-backup] <league id>: <table>: <error>" log lines name each league and the table that failed. The next nightly run retries them.`,
        ).catch(() => undefined);
      }
      return r;
    },
  });
}
