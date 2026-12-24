/**
 * The Team Log's season calendar: a
 * player's run of LOG_DAY marks (team-day `log`, shared/hosted/lineupLog.ts) laid out as whole months, Sunday first,
 * with the words each mark carries. The website's Team Log and the app's team view (`view=log`) both read it. Pure.
 */
import { LOG_DAY, type LogDayMark } from "./lineupLog";

export interface CalendarDay { iso: string; day: number; mark: LogDayMark }
export interface CalendarMonth { year: number; month: number; /** Blank cells before the 1st (its weekday, Sunday 0). */ lead: number; days: CalendarDay[] }
/**
 * One whole month of a run that starts on `from`: its length, the blank cells before the 1st, and `offset`, the run's
 * index of the 1st (negative when the run starts later in the month). Day d of the month is the run's day offset + d - 1.
 */
export interface CalendarMonthFrame { year: number; month: number; lead: number; length: number; offset: number }

const pad = (n: number) => String(n).padStart(2, "0");
const DAY_MS = 86_400_000;

/** Every month a run of `length` days from `from` touches, each whole; empty with no days. */
export function logCalendarFrame(from: string, length: number): CalendarMonthFrame[] {
  if (!from || length <= 0) return [];
  const start = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)));
  const end = new Date(start + (length - 1) * DAY_MS);
  const out: CalendarMonthFrame[] = [];
  let year = Number(from.slice(0, 4)), month = Number(from.slice(5, 7));
  while (year < end.getUTCFullYear() || (year === end.getUTCFullYear() && month <= end.getUTCMonth() + 1)) {
    const first = Date.UTC(year, month - 1, 1);
    out.push({ year, month, lead: new Date(first).getUTCDay(), length: new Date(Date.UTC(year, month, 0)).getUTCDate(), offset: Math.round((first - start) / DAY_MS) });
    if (++month > 12) { month = 1; year++; }
  }
  return out;
}

/** Every month the run touches, each whole; a day before or after the run is not a scored day. */
export function logCalendarMonths(from: string, cal: string): CalendarMonth[] {
  return logCalendarFrame(from, cal.length).map((f) => {
    const days: CalendarDay[] = [];
    for (let d = 1; d <= f.length; d++) {
      const i = f.offset + d - 1;
      days.push({ iso: `${f.year}-${pad(f.month)}-${pad(d)}`, day: d, mark: i >= 0 && i < cal.length ? (cal[i] as LogDayMark) : LOG_DAY.none });
    }
    return { year: f.year, month: f.month, lead: f.lead, days };
  });
}

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A run that crosses New Year names each month's year. */
export const logCalendarMultiYear = (months: readonly { year: number }[]): boolean => months.length > 0 && months[0].year !== months[months.length - 1].year;

/** A month's heading: "June", "Jun" when `short`, with its year on a run across New Year ("December 2026"). */
export const logMonthLabel = (m: { year: number; month: number }, multiYear: boolean, short = false): string =>
  `${short ? MONTH[m.month - 1].slice(0, 3) : MONTH[m.month - 1]}${multiYear ? ` ${m.year}` : ""}`;

/** What a cell says when hovered ("played in your lineup"). */
export const LOG_DAY_TEXT: Record<LogDayMark, string> = {
  [LOG_DAY.lineup]: "played in your lineup",
  [LOG_DAY.bench]: "played on your bench",
  [LOG_DAY.idle]: "didn't play",
  [LOG_DAY.off]: "not on your team",
  [LOG_DAY.none]: "no league games",
};

/** The legend under the months, in its order: each mark a day can carry but a day with no league games. */
export const LOG_DAY_LEGEND: readonly { mark: LogDayMark; label: string }[] = [
  { mark: LOG_DAY.lineup, label: "In Lineup" },
  { mark: LOG_DAY.bench, label: "On Bench" },
  { mark: LOG_DAY.idle, label: "Didn't Play" },
  { mark: LOG_DAY.off, label: "Not on Team" },
];

/** The marks along a strip of `length` days from `from`: each month's first ("Apr"), or on a run too short for that each
 *  week's ("Jul 4"), each day's on a week. `at` is how far along, 0 to 1. */
export function logAxis(from: string, length: number): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  if (!Number.isFinite(start)) return out;
  for (let i = 0; i < length; i++) {
    const d = new Date(start + i * DAY_MS);
    const month = MONTH[d.getUTCMonth()].slice(0, 3);
    if (length > 45) { if (d.getUTCDate() === 1) out.push({ at: i / length, label: month }); }
    else if (length <= 7 || i % 7 === 0) out.push({ at: i / length, label: `${month} ${d.getUTCDate()}` });
  }
  return out;
}
