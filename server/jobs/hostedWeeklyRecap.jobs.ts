/**
 * Weekly recap (hardening plan 5.2): every morning at 13:00 UTC, any week that went final in the last
 * three days gets its recap in league chat, the inbox and email.
 */
import { db } from "../db";
import { registerJob } from "./registry";

export function registerHostedWeeklyRecapJobs(): void {
  registerJob({
    name: "hosted-weekly-recap",
    cron: "0 13 * * *",
    timeoutMs: 15 * 60 * 1000,
    run: async () => {
      const { sendWeeklyRecaps } = await import("../hosted/fun/weeklyRecap");
      const r = await sendWeeklyRecaps(db as any);
      console.log(`[weekly-recap] ${r.posted} recaps posted, ${r.sent} notifications queued`);
      return r;
    },
  });
}
