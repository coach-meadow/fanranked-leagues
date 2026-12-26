/**
 * The trade sweep's minutes: a trade held for the day goes through at the day boundary's run (12:05 AM ET,
 * dayBoundaryRunAt), the time the trade page and the Accept sheet promise, so the sweep runs in that minute rather
 * than the next quarter hour.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { listJobs, stopAllJobs } from "./registry";
import { registerHostedTradeJobs, HOSTED_TRADES_CRON } from "./hostedTrades.jobs";
import { dayBoundaryRunAt } from "../../shared/hosted/waivers";
import { etMidnightMs } from "../../shared/hosted/etTime";

afterEach(() => { stopAllJobs(); });

test("the trade sweep runs in the day boundary's minute, so held trades move at the promised 12:05 AM ET", () => {
  registerHostedTradeJobs();
  const job = listJobs().find((j) => j.name === "hosted-trades");
  assert.ok(job, "registered");
  assert.equal(job.schedule, HOSTED_TRADES_CRON);
  const minutes = HOSTED_TRADES_CRON.split(" ")[0].split(",").map(Number);
  const boundaryMinute = (dayBoundaryRunAt("2027-05-10") - etMidnightMs("2027-05-10")) / 60_000;
  assert.ok(minutes.includes(boundaryMinute), `runs at :${String(boundaryMinute).padStart(2, "0")} past the hour`);
  assert.equal(minutes.length, 4, "still every 15 minutes");
  assert.ok(minutes.every((m) => m % 15 === boundaryMinute % 15), "evenly spaced");
});
