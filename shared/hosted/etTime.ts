/**
 * One clock for the league (hardening plan 0.7). Game dates run on US/Eastern:
 * a 9 pm PT game on the 16th is the 16th's slate, and a day rolls over at
 * midnight Eastern, not at midnight UTC and not at a fixed four hours behind
 * it. Client and server both read "today" from here.
 */

import { dateText } from "../textFormat";

/** The league clock's zone. Every hosted-league time reads in it unless a draft picks its own zone. */
export const ET_ZONE = "America/New_York";

// Kept, not built per call: every read of the league clock and every date in a table goes through one of these.
let etClock: Intl.DateTimeFormat | undefined;

function etParts(ms: number): { year: string; month: string; day: string; hour: number } {
  etClock ??= new Intl.DateTimeFormat("en-CA", { timeZone: ET_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const parts = etClock.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), hour: Number(get("hour")) % 24 };
}

/**
 * The Eastern calendar date for an instant, as YYYY-MM-DD, shifted by whole calendar days if asked. The shift moves the
 * date, not the instant: a daylight-time Sunday is 23 or 25 hours, so a 24-hour step could skip or repeat a day.
 */
export function etDate(nowMs: number = Date.now(), offsetDays = 0): string {
  const p = etParts(nowMs);
  const iso = `${p.year}-${p.month}-${p.day}`;
  return offsetDays ? shiftIsoDay(iso, offsetDays) : iso;
}

/** Today in Eastern time. */
export const etToday = (offsetDays = 0): string => etDate(Date.now(), offsetDays);

/** The Eastern hour (0 to 23) of an instant. */
export function etHour(nowMs: number = Date.now()): number {
  return etParts(nowMs).hour;
}

/** An ISO date moved by whole days, independent of zones. */
export function shiftIsoDay(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from one ISO day to another, the count every "in N days" line uses. Negative when `to` has passed. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** The days a span of ISO dates covers, both ends counted: Monday to Sunday is 7. */
export const daysInSpan = (startsOn: string, endsOn: string): number => daysBetween(startsOn, endsOn) + 1;

/** An ISO date's JavaScript weekday number, 0 = Sunday, independent of zones. */
export const isoWeekday = (iso: string): number => new Date(`${iso}T12:00:00Z`).getUTCDay();

/** An ISO date (or date-time) moved by whole years; Feb 29 lands on Feb 28 in a common year. */
export function shiftIsoYears(iso: string, years: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!m || !years) return iso;
  const y = Number(m[1]) + years;
  const last = new Date(Date.UTC(y, Number(m[2]), 0)).getUTCDate();
  return `${String(y).padStart(4, "0")}-${m[2]}-${String(Math.min(Number(m[3]), last)).padStart(2, "0")}${iso.slice(10)}`;
}

/** Midnight Eastern at the start of an ISO date, as epoch ms, right through daylight-time changes. */
export function etMidnightMs(iso: string): number {
  for (const off of [4, 5]) {
    const ms = Date.parse(`${iso}T0${off}:00:00Z`);
    if (etDate(ms) === iso && etDate(ms - 1) !== iso) return ms;
  }
  // Never reached for a valid date; fall back to the daylight-time offset.
  return Date.parse(`${iso}T04:00:00Z`);
}

/**
 * The last second of an ISO date on the league clock (23:59:59 Eastern), as epoch ms, in daylight or standard time.
 * A deadline "on" a day stays open through this instant: the keeper deadline, for one.
 */
export function etEndOfDayMs(iso: string): number {
  return etMidnightMs(shiftIsoDay(String(iso).slice(0, 10), 1)) - 1000;
}

/** "2027-03-07" at "19:00" Eastern, as epoch ms, in daylight or standard time. NaN when either does not parse. */
export function etWallMs(iso: string, hhmm: string): number {
  const at = zonedLocalToIso(`${String(iso).slice(0, 10)}T${hhmm}`, ET_ZONE);
  return at ? Date.parse(at) : NaN;
}

const isoDayText = dateText("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const isoDayYearText = dateText("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const isoMonthDayText = dateText("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const isoDateText = dateText("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const isoWeekdayText = dateText("en-US", { weekday: "short", timeZone: "UTC" });
const etDateText = dateText("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: ET_ZONE });
const etWeekdayText = dateText("en-US", { weekday: "short", timeZone: ET_ZONE });

/** An ISO date in the shell's words: "Mon, Sep 7", or with its year, "Thu, Mar 25, 2027". The input itself when it does not parse. */
export function fmtIsoDay(iso: string, withYear = false): string {
  const d = String(iso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return String(iso ?? "");
  return (withYear ? isoDayYearText : isoDayText)(new Date(`${d}T12:00:00Z`));
}

/** An ISO date as month and day, "Sep 7", read at noon UTC so no zone moves the day. The input itself when it does not parse. */
export function fmtIsoMonthDay(iso: string): string {
  const d = String(iso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return String(iso ?? "");
  return isoMonthDayText(new Date(`${d}T12:00:00Z`));
}

/** An ISO date with its year and no weekday, "Sep 7, 2026". The input itself when it does not parse. */
export function fmtIsoDate(iso: string): string {
  const d = String(iso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return String(iso ?? "");
  return isoDateText(new Date(`${d}T12:00:00Z`));
}

/** An ISO date's short weekday, "Mon". The input itself when it does not parse. */
export function fmtIsoWeekday(iso: string): string {
  const d = String(iso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return String(iso ?? "");
  return isoWeekdayText(new Date(`${d}T12:00:00Z`));
}

/** Two ISO dates as a span: "Sep 6 to 26" inside one month, "Sep 28 to Oct 4" across two. */
export function fmtDaySpan(a: string, b: string): string {
  const ok = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? "").slice(0, 10));
  if (ok(a) && ok(b) && a.slice(0, 7) === b.slice(0, 7)) return `${fmtIsoMonthDay(a)} to ${Number(b.slice(8, 10))}`;
  return `${fmtIsoMonthDay(a)} to ${fmtIsoMonthDay(b)}`;
}

/** Day names by JavaScript weekday number, 0 = Sunday. */
export const DAY_NAMES: readonly string[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Short day names by JavaScript weekday number, 0 = Sun. */
export const DAY_SHORT: readonly string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The time zones a draft can run in, Eastern first: [IANA zone, name]. */
export const TIME_ZONES: [zone: string, label: string][] = [
  [ET_ZONE, "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"], ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"], ["America/Anchorage", "Alaska"], ["Pacific/Honolulu", "Hawaii"], ["UTC", "UTC"],
];
/** A zone's name from TIME_ZONES: "Pacific". A missing or unknown zone reads as Eastern, the league clock. */
export const timeZoneLabel = (tz?: string | null): string => TIME_ZONES.find(([k]) => k === (tz ?? ET_ZONE))?.[1] ?? "Eastern";

/** One wall clock per zone read. A zone can come from a saved setting, so the map is emptied before it grows past the real ones in use. */
const ZONE_CLOCKS = new Map<string, Intl.DateTimeFormat>();
/** Throws when the runtime does not know the zone. */
function zoneClock(tz: string): Intl.DateTimeFormat {
  let clock = ZONE_CLOCKS.get(tz);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (ZONE_CLOCKS.size >= 50) ZONE_CLOCKS.clear();
    ZONE_CLOCKS.set(tz, clock);
  }
  return clock;
}

/** A zone a draft can read its times in: the zone itself when the runtime knows it, else Eastern. Pure. */
export const zoneOf = (tz: string | null | undefined) => {
  if (!tz) return ET_ZONE;
  try { zoneClock(tz); return tz; } catch { return ET_ZONE; }
};

/** A zone's offset from UTC at an instant, in ms (Los Angeles in September: -7h). */
function zoneOffsetMs(ms: number, tz: string): number {
  const p = Object.fromEntries(zoneClock(tz)
    .formatToParts(new Date(ms)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** "2026-09-28T19:00" read as wall time in the zone, to an ISO instant. Null when it does not parse. Pure. */
export function zonedLocalToIso(local: string, tz: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const zone = zoneOf(tz);
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // Two passes settle the offset across a daylight change.
  let ms = guess - zoneOffsetMs(guess, zone);
  ms = guess - zoneOffsetMs(ms, zone);
  return new Date(ms).toISOString();
}

/** An instant as the zone's wall time for a datetime-local input: "2026-09-28T19:00". Pure. */
export function isoToZonedLocal(iso: string | null | undefined, tz: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return "";
  const local = new Date(ms + zoneOffsetMs(ms, zoneOf(tz)));
  return local.toISOString().slice(0, 16);
}

/**
 * A draft plan moved to another zone, keeping the wall time typed: a 7:00 PM Eastern start becomes a
 * 7:00 PM Pacific one, the way the Change time form reads its typed time in the zone picked. Pure.
 */
export function withDraftZone<T extends { startsAt: string | null; timezone?: string }>(plan: T, zone: string): T {
  return { ...plan, timezone: zone, startsAt: plan.startsAt ? zonedLocalToIso(isoToZonedLocal(plan.startsAt, plan.timezone ?? ET_ZONE), zone) : null };
}

/** "23:00" to 1380; null when it does not parse. Pure. */
export function hhmmToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!m) return null;
  const h = Number(m[1]), mm = Number(m[2]);
  return h >= 0 && h < 24 && mm >= 0 && mm < 60 ? h * 60 + mm : null;
}

/** 1380 to "23:00" for a time input. Pure. */
export const minutesToHhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Minutes of the day as a clock: 0 is "12:00 AM", 180 "3:00 AM", 720 "12:00 PM". */
export function fmtClock(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h}:${String(minutes % 60).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}

/** An "HH:MM" time as a clock, "03:00" to "3:00 AM". The input itself when it does not parse. */
export const fmtHhmm = (hhmm: string): string => {
  const m = hhmmToMinutes(hhmm);
  return m == null ? hhmm : fmtClock(m);
};

/**
 * A moment in a named zone, with the zone's short name: "Sat, Mar 13, 7:00 PM CST", or with the year "Sat, Mar 13, 2027, 7:00 PM CST". A draft's start in the zone the commissioner set it in.
 */
export const fmtWhenInZone = (d: Date, tz: string, opts: { year?: boolean } = {}): string =>
  d.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", ...(opts.year ? { year: "numeric" as const } : {}), hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** A count of hours, "1 hour", "8 hours", "1.5 hours": review windows, pick clocks and offer expiry all say it this way. */
export const hoursText = (n: number): string => `${n} hour${n === 1 ? "" : "s"}`;
/** A span of hours as a reader says it: "2 days", "1 day", "36 hours". */
export const spanText = (h: number): string => (h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : hoursText(h));

/** A clock time on the league's clock (hardening plan 2.2): waiver runs read in Eastern and say so, "Sun 7:30 PM ET". */
export const fmtWhenEt = (at: string | number | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { weekday: "short", hour: "numeric", minute: "2-digit" }): string =>
  at != null && at !== "" ? `${new Date(at).toLocaleString("en-US", { ...opts, timeZone: ET_ZONE })} ET` : "";

/**
 * A draft's start on the league's clock, with its year: "Sat, Mar 20, 2027, 7:00 PM ET". The one format
 * for a draft start in the wizard's Review, the league chat line and the setup checklist. Empty for a missing time.
 */
export const fmtDraftStartEt = (at: string | number | Date | null | undefined): string =>
  fmtWhenEt(at, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** The Eastern date of an instant with its year, "Nov 7, 2027". */
export const fmtEtDate = (at: string | Date): string =>
  etDateText(new Date(at));

/** The Eastern weekday of an instant, "Sun". Empty for a missing time. */
export const etWeekday = (at: string | number | Date | null | undefined): string =>
  at != null && at !== "" ? etWeekdayText(new Date(at)) : "";
