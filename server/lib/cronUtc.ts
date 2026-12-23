/**
 * Every cron expression in this app is written in UTC, but node-cron defaults
 * to the SERVER-LOCAL clock — and the prod box runs America/Los_Angeles,
 * which silently shifted every job +7h (the streamer freeze meant for
 * 6:05 AM PT fired at 1:05 PM PT, letting the live board drift half the day
 * before the day's picks locked). Spread this into every cron.schedule()
 * options object so the expressions mean what their comments say regardless
 * of the host clock.
 */
export const CRON_UTC = { timezone: "Etc/UTC" } as const;
