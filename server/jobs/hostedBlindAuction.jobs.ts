/**
 * The blind daily Free-Agent Auction's award: every five
 * minutes, each player whose 24 hours of blind bidding have closed is awarded, in the order the lots close, to the
 * valid bid with the highest value (its salary plus half of it for each year after the first), priced just over the
 * next bid's value. The owner is server/hosted/blindAuction.ts
 * runBlindAuctions; it does nothing until migration 0136 is applied, and it never touches a sample or a demo league.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { runBlindAuctions } from "../hosted/blindAuction";
import { clockNow } from "../lib/clock";

export const HOSTED_BLIND_AUCTION_JOB = "hosted-blind-auction";
export const HOSTED_BLIND_AUCTION_CRON = "*/5 * * * *";

export function registerHostedBlindAuctionJobs(): void {
  registerJob({
    name: HOSTED_BLIND_AUCTION_JOB,
    cron: HOSTED_BLIND_AUCTION_CRON,
    timeoutMs: 4 * 60 * 1000,
    // No catch-up needed: the next tick awards whatever a restart left due. Safe to run any number of times, since an
    // awarded lot is no longer open.
    run: async () => {
      const r = await runBlindAuctions(db as any, clockNow());
      if (r.awarded || r.unsold || r.errors.length) console.log(`[blind-auction] ${r.awarded} awarded, ${r.unsold} with no valid bid, ${r.errors.length} error(s) of ${r.due} lot(s) due`);
      for (const e of r.errors) console.warn(`[blind-auction] lot ${e.lotId}: ${e.message}`);
      return r;
    },
  });
}
