/**
 * Discord upkeep for connected leagues:
 *   - every 5 minutes: "the draft starts soon" in #draft for drafts inside the next 15 minutes
 *   - daily 14:00 UTC: Discord Scheduled Events match each league's draft schedule and calendar
 *   - daily 13:30 UTC: the week's matchups card in #league on the day a week opens
 * Each job is a no-op when the Discord app or its tables are not there.
 */
import { db } from "../db";
import { registerJob } from "./registry";

export function registerHostedDiscordJobs(): void {
  registerJob({
    name: "hosted-discord-draft-soon",
    intervalMs: 5 * 60 * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async () => {
      const { announceDraftsStartingSoon } = await import("../discord/draftFeed");
      return announceDraftsStartingSoon(db as any);
    },
  });
  registerJob({
    name: "hosted-discord-events",
    cron: "0 14 * * *",
    timeoutMs: 10 * 60 * 1000,
    run: async () => {
      const { syncAllLeagueEvents } = await import("../discord/events");
      const r = await syncAllLeagueEvents(db as any);
      console.log(`[discord-events] ${r.leagues} leagues: ${r.made} made, ${r.edited} edited, ${r.removed} removed`);
      return r;
    },
  });
  registerJob({
    name: "hosted-discord-matchups",
    cron: "30 13 * * *",
    timeoutMs: 10 * 60 * 1000,
    run: async () => {
      const { postMatchupPreviews } = await import("../hosted/fun/weeklyRecap");
      const r = await postMatchupPreviews(db as any);
      console.log(`[discord-matchups] ${r.posted} previews posted`);
      return r;
    },
  });
}
