/**
 * Hosted league trade sweep (trade engine plan 0.2). Every 15 minutes:
 * offers past their deadline expire, review windows that elapsed close,
 * and the reminders go out (twelve hours before an offer expires, six
 * hours before a review closes). Registered through the job registry so
 * the cron carries CRON_UTC like every other job. Minutes 5/20/35/50, not
 * the quarter hour: hosted-waivers keeps :00/:15/:30/:45 (waiver runs are
 * scheduled on the hour), and the other 15-minute jobs take their own
 * offsets so the pool never sees them all in the same second. Minute 5
 * because a trade held for the day goes through at the day boundary's run,
 * five past Eastern midnight (dayBoundaryRunAt, the "12:05 AM ET" the trade
 * page promises); a :04 run was a minute early and the players waited for
 * the 00:15 waiver sweep.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { expireTrades, processAllTradeWindows, remindExpiringTrades, remindReviewClosing } from "../hosted/transactionEngine";
import { tableExists } from "../hosted/schemaProbe";
import { clockNow } from "../lib/clock";

export async function sweepTrades(nowMs = clockNow()) {
  if (!(await tableExists(db as any, "hosted_trades"))) return { skipped: true };
  const expired = await expireTrades(db as any, nowMs);
  const windows = await processAllTradeWindows(db as any, nowMs);
  const expiring = await remindExpiringTrades(db as any, nowMs);
  const closing = await remindReviewClosing(db as any, nowMs);
  return { expired: expired.expired, executed: windows.executed, vetoed: windows.vetoed, expiryReminders: expiring.reminded, reviewReminders: closing.reminded };
}

export const HOSTED_TRADES_CRON = "5,20,35,50 * * * *";

export function registerHostedTradeJobs(): void {
  registerJob({
    name: "hosted-trades",
    cron: HOSTED_TRADES_CRON,
    timeoutMs: 5 * 60 * 1000,
    run: async () => {
      const r = await sweepTrades();
      if (!("skipped" in r) && (r.expired || r.executed || r.vetoed || r.expiryReminders || r.reviewReminders)) console.log(`[trades] expired ${r.expired}, executed ${r.executed}, vetoed ${r.vetoed}, reminders ${r.expiryReminders + r.reviewReminders}`);
      return r;
    },
  });
}
