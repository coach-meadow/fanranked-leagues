/**
 * The desktop Team tab's Schedule view: the
 * seven days after the date, one column a day. Opponents shows home (vs) or road (@), the opponent and, for a hitter,
 * the probable starter he faces with that starter's hand; a starting pitcher's own starts are outlined. Matchup
 * Ratings shows the same days rated 1 to 10 from Frank's streamers (the hitter and pitcher Stream Scores, 50 an
 * average day, so a 5.0 is an average matchup). Games and Avg close the row; the Total row counts the starters
 * playing each day.
 *
 * The server reads the schedule, the probables and the boards (server/hosted/fun/teamViewSchedule.ts); this owns the
 * days, the rating scale and how a row's days add up. Pure.
 */
import type { ViewCells } from "./teamViewCells";

export type ScheduleOpt = "opp" | "rate";
export const SCHEDULE_OPTS: readonly ScheduleOpt[] = ["opp", "rate"];
export const SCHEDULE_LABEL: Record<ScheduleOpt, string> = { opp: "Opponents", rate: "Matchup Ratings" };
export const parseScheduleOpt = (v: unknown): ScheduleOpt => (v === "rate" ? "rate" : "opp");

export const SCHEDULE_DAYS = 7;
/** The day columns' keys, D1 (the day after the date) through D7, then Games and Avg. */
export const dayKey = (i: number) => `D${i + 1}`;
export const SCHEDULE_GAMES = "GMS", SCHEDULE_AVG = "AVGR";

/** The seven days after the date (YYYY-MM-DD). */
export function scheduleDays(date: string): string[] {
  const t = Date.parse(`${date}T12:00:00Z`);
  return Array.from({ length: SCHEDULE_DAYS }, (_, i) => new Date(t + (i + 1) * 86400_000).toISOString().slice(0, 10));
}

/** A Stream Score (50 = an average day) on the 1-to-10 scale, to the tenth. */
export function matchupRating(score: number | null | undefined): number | null {
  if (score == null || !Number.isFinite(score)) return null;
  return Math.round(Math.min(10, Math.max(1, score / 10)) * 10) / 10;
}

/** "Reid Detmers" -> "R. Detmers"; a one-word name stays as it is. */
export function shortName(full: string | null | undefined): string | null {
  if (!full) return null;
  const parts = full.trim().split(/\s+/);
  return parts.length < 2 ? parts[0] : `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
}

/** One game on a row's day. */
export interface SchedGame {
  opp: string;
  home: boolean;
  /** A hitter's game: the probable starter he faces ("R. Detmers") and that starter's hand. */
  sp?: string | null;
  hand?: "L" | "R" | null;
  /** A pitcher's game: he is the probable starter. */
  starts?: boolean;
  /** A starting pitcher's day he does not start: shown muted, never rated. */
  dim?: boolean;
  /** Matchup Ratings: 1 to 10, null when Frank has no rating for it. */
  r?: number | null;
}

/** A row's day: its games, or the word for a day without one ("Off", or "IL" while he is on the injured list). */
export type SchedDay = SchedGame[] | "Off" | "IL";

/**
 * A row's cells: each day, then Games (a starter's starts as "2 GS", else every game) and Avg (the mean rating over
 * the games that count: a starter's starts, everyone else's games).
 */
export function scheduleCells(days: readonly SchedDay[], opts: { starter: boolean }): ViewCells {
  const out: ViewCells = {};
  days.forEach((d, i) => { out[dayKey(i)] = d; });
  const games = days.flatMap((d) => (Array.isArray(d) ? d : []));
  const counted = opts.starter ? games.filter((g) => g.starts) : games;
  out[SCHEDULE_GAMES] = games.length ? (opts.starter ? `${counted.length} GS` : games.length) : null;
  const rated = counted.map((g) => g.r).filter((r): r is number => typeof r === "number");
  out[SCHEDULE_AVG] = rated.length ? Math.round((rated.reduce((a, r) => a + r, 0) / rated.length) * 10) / 10 : null;
  return out;
}

/** Whether a row plays that day: a starter only on a day he starts. */
export const playsOn = (d: SchedDay | undefined, starter: boolean) => Array.isArray(d) && d.length > 0 && (!starter || d.some((g) => g.starts));

/** The games the starters have in the seven days, every one (the table head's "60 starter games"). */
export function starterGames(rows: readonly { days: readonly SchedDay[] }[]): number {
  return rows.reduce((a, r) => a + r.days.reduce((n, d) => n + (Array.isArray(d) ? d.length : 0), 0), 0);
}

/** The Total row: how many of the starters play each day. */
export function startersPlaying(rows: readonly { days: readonly SchedDay[]; starter: boolean }[]): ViewCells {
  const out: ViewCells = {};
  for (let i = 0; i < SCHEDULE_DAYS; i++) out[dayKey(i)] = rows.filter((r) => playsOn(r.days[i], r.starter)).length;
  return out;
}
