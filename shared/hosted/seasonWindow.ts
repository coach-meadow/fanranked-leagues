/**
 * League scoring window. The days a season-mode league's stats count: Opening Day through Season
 * Ends from settings.calendar (or the last scored day, seasonModeFor().finalDay, when playoff weeks run past
 * it), plus last season's days after a rollover. Outside them a player's box score does
 * nothing for the league. One place for every screen and rule that asks "does today score?". Pure; shared by
 * server and client.
 */
import { scoringWindows, inWindows, clampToWindows, lastScoredOn, type DayWindow } from "./calendar";

export type { DayWindow };
type LeagueLike = { seasonYear: number | string; settings?: any };
/** `finalDay`: the league's last scored day (seasonModeFor().finalDay), so a championship week past Season Ends still scores. */
type WindowOpts = { finalDay?: string | null };

/** Every scored window for the league, oldest first. The last one is the current season's. */
export function leagueScoringWindows(league: LeagueLike, opts: WindowOpts = {}): DayWindow[] {
  const s = league.settings ?? {};
  return scoringWindows(s.calendar, Number(league.seasonYear), s.history?.lastRollover?.season ?? null, opts.finalDay ?? null);
}

/** The current season's window: Opening Day through Season Ends. */
export function leagueScoringWindow(league: LeagueLike, opts: WindowOpts = {}): DayWindow {
  const w = leagueScoringWindows(league, opts);
  return w[w.length - 1];
}

/** Whether stats count for the league on `date` (ISO day). */
export function isInScoringWindow(league: LeagueLike, date: string, opts: WindowOpts = {}): boolean {
  return inWindows(date, leagueScoringWindows(league, opts));
}

/** A stat range cut to the league's scored days, or null when it misses them all. */
export function clampToScoringWindow(league: LeagueLike, from: string, to: string, opts: WindowOpts = {}): DayWindow | null {
  return clampToWindows(from, to, leagueScoringWindows(league, opts));
}

/** The last scored day on or before `date`, or null. */
export function lastScoredDay(league: LeagueLike, date: string, opts: WindowOpts = {}): string | null {
  return lastScoredOn(date, leagueScoringWindows(league, opts));
}
