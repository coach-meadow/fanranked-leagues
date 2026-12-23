/**
 * Where each move sits on the Moves tab's timeline. Pure: dated moves and the height each row takes in, offsets out.
 *
 * The rules:
 *  - One scale: `pxPerDay` pixels a day between two dated moves, the same inside every season.
 *  - Never an overlap: a row starts no higher than the bottom of the row above it (at least `rowMin`), so moves days
 *    apart sit one row apart. A row whose content runs long (a trade's pieces wrapping) pushes the next one down, and
 *    the extra space comes out of the calendar gap below it.
 *  - A gap longer than `breakDays` (an offseason, a season with no moves, a long stretch inside one) is not drawn to
 *    scale: it is a short break on the line, `breakHeight` tall, labeled with the time that passed ("4 Months",
 *    "2 Years 7 Months").
 *  - A season starts with its header (the year): `headerHeight` above its first row, at least `seasonGap` below the
 *    row before it.
 *  - Light month ticks ("Jun") where a month starts inside a gap drawn to scale, kept clear of the rows' dates.
 *  - A move with no date (a synced draft pick) sits right under the row above it, off the calendar.
 */
import { daysBetween } from "./etTime";
import { plural } from "../words";

/** One move as the timeline takes it: its day (YYYY-MM-DD) or none, and the height its row's content takes (0 when
 *  not measured yet: `rowMin` stands in). */
export interface TimelineMove { date: string | null; height: number }

/** A season's moves, newest first, as the tab lists them (seasons newest first too). */
export interface TimelineSeason { season: number; moves: readonly TimelineMove[] }

/** The sizes the layout works in, for one width of the tab. */
export interface TimelineMetrics {
  /** Pixels a day between two dated moves. */
  pxPerDay: number;
  /** A gap longer than this many days is a break on the line, not drawn to scale. */
  breakDays: number;
  /** The least a row takes (one line of content). */
  rowMin: number;
  /** The season header's height (the year and its count line). */
  headerHeight: number;
  /** The least space between a row and the next season's header. */
  seasonGap: number;
  /** A break's height on the line. */
  breakHeight: number;
  /** A month tick sits at least this far below a row's top (clear of its ring and date). */
  tickAfter: number;
  /** ... and no lower than this far past the next row's top (negative: above it). */
  tickBefore: number;
  /** Whether a tick may sit beside a row's content (the desktop date column is free below the date); false keeps
   *  ticks to the space between rows (the phone, whose rows run the full width). */
  tickBesideRows: boolean;
}

/** One line a row (44px), the date column free for ticks. */
export const WIDE_TIMELINE: TimelineMetrics = {
  pxPerDay: 3, breakDays: 100, rowMin: 44, headerHeight: 52, seasonGap: 14, breakHeight: 44, tickAfter: 44, tickBefore: 2, tickBesideRows: true,
};
/** A phone, or a panel too narrow for the columns: two lines a row. */
export const NARROW_TIMELINE: TimelineMetrics = {
  pxPerDay: 3, breakDays: 100, rowMin: 60, headerHeight: 44, seasonGap: 0, breakHeight: 44, tickAfter: 0, tickBefore: -8, tickBesideRows: false,
};

export interface TimelineBreak { top: number; height: number; days: number; label: string }
export interface TimelineTick { top: number; label: string }
export interface TimelineLayout {
  /** Each season's header top, in order. */
  seasons: { season: number; top: number }[];
  /** Each row's top, season by season in order ([season index][move index]). */
  rows: number[][];
  breaks: TimelineBreak[];
  ticks: TimelineTick[];
  /** Where the line and the whole timeline end: the bottom of the last row. */
  height: number;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The time between two days in words, Title Case: "4 Months", "1 Year", "2 Years 7 Months"; under a month, weeks or
 *  days. Whole months: a month counts once its day of the month comes round. */
export function elapsedLabel(newer: string, older: string): string {
  const [ny, nm, nd] = newer.split("-").map(Number);
  const [oy, om, od] = older.split("-").map(Number);
  const months = (ny - oy) * 12 + (nm - om) - (nd < od ? 1 : 0);
  if (months <= 0) {
    const days = daysBetween(older, newer);
    return days >= 14 ? plural(Math.floor(days / 7), "Week") : plural(days, "Day");
  }
  const years = Math.floor(months / 12), rest = months % 12;
  return [years ? plural(years, "Year") : "", rest ? plural(rest, "Month") : ""].filter(Boolean).join(" ");
}

/** The first of each month after `older` up to `newer` (YYYY-MM-01), newest first. */
function monthStarts(newer: string, older: string): string[] {
  const out: string[] = [];
  let y = Number(newer.slice(0, 4)), m = Number(newer.slice(5, 7));
  for (;;) {
    const first = `${y}-${String(m).padStart(2, "0")}-01`;
    if (first <= older) break;
    if (first <= newer) out.push(first);
    if (--m === 0) { m = 12; y--; }
  }
  return out;
}

/** Every row's place on the timeline. */
export function layoutTimeline(seasons: readonly TimelineSeason[], m: TimelineMetrics): TimelineLayout {
  const out: TimelineLayout = { seasons: [], rows: [], breaks: [], ticks: [], height: 0 };
  // The row above (its top and its height) and the last dated row (the calendar's anchor).
  let prev: { top: number; height: number; season: number } | null = null;
  let anchor: { top: number; height: number; date: string; season: number } | null = null;
  for (const s of seasons) {
    const tops: number[] = [];
    out.rows.push(tops);
    if (!s.moves.length) continue;
    s.moves.forEach((mv, i) => {
      const height = Math.max(mv.height, m.rowMin);
      const opensSeason = i === 0;
      let top: number;
      if (!prev) {
        top = m.headerHeight;
      } else {
        const after = prev.top + prev.height;
        const earliest = after + (opensSeason ? m.seasonGap + m.headerHeight : 0);
        const days = mv.date && anchor ? daysBetween(mv.date, anchor.date) : null;
        if (days != null && anchor && days > m.breakDays) {
          out.breaks.push({ top: after, height: m.breakHeight, days, label: elapsedLabel(anchor.date, mv.date!) });
          top = after + m.breakHeight + (opensSeason ? m.headerHeight : 0);
        } else if (days != null && anchor) {
          top = Math.max(earliest, anchor.top + days * m.pxPerDay);
          // Month ticks inside one season's gap drawn to scale (a header sits in a gap between seasons).
          if (!opensSeason && days > 0) {
            const lo = anchor.top + Math.max(m.tickAfter, m.tickBesideRows ? 0 : anchor.height);
            const hi = top + m.tickBefore;
            for (const first of monthStarts(anchor.date, mv.date!)) {
              const y = Math.round(anchor.top + ((top - anchor.top) * daysBetween(first, anchor.date)) / days);
              if (y >= lo && y <= hi) out.ticks.push({ top: y, label: MONTH[Number(first.slice(5, 7)) - 1] });
            }
          }
        } else {
          top = earliest;
        }
      }
      if (opensSeason) out.seasons.push({ season: s.season, top: top - m.headerHeight });
      tops.push(top);
      prev = { top, height, season: s.season };
      if (mv.date) anchor = { top, height, date: mv.date, season: s.season };
    });
  }
  const last = prev as { top: number; height: number } | null;
  out.height = last ? last.top + last.height : 0;
  return out;
}
