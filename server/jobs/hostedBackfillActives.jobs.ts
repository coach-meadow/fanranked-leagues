/**
 * Weekly MLB actives backfill in season (hardening plan 1.6; the SCV
 * acceptance run asked for it). Fringe call-ups missing from the players
 * table cannot be rostered or scored until someone clicks the admin route;
 * this runs the same backfill every Monday at 09:00 UTC from March through
 * October. WP6 6.4: in any month, players the box-score feed named that the
 * mapping could not place (unmappedPlayers) are backfilled too.
 */
import { registerJob } from "./registry";

export function registerHostedBackfillActivesJobs(): void {
  registerJob({
    name: "hosted-backfill-actives",
    cron: "0 9 * * 1",
    timeoutMs: 25 * 60 * 1000,
    run: async () => {
      const { unmappedPlayerIds, clearUnmappedPlayers } = await import("../hosted/scoring/unmappedPlayers");
      const unmapped = unmappedPlayerIds();
      const month = new Date().getUTCMonth() + 1;
      const inSeason = month >= 3 && month <= 10;
      if (!inSeason && unmapped.length === 0) return { skipped: "offseason" };
      const { runBackfillMlbActives } = await import("./backfillMlbActives");
      // In season the whole MLB list; off season only the players the feed is naming.
      const r = await runBackfillMlbActives(inSeason ? { apply: true } : { apply: true, mlbamIds: unmapped });
      const cleared = clearUnmappedPlayers(unmapped);
      console.log(`[backfill-actives] created ${r.created}, linked ${r.linked}, unmapped cleared ${cleared}`);
      return { ...r, unmappedCleared: cleared };
    },
  });
}
