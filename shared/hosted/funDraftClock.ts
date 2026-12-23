/**"snake draft only. Pick length can be
 * customized and allow sleep times where the clock freezes." Pure helpers shared by the schedule form,
 * the create and reschedule routes, and the Draft tab line.
 *
 * - Snake only: no auction, no linear order, no third-round reversal.
 * - The pick clock is any length from 15 seconds to 48 hours. Up to 15 minutes runs as a live draft,
 *   longer runs as a slow draft (the existing draft modes and their clock bounds).
 * - The sleep window reuses hosted_drafts.pause_start_minutes / pause_end_minutes in the draft's time
 *   zone. computePickDeadline already skips frozen minutes, so a pick due inside the window waits.
 */

import { ET_ZONE, fmtClock, hoursText } from "./etTime";
import { isFootballKind } from "./funRules";

export const FUN_CLOCK_MIN_SECONDS = 15;
export const FUN_CLOCK_MAX_SECONDS = 48 * 3600;
/** The live/slow line: the existing live clock tops out at 15 minutes. */
export const LIVE_CLOCK_MAX_SECONDS = 15 * 60;
/** The same limits in the units the setup boxes take: minutes per pick on a live clock, hours per pick on a slow one. */
export const LIVE_CLOCK_MAX_MINUTES = LIVE_CLOCK_MAX_SECONDS / 60;
export const PICK_CLOCK_MAX_HOURS = FUN_CLOCK_MAX_SECONDS / 3600;

/** The finest step of a live clock typed in minutes: a quarter minute, so 1.5 is 90 seconds. */
export const LIVE_CLOCK_STEP_MINUTES = 0.25;
/** A live pick clock typed in minutes ("1.5") as whole seconds; null when it is not a positive number. Pure. */
export function liveClockSeconds(minutes: unknown): number | null {
  const m = Number(minutes);
  return minutes !== "" && minutes != null && Number.isFinite(m) && m > 0 ? Math.round(m * 60) : null;
}
/** A slow pick clock typed in hours as whole seconds; null when it is not a positive number. Pure. */
export function slowClockSeconds(hours: unknown): number | null {
  const h = Number(hours);
  return hours !== "" && hours != null && Number.isFinite(h) && h > 0 ? Math.round(h * 3600) : null;
}
/** Seconds as the live clock's minutes box shows them, to the quarter minute and inside the live bounds: 90 is "1.5", 120 is "2". Pure. */
export function liveClockMinutesText(seconds: number): string {
  const step = LIVE_CLOCK_STEP_MINUTES * 60;
  const s = Math.min(LIVE_CLOCK_MAX_SECONDS, Math.max(FUN_CLOCK_MIN_SECONDS, Math.round(Number(seconds) / step) * step));
  return String(s / 60);
}
/** Seconds as the slow clock's hours box shows them, whole hours inside the slow bounds. Pure. */
export function slowClockHoursText(seconds: number): string {
  return String(Math.min(PICK_CLOCK_MAX_HOURS, Math.max(1, Math.round(Number(seconds) / 3600))));
}

/** Pick clock presets in seconds: 30s, 60s, 90s, 2 min. Anything else is custom. */
export const FUN_CLOCK_PRESETS = [30, 60, 90, 120] as const;

/** Default sleep window when a commissioner turns it on: 11:00 PM to 8:00 AM. */
export const DEFAULT_SLEEP = { start: 23 * 60, end: 8 * 60 } as const;

/** Live up to 15 minutes a pick, slow beyond. Pure. */
export const funDraftMode = (seconds: number): "live" | "slow" => (seconds <= LIVE_CLOCK_MAX_SECONDS ? "live" : "slow");

/**
 * A clock read from somewhere else (an imported league's draft settings) that is no shorter than the shortest clock a
 * draft here runs, in whole seconds; null for one that is missing or under it. A clock under the floor was not read
 * right, so it is treated as not said.
 */
export function clockAtFloorOrNull(seconds: unknown): number | null {
  const n = Number(seconds);
  return seconds != null && Number.isFinite(n) && n >= FUN_CLOCK_MIN_SECONDS ? Math.round(n) : null;
}

/** What every pick clock check says about a clock that is not a whole number of seconds. */
export const PICK_CLOCK_WHOLE = "The pick clock must be a whole number of seconds";

/** A whole number of seconds in range, else an error message. Pure. */
export function funClockProblem(seconds: unknown): string | null {
  const s = Number(seconds);
  if (!Number.isInteger(s)) return PICK_CLOCK_WHOLE;
  if (s < FUN_CLOCK_MIN_SECONDS || s > FUN_CLOCK_MAX_SECONDS) return "The pick clock must be between 15 seconds and 48 hours";
  return null;
}

/** "30-second pick clock", "2-minute pick clock", "90-second pick clock", "8-hour pick clock", "1.5-hour pick clock": the Pick Clock in words. Pure. */
export function pickClockLabel(seconds: number | null | undefined): string {
  const s = Number(seconds ?? 0);
  if (!s) return "";
  if (s < 120 || s % 60 !== 0) return s < 3600 ? `${s}-second pick clock` : `${Math.round((s / 3600) * 10) / 10}-hour pick clock`;
  if (s < 3600) return `${s / 60}-minute pick clock`;
  const h = Math.round((s / 3600) * 10) / 10;
  return `${h}-hour pick clock`;
}

/**
 * "8 hours", "90 seconds", "2 minutes", "150 seconds", "1.5 hours". Under an hour it says minutes only when they are
 * whole, as pickClockLabel does, so a 150 second clock never reads as 3 minutes (W006). Pure.
 */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 120 || (s < 3600 && s % 60 !== 0)) return `${s} second${s === 1 ? "" : "s"}`;
  if (s < 3600) { const m = s / 60; return `${m} minute${m === 1 ? "" : "s"}`; }
  const h = Math.round((s / 3600) * 10) / 10;
  return hoursText(h);
}

/**
 * Minutes of the day to "11:00 PM" or "8:30 AM": the site's one clock format, etTime's fmtClock. Pure.
 */
export function minutesLabel(min: number): string {
  return fmtClock(min);
}

/** "Clock sleeps 11:00 PM to 8:00 AM ET", or "" with no window. The zone abbreviation comes from the caller. Pure. */
export function sleepLabel(start: number | null | undefined, end: number | null | undefined, zone: string): string {
  if (start == null || end == null) return "";
  return `Clock sleeps ${minutesLabel(start)} to ${minutesLabel(end)}${zone ? ` ${zone}` : ""}`;
}

// ── Clock sleeps (#2334): is the window on now (moved from the website's LiveProRoom.tsx, Nov 15 2026, so the app's
// draft read says it in the same words) ──

/**
 * When now sits inside the draft's sleep window, the minute it wakes; else null. A window may cross midnight
 * (11:00 PM to 8:00 AM). Null ends mean no window. Pure.
 */
export function sleepingUntil(nowMs: number, start: number | null | undefined, end: number | null | undefined, timeZone: string | null | undefined): number | null {
  if (start == null || end == null || start === end) return null;
  let local: number;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || ET_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs));
    local = Number(parts.find((x) => x.type === "hour")?.value ?? 0) * 60 + Number(parts.find((x) => x.type === "minute")?.value ?? 0);
  } catch { return null; }
  const inside = start < end ? local >= start && local < end : local >= start || local < end;
  return inside ? end : null;
}

/** "PT" or "ET" for a zone, else "". */
export function zoneShort(timeZone: string | null | undefined, nowMs: number): string {
  try {
    const z = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || ET_ZONE, timeZoneName: "short" }).formatToParts(new Date(nowMs)).find((x) => x.type === "timeZoneName")?.value ?? "";
    return z.replace(/^([A-Z])[SD]T$/, "$1T");
  } catch { return ""; }
}

/** What a clock bar says while the draft's sleep window has its clock stopped: "Clock sleeps until 8:00 AM ET". Null while
 *  the clock runs, with no window, or unless the draft is under way. */
export function clockSleepsLine(nowMs: number, status: string | null | undefined, sleep: { start: number | null; end: number | null; timezone: string | null } | null | undefined): string | null {
  const wakes = status === "active" && sleep ? sleepingUntil(nowMs, sleep.start, sleep.end, sleep.timezone) : null;
  if (wakes == null) return null;
  const zone = zoneShort(sleep?.timezone, nowMs);
  return `Clock sleeps until ${minutesLabel(wakes)}${zone ? ` ${zone}` : ""}`;
}

/**
 * The instant the sleep window ends, while now sits inside it; else null. The first whole minute after now that is
 * outside the window, so a daylight saving change inside the window lands on the right side. Pure.
 */
export function sleepWakesAt(nowMs: number, start: number | null | undefined, end: number | null | undefined, timeZone: string | null | undefined): number | null {
  if (sleepingUntil(nowMs, start, end, timeZone) == null) return null;
  const MIN = 60_000;
  let t = nowMs - (nowMs % MIN);
  for (let i = 0; i <= 1440; i++) {
    t += MIN;
    if (sleepingUntil(t, start, end, timeZone) == null) return t;
  }
  return null;
}

/**
 * A sleep window from a request body: both ends null (off), or two minutes-of-day that leave the clock
 * at least 4 hours a day. Returns the window or an error message. Pure.
 */
export function parseSleepWindow(start: unknown, end: unknown): { start: number | null; end: number | null } | string {
  const blank = (v: unknown) => v == null || v === "";
  if (blank(start) && blank(end)) return { start: null, end: null };
  if (blank(start) || blank(end)) return "The sleep window needs a start and an end";
  const s = Number(start), e = Number(end);
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || s > 1439 || e < 0 || e > 1439) return "Sleep times must be minutes of the day, 0 to 1439";
  if (s === e) return "The sleep window needs a different start and end";
  const span = s < e ? e - s : 1440 - s + e;
  if (span >= 20 * 60) return "The clock needs at least 4 hours a day to run";
  return { start: s, end: e };
}

/** Fun-kind drafts are snake only: the error for anything else, or null. The message names the league's own format
 *. A football draft may also run linear or
 *  with a third-round reversal (football playoff spec R4), and is never an auction. Pure.
 */
export function funFormatProblem(body: { format?: unknown; options?: any; thirdRoundReversal?: unknown }, kind?: string | null): string | null {
  if (isFootballKind(kind)) {
    if (body.format != null && body.format !== "snake") return "Football Playoff Drafts are pick by pick. Auctions are not offered.";
    if (body.thirdRoundReversal === true && body.options?.order === "linear") return "A third-round reversal is for snake drafts. A linear draft keeps one order.";
    return null;
  }
  const who = kind === "long_ball" ? "Long Ball drafts" : "Playoff drafts";
  if (body.options?.equalRosters) return `${who} trade no picks, so every team already drafts the same number of players.`;
  if (body.options?.skipOnExpiry) return `${who} autopick when the clock runs out. Skipped picks are for dynasty, keeper and redraft leagues.`;
  if (body.options?.autopilotNever || body.options?.pickForAbsent) return `${who} keep the standard auto-draft rules. Those settings are for dynasty, keeper and redraft leagues.`;
  if (body.format != null && body.format !== "snake") return `${who} are snake drafts. Auctions are not offered.`;
  if (body.options?.order != null && body.options.order !== "snake") return `${who} are snake drafts. The order flips each round.`;
  if (body.thirdRoundReversal === true || body.options?.reversalRound != null) return `${who} use a plain snake, with no third-round reversal.`;
  return null;
}
