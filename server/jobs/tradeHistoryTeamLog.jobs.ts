/**
 * The Team Log backfill: every 10 minutes, leagues with a
 * finished Yahoo import (or a commissioner's Start) read their past lineups forward, at most 150 Yahoo calls a
 * tick, one at a time. A Yahoo throttle pauses a league until the next morning; the season in progress reads
 * only yesterday once it is caught up. See server/hosted/teamLog.ts. Minutes 3/13/.../53, off the :00/:30 marks.
 */
import { db } from "../db";
import { registerJob } from "./registry";

export function registerTradeHistoryTeamLogJobs(): void {
  registerJob({
    name: "trade-history-team-log",
    cron: "3,13,23,33,43,53 * * * *",
    timeoutMs: 9 * 60 * 1000,
    run: async () => {
      const { runTeamLogTick } = await import("../hosted/teamLog");
      const r = await runTeamLogTick(db as any, { budget: 150 });
      if (r.leagues) console.log(`[team-log] ${r.leagues} league(s), ${r.calls} Yahoo calls, ${r.idle} idle${r.throttled ? ", throttled: paused until tomorrow" : ""}`);
      return r;
    },
  });
}
