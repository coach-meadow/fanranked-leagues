/** Keeps the site's player values up to date: soon after it starts, since a site on a free plan sleeps, and through the day. */
import { registerJob } from "../../../server/jobs/registry";
import { refreshValues } from "./current";

export function registerValueJobs(): void {
  registerJob({
    name: "league-site-values",
    bootDelayMs: 5_000,
    intervalMs: 6 * 60 * 60_000,
    timeoutMs: 2 * 60_000,
    run: () => refreshValues(),
  });
}
