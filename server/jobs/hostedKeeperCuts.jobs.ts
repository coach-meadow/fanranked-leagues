/**
 * Keeper deadline cuts for hosted dynasty and keeper leagues (WP7 7.4): 06:20 UTC, which is 1:20 AM Eastern in
 * standard time (the keeper deadline, Mar 1) and 2:20 AM in daylight time, right after the legality sweep. Every
 * league in predraft or the offseason (and an imported keeper league still in setup) whose keeper deadline has passed
 * and whose cut has not run this season gets applyKeeperCuts, and each manager hears what his team kept and released
 * (keepers_locked). A league where the cut would empty a team nobody saved keepers for waits, and its commissioners
 * are told (KE1, Dec 4 2026). The owner is server/hosted/keeperCuts.ts.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { runKeeperDeadlineCuts } from "../hosted/keeperCuts";
import { clockNow } from "../lib/clock";

export const HOSTED_KEEPER_CUTS_JOB = "hosted-keeper-cuts";
export const HOSTED_KEEPER_CUTS_CRON = "20 6 * * *";

export function registerHostedKeeperCutsJobs(): void {
  registerJob({
    name: HOSTED_KEEPER_CUTS_JOB,
    cron: HOSTED_KEEPER_CUTS_CRON,
    timeoutMs: 10 * 60 * 1000,
    // Safe to run twice a day: a league is cut once a season (cutSeason / already), and only cut leagues notify.
    catchUp: true,
    run: async () => {
      const r = await runKeeperDeadlineCuts(db as any, clockNow());
      console.log(`[keeper-cuts] ${r.leagues} league(s) past the deadline: ${r.cut} cut, ${r.released} released, ${r.notified} manager(s) told, ${r.failed} failed (commissioners told), ${r.held} held for unsaved keepers`);
      return r;
    },
  });
}
