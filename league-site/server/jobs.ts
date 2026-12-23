/** The league site's jobs: the ones every hosted league needs, the daily read of MLB's public feed, and the player values. FanRanked fills its players its own way. */
import { randomInt } from "crypto";
import { LEAGUE_JOB_MODULES } from "../../server/jobs/leagueJobs";
import { registerJob, type JobModule } from "../../server/jobs/registry";
import { refreshPlayers } from "../../server/players/leaguePlayers";
import { refreshValues } from "./values/current";
import { sendDailyCount } from "./health/dailyCount";
import { emailUpdateNews } from "./health/updateNews";
import { registerValueJobs } from "./values/values.jobs";

function registerPlayerLoad(): void {
  registerJob({
    name: "load-players",
    // 09:30 UTC: every game is over and the box scores are in.
    cron: "30 9 * * *",
    // A new site fills its players as soon as it is up; one that was down at 09:30 catches up. A fresh load is left alone.
    bootDelayMs: 5_000,
    run: async () => {
      const load = await refreshPlayers();
      if (load.status === "failed") throw new Error(load.lastError ?? "The player load stopped.");
      // New players and stats move last season's ranks, and a new site had nobody to give values to until now.
      await refreshValues();
    },
    // Each retry goes on from the step that failed.
    retries: 2,
    backoffMs: [5 * 60_000, 30 * 60_000],
  });
}

const registerUpdateNews = () => registerJob({ name: "new-version", cron: "0 16 * * *", bootDelayMs: 60_000, run: async () => { await emailUpdateNews(); } });

// A minute of its own, so every site does not call at once. A site that slept through it sends the count when it wakes.
const registerDailyCount = () => registerJob({ name: "daily-count", cron: `${randomInt(60)} ${randomInt(24)} * * *`, bootDelayMs: 120_000, run: async () => { await sendDailyCount(); } });

export const SITE_JOB_MODULES: readonly JobModule[] = [...LEAGUE_JOB_MODULES, ["load players", async () => registerPlayerLoad()], ["player values", async () => registerValueJobs()], ["new version", async () => registerUpdateNews()], ["daily count", async () => registerDailyCount()]];
