/**
 * The slow draft's sleep window on the app's draft read (AppDraftState.clock.sleep, appApi.ts): the daily stretch the
 * pick clock freezes in the draft's own time zone, and whether it is frozen now. Kept in a file of its own, with nothing
 * but zod, so appApi.ts can hold it without an import cycle (as appApiDraftCommishCan.ts is). Part of the public
 * contract: additive changes only, pinned in appApiDraftRoom.test.ts.
 *
 * The words are the website room's (shared/hosted/funDraftClock.ts sleepLabel and clockSleepsLine): print them as sent.
 * `clock.deadline` already skips the window, so count down to it as always; while `asleep`, show `line` in place of the
 * countdown, as the website's clock bar does.
 */
import { z } from "zod";

const minuteOfDay = z.number().int().min(0).max(1439);

export const AppDraftSleepSchema = z.object({
  /** Minutes after midnight in `timeZone` the clock stops (1380 is 11:00 PM) and starts again (480 is 8:00 AM). */
  startMinute: minuteOfDay,
  endMinute: minuteOfDay,
  /** The draft's zone, e.g. America/New_York. */
  timeZone: z.string(),
  /** "Clock sleeps 11:00 PM to 8:00 AM ET". */
  label: z.string(),
  /** The draft is running and the clock is frozen inside the window now. */
  asleep: z.boolean(),
  /** While asleep: "Clock sleeps until 8:00 AM ET"; null otherwise. */
  line: z.string().nullable(),
  /** While asleep: the instant the clock starts again; null otherwise. */
  wakesAt: z.string().datetime({ offset: true }).nullable(),
});
export type AppDraftSleep = z.infer<typeof AppDraftSleepSchema>;
