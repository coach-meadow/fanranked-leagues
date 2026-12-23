/**
 * Shared timezone utilities — all dates in FanRanked use America/Los_Angeles (PST/PDT).
 */
import { fromZonedTime } from "date-fns-tz";

// The zone and the day itself live in shared/appDay.ts so shared copy (SEO date tokens) uses the same day.
import { APP_TIMEZONE, appDateString } from "@shared/appDay";
export { APP_TIMEZONE, appDateString };

/** The instant a Pacific calendar day (YYYY-MM-DD) begins. Its next day's start ends it. */
export function appDayStartUtc(day: string): Date {
  return fromZonedTime(`${day}T00:00:00`, APP_TIMEZONE);
}

/** The hour (0-23) of `at` on the app-timezone clock. */
export function appHour(at: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: APP_TIMEZONE, hour: "numeric", hourCycle: "h23" }).format(at));
}
