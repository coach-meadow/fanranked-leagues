/**
 * Nightly Player Values snapshot for hosted dynasty leagues (hardening plan 5.1): one row per
 * rostered player per league at 07:15 UTC, so "value since acquisition" has a history to read.
 */
import { db } from "../db";
import { registerJob } from "./registry";

export function registerHostedValueSnapshotsJobs(): void {
  registerJob({
    name: "hosted-value-snapshots",
    cron: "15 7 * * *",
    timeoutMs: 20 * 60 * 1000,
    // Safe to run twice a day: rows are keyed by league, player and ET date (insert ... on conflict do nothing).
    catchUp: true,
    run: async () => {
      const { snapshotPlayerValues } = await import("../hosted/fun/valueSnapshots");
      const r = await snapshotPlayerValues(db as any);
      console.log(`[value-snapshots] ${r.leagues} leagues, ${r.rows} rows`);
      return r;
    },
  });
}
