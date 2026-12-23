/**
 * Trade summary warmer: every 10 minutes, rebuild the stored League History summaries an
 * import, a pick answer, a rollover, a version change or the daily in-season reprice left out of date, at most 6
 * a tick, one at a time, only while no member's own build is running. No boot run and no catch-up, so a deploy
 * never builds every league at once. Minutes 7/17/.../57, off the Team Log's 3/13/.../53 and the :00/:30 marks.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { warmTradeSummaries } from "../hosted/tradeSummaryWarm";

export const TRADE_SUMMARY_WARM_JOB = "trade-summary-warm";
export const TRADE_SUMMARY_WARM_CRON = "7,17,27,37,47,57 * * * *";
export const TRADE_SUMMARY_WARM_TIMEOUT_MS = 9 * 60_000;

export function registerTradeSummaryWarmJobs(): void {
  registerJob({
    name: TRADE_SUMMARY_WARM_JOB,
    cron: TRADE_SUMMARY_WARM_CRON,
    timeoutMs: TRADE_SUMMARY_WARM_TIMEOUT_MS,
    run: async () => {
      const r = await warmTradeSummaries(db as any);
      if (r.candidates) console.log(`[trade-summary-warm] ${r.built} built, ${r.failed} failed, ${r.skipped} skipped, ${r.candidates} due${r.yielded ? ", yielded" : ""}`);
      return r;
    },
  });
}
