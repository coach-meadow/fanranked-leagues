/**
 * The trade summary warmer's registration: every 10 minutes at :07/:17/..., no boot run,
 * no catch-up, under the registry's 10-minute tick.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { listJobs, listJobSpecs, stopAllJobs } from "./registry";
import { registerTradeSummaryWarmJobs, TRADE_SUMMARY_WARM_JOB, TRADE_SUMMARY_WARM_CRON, TRADE_SUMMARY_WARM_TIMEOUT_MS } from "./tradeSummaryWarm.jobs";

afterEach(() => { stopAllJobs(); });

test("registerTradeSummaryWarmJobs: trade-summary-warm every 10 minutes, off the Team Log's minutes, never at boot", () => {
  registerTradeSummaryWarmJobs();
  const job = listJobs().find((j) => j.name === TRADE_SUMMARY_WARM_JOB);
  assert.ok(job, "registered");
  assert.equal(TRADE_SUMMARY_WARM_CRON, "7,17,27,37,47,57 * * * *");
  assert.equal(job.schedule, TRADE_SUMMARY_WARM_CRON, "no boot part, no gate");
  assert.equal(job.runs, 0);
  assert.ok(TRADE_SUMMARY_WARM_TIMEOUT_MS < 10 * 60_000, "a tick ends before the next one");
  const spec = listJobSpecs().find((s) => s.name === TRADE_SUMMARY_WARM_JOB);
  assert.equal(spec?.catchUp, undefined, "no catch-up: a deploy never builds every league at once");
  assert.equal(spec?.bootDelayMs, undefined);
});
