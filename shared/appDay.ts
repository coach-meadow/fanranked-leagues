/**
 * The app's day: FanRanked dates everything in America/Los_Angeles (PST/PDT). Pure (Intl only), so the client and
 * shared copy can use it too; server/lib/timezone.ts re-exports these and adds the server-only helpers.
 */
export const APP_TIMEZONE = "America/Los_Angeles";

let dayFormat: Intl.DateTimeFormat | undefined;

/** The calendar date (YYYY-MM-DD) of `at` in the app timezone. */
export function appDateString(at: Date = new Date()): string {
  // Kept, not built per call: loops over dated rows and every page title read the day here.
  dayFormat ??= new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return dayFormat.format(at);
}

/** "As of Nov 22, 3:10 PM" for a build or read time (ISO), in the app timezone; null when there is none. The league
 *  look's screen heads print it (Projected Categories, League Projections). */
export function appAsOfText(iso: string | null | undefined): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  return `As of ${new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: APP_TIMEZONE })}`;
}
