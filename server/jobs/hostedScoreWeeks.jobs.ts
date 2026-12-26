/**
 * Nightly week finalization for hosted leagues (hardening plan 0.1): 06:30
 * UTC, after the West Coast games and the overnight stat sync, and again at
 * 10:30 UTC for a week whose last game ended so late that the stat sync had
 * not read its final box score yet at 06:30 (TM-04: weekReady waits for it). Scores any
 * head-to-head week whose games are final, starts the playoffs on the
 * calendar date and advances a finished round. A final week is never
 * re-scored here; the stat sync re-scores one only when a
 * suspended game's resumed innings land on its dates (SC1). Closes a roto or points
 * season on its final standings the day after Season Ends (WP9 9.3), and
 * makes a guillotine league's cut once a period's games are final.
 * Overlap-guarded by the registry.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { finalizeDueWeeks } from "../hosted/weekFinalize";

export function registerHostedScoreWeeksJobs(): void {
  registerJob({
    name: "hosted-score-weeks",
    cron: "30 6,10 * * *",
    timeoutMs: 20 * 60 * 1000,
    // Safe to run twice a day: final weeks are only re-scored (posting only when a result changed), playoffs start
    // and advance on state, unscored-week notices are once per week, and a closed season is no longer in_season.
    catchUp: true,
    run: async () => {
      const r = await finalizeDueWeeks(db as any);
      console.log(`[score-weeks] ${r.leagues} league(s): scored ${r.scored.length}, re-scored ${r.rescored.length}, playoffs started ${r.started.length}, rounds advanced ${r.advanced.length}, seasons closed ${r.closed.length}, guillotine cuts ${r.cuts.length}, skipped ${r.skipped.length}`);
      return r;
    },
  });
}
