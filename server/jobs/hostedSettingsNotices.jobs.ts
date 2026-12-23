/**
 * League Settings Changes: every five minutes, queue the members' email for each league whose
 * commissioner stopped changing settings 30 minutes ago (server/hosted/settingsChangeNotices.ts). Not a catch-up job:
 * the next tick reads the last day of saves, so a tick missed during a deploy is covered, and a burst already queued
 * is never queued again.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { runSettingsChangeNotices } from "../hosted/settingsChangeNotices";
import { clockNow } from "../lib/clock";

export const HOSTED_SETTINGS_NOTICES_JOB = "hosted-settings-notices";
export const HOSTED_SETTINGS_NOTICES_CRON = "2,7,12,17,22,27,32,37,42,47,52,57 * * * *";

export function registerHostedSettingsNoticeJobs(): void {
  registerJob({
    name: HOSTED_SETTINGS_NOTICES_JOB,
    cron: HOSTED_SETTINGS_NOTICES_CRON,
    timeoutMs: 4 * 60 * 1000,
    run: async () => {
      const r = await runSettingsChangeNotices(db as any, clockNow());
      if (r.queued || r.bursts) console.log(`[settings-notices] ${r.bursts} burst(s), ${r.queued} notice(s) queued`);
      return r;
    },
  });
}
