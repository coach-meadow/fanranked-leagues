/**
 * The request clock. A sample league is
 * frozen at a date that sells its format, so every read that asks "what time
 * is it" inside a viewer's request must get that instant instead of the wall
 * clock: today's games, the day view, week lock, waiver run, key dates, the
 * live rail, the trade deadline.
 *
 * `clockNow()` is `Date.now()` unless the request runs inside
 * `runWithClock(ms, fn)`, which the sample gate wraps around a viewer's
 * request. Jobs, scripts and the commissioner's own requests never run inside
 * it, so they keep the real clock. Cache TTLs keep `Date.now()` on purpose.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { etDate, etWallMs, shiftIsoDay } from "../../shared/hosted/etTime";

/**
 * `asOf`: a demo league's clock (server/hosted/demo, Nov 9 2026). The prod stat ledger and schedule mirror already
 * hold the whole 2026 season, so inside it what the clock has not reached must not show: ledger reads stop at the
 * last day that has counted (asOfStatsThrough) and the schedule reads a game's status from the clock
 * (scheduleStatusAsOf). A sample league's frozen clock and the replay's never set it, so they read as before.
 */
interface ClockContext { ms: number; asOf: boolean }

const store = new AsyncLocalStorage<ClockContext>();

export function clockNow(): number {
  return store.getStore()?.ms ?? Date.now();
}

/**
 * Run fn with clockNow() at ms. A nested call keeps the outer call's asOf unless it names its own, so an engine step
 * that pins its own instant inside a demo advance still reads the demo's cut.
 */
export function runWithClock<T>(ms: number, fn: () => T, opts: { asOf?: boolean } = {}): T {
  return store.run({ ms, asOf: opts.asOf ?? store.getStore()?.asOf ?? false }, fn);
}

/** True inside any runWithClock (a demo league's clock, a sample's frozen day, an engine step pinned to an instant). */
export function onRequestClock(): boolean {
  return store.getStore() != null;
}

/** The clock's instant when it is a demo league's (runWithClock asOf), else null. */
export function asOfClockMs(): number | null {
  const c = store.getStore();
  return c?.asOf ? c.ms : null;
}

/**
 * A day's games count at 02:30 Eastern the next day (the nightly finalize, the replay's and the demo advance's night
 * step), so at an instant the last day that has counted is the Eastern day 2.5 hours earlier, less one.
 */
export const NIGHT_COUNTS_AFTER_MS = 150 * 60_000;
export const lastCountedDay = (ms: number): string => shiftIsoDay(etDate(ms - NIGHT_COUNTS_AFTER_MS), -1);

/** Inside a demo league's clock: the last game day whose stats count. Null everywhere else (no cut). */
export function asOfStatsThrough(): string | null {
  const ms = asOfClockMs();
  return ms == null ? null : lastCountedDay(ms);
}

/**
 * A schedule row's status as a demo league's clock sees it: the stored status once its day has counted, "In Progress"
 * from first pitch, else "Scheduled". Outside a demo clock the stored status, unchanged.
 */
export function scheduleStatusAsOf(row: { gameDate: unknown; startUtc?: unknown; status: string }): string {
  const ms = asOfClockMs();
  if (ms == null) return row.status;
  const day = row.gameDate instanceof Date ? row.gameDate.toISOString().slice(0, 10) : String(row.gameDate ?? "").slice(0, 10);
  if (day && day <= lastCountedDay(ms)) return row.status;
  const start = row.startUtc == null ? NaN : new Date(row.startUtc as string | number | Date).getTime();
  return Number.isFinite(start) && start <= ms ? "In Progress" : "Scheduled";
}

/** The frozen instant for a sample league, from settings.sample.today (ISO day) and settings.sample.time ("HH:MM" Eastern, default 18:30). */
export function frozenMsFor(settings: any): number | null {
  const day = settings?.sample?.today;
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const time = typeof settings?.sample?.time === "string" && /^\d{2}:\d{2}$/.test(settings.sample.time) ? settings.sample.time : "18:30";
  // Eastern wall time through the daylight-time changes (etTime owns the offset; a month guess was an hour off in March).
  const ms = etWallMs(day, time);
  return Number.isFinite(ms) ? ms : null;
}
