/**
 * Public Best Ball 40 rooms (Best Ball 40 plan, Oct 15 2026): the jobs that keep FanRanked's rooms running with no
 * admin at the keyboard. The rules are shared/hosted/publicRooms.ts and the writes server/hosted/publicRooms.ts.
 *
 * - hosted-room-spawner (E3), every 10 minutes: keeps two slow rooms and one Express room filling until the season's
 *   fill deadline. A room that fills opens the next one at once (the seat-saved hook); this run catches up after a
 *   failure there, a closed room or a deploy. Safe at any time: it opens only what is missing, under an advisory lock.
 * - hosted-room-backstop (D4), hourly at :05: five days before Opening Day it warns rooms still to finish their
 *   drafts, and from noon Eastern the day before Opening Day it puts every team of a room still drafting on
 *   auto-draft. Hourly, so it acts by 12:05 PM Eastern in standard and daylight time alike; each line goes out once
 *   (marked on the draft), so a rerun only switches on teams still off.
 * - hosted-room-fill-deadline (E5), daily at 05:15 UTC (12:15 AM EST, 1:15 AM EDT): from March 13 of a room's season
 *   on the Eastern date, every room still filling closes, with one chat line. Safe to run twice a day (a closed room
 *   is skipped), so it catches up after a deploy.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { ensureOpenRooms, roomsOpenedText, runRoomBackstop, closeUnfilledRooms } from "../hosted/publicRooms";
import { clockNow } from "../lib/clock";

export const HOSTED_ROOM_SPAWNER_JOB = "hosted-room-spawner";
export const HOSTED_ROOM_SPAWNER_CRON = "4,14,24,34,44,54 * * * *";
export const HOSTED_ROOM_BACKSTOP_JOB = "hosted-room-backstop";
export const HOSTED_ROOM_BACKSTOP_CRON = "5 * * * *";
export const HOSTED_ROOM_FILL_DEADLINE_JOB = "hosted-room-fill-deadline";
export const HOSTED_ROOM_FILL_DEADLINE_CRON = "15 5 * * *";

export function registerHostedRoomsJobs(): void {
  registerJob({
    name: HOSTED_ROOM_SPAWNER_JOB,
    cron: HOSTED_ROOM_SPAWNER_CRON,
    timeoutMs: 5 * 60 * 1000,
    run: async () => {
      const r = await ensureOpenRooms(db as any, clockNow());
      console.log(`[rooms] spawner: ${roomsOpenedText(r)}`);
      // A template that could not open a room fails the run, so the Jobs page and the digest show it.
      if (r.failed.length) throw new Error(`could not open a room: ${r.failed.map((f) => `${f.template}: ${f.error}`).join("; ")}`);
      return r;
    },
  });
  registerJob({
    name: HOSTED_ROOM_BACKSTOP_JOB,
    cron: HOSTED_ROOM_BACKSTOP_CRON,
    timeoutMs: 10 * 60 * 1000,
    run: async () => {
      const r = await runRoomBackstop(db as any, clockNow());
      console.log(`[rooms] backstop: ${r.warned} room(s) warned, ${r.autodrafted} put on auto-draft (${r.teams} team(s) switched on)`);
      if (r.failed.length) throw new Error(`backstop failed for ${r.failed.length} room(s): ${r.failed.map((f) => `${f.leagueId}: ${f.error}`).join("; ")}`);
      return r;
    },
  });
  registerJob({
    name: HOSTED_ROOM_FILL_DEADLINE_JOB,
    cron: HOSTED_ROOM_FILL_DEADLINE_CRON,
    timeoutMs: 10 * 60 * 1000,
    // Safe to run twice a day: only a room still filling closes, once (closeRoom skips a closed room).
    catchUp: true,
    run: async () => {
      const r = await closeUnfilledRooms(db as any, clockNow());
      console.log(`[rooms] fill deadline: ${r.closed} room(s) closed`);
      if (r.failed.length) throw new Error(`fill deadline failed for ${r.failed.length} room(s): ${r.failed.map((f) => `${f.leagueId}: ${f.error}`).join("; ")}`);
      return r;
    },
  });
}
