/**
 * Nightly roster legality sweep for hosted leagues (dynasty build plan
 * 2.5): 2:10 AM Eastern (06:10 UTC in daylight time), every live league.
 * Managers with problems get one email a day through the notification
 * outbox; the league chat gets a one-line summary; on the first of the
 * month the commissioner report for last month posts too. Contract automation (expiring-contract notices,
 * the scheduled rollover) runs right after.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { runLegalitySweep } from "../hosted/legality";
import { runContractAutomation } from "../hosted/contractAutomation";
import { clockNow } from "../lib/clock";

export function registerHostedLegalityJobs(): void {
  registerJob({
    name: "hosted-legality",
    cron: "10 6 * * *",
    timeoutMs: 20 * 60 * 1000,
    // Safe to run twice a day: notices, chat lines and reports are claimed per ET day (claimLegality), marks are keyed
    // by day, and the rollover is once per season.
    catchUp: true,
    run: async () => {
      const r = await runLegalitySweep(db as any, clockNow());
      console.log(`[legality] swept ${r.leagues} league(s): ${r.issues} issue(s), ${r.notified} manager(s) told`);
      // The scheduled rollover (settings.rollover.auto) rides the same nightly run.
      const c = await runContractAutomation(db as any, clockNow()).catch((e) => { console.error("[contract-automation] failed:", e); return null; });
      if (c) console.log(`[contract-automation] ${c.leagues} league(s): ${c.rolled} rolled over, ${c.failed} failed`);
      return { ...r, contracts: c };
    },
  });
}
