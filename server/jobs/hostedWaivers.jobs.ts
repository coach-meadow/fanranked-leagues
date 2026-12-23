/**
 * Hosted league waiver runs (dynasty build plan 2.2). Every 15 minutes,
 * process the claims of any league whose scheduled run time (Eastern, from
 * settings.waivers) has passed since its last run. Registered through the
 * job registry so the cron carries CRON_UTC like every other job.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { runDueWaivers } from "../hosted/waiverEngine";
import { clockNow } from "../lib/clock";

export function registerHostedWaiverJobs(): void {
  registerJob({
    name: "hosted-waivers",
    cron: "*/15 * * * *",
    timeoutMs: 10 * 60 * 1000,
    run: async () => {
      const r = await runDueWaivers(db as any, clockNow());
      if (r.leagues > 0) console.log(`[waivers] ran ${r.leagues} league(s), ${r.awarded} award(s)`);
      return r;
    },
  });
}
