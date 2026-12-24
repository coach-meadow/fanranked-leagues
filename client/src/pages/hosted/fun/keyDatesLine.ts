/**
 * Where the Rules tab's Key Dates timeline puts everything: the season to scale, a dot
 * per date, and labels above and below the line that never sit on each other. Drawing sums only; the dates are the
 * calendar's own (shared/hosted/calendar.ts).
 */
import { daysAwayText, type KeyDate } from "@shared/hosted/calendar";
import { fmtIsoDay } from "@shared/hosted/etTime";

export const LINE_W = 1130;
const EDGE = 40, GAP = 14, LANE = 42;

export interface LineLabel { key: string; x: number; /** Where the words center, pulled in from the card's edges. */ textX: number; up: boolean; /** 0 is the row nearest the line. */ lane: number; label: string; when: string; past: boolean }
export interface KeyDatesLine { height: number; /** The line's own y. */ y: number; todayX: number | null; labels: LineLabel[]; /** Opening day to today, and the playoffs; null when not drawn. */ played: [number, number] | null; playoffs: [number, number] | null }

const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) / 86_400_000;
/** A label's width at the drawing's 13px and 12px type, near enough to keep two apart. */
const widthOf = (label: string, when: string) => Math.max(label.length * 7.4, when.length * 6.4);

export function keyDatesLine(dates: readonly KeyDate[], today: string): KeyDatesLine {
  const all = dates.map((d) => day(d.date));
  const now = day(today);
  const lo = Math.min(...all), hi = Math.max(...all);
  // A today far outside the season's dates would squeeze them to one end, so it is drawn only near them.
  const near = now >= lo - 45 && now <= hi + 45;
  const from = Math.min(lo, near ? now : lo), to = Math.max(hi, near ? now : hi);
  const room = Math.max(6, (to - from) * 0.06);
  const x = (d: number) => EDGE + ((d - from + room) / (to - from + room * 2)) * (LINE_W - EDGE * 2);
  const todayX = near ? x(now) : null;

  // Each side keeps rows of labels already placed. "Today" sits in the row nearest the line, above it, so no date shares it.
  // A label past that row is tied to its dot by a line, which must not run through the words of the rows between.
  const taken: { up: boolean; lane: number; a: number; b: number }[] = todayX == null ? [] : [{ up: true, lane: 0, a: todayX - 20, b: todayX + 20 }];
  const ties: { up: boolean; lane: number; x: number }[] = [];
  let up = true;
  const labels = dates.map((d, i): LineLabel => {
    const when = `${fmtIsoDay(d.date)}, ${daysAwayText(d.daysAway)}`;
    const w = widthOf(d.label, when) / 2;
    const at = x(all[i]);
    // Dates to come right after this one need their lines past it, so its words end at its dot instead of straddling it.
    const crowded = all.some((d2, j) => j > i + 1 && x(d2) < at + w + 4);
    const spots = (crowded ? [-(w - 8), 0] : [0, -(w - 8), w - 8]).map((by) => Math.min(LINE_W - w - 2, Math.max(w + 2, at + by)));
    let lane = 0, side = up, textX = spots[0];
    // Rows from the line outward, a side at a time. Dates on one day can leave no clear row; then a free one will do.
    const find = (mustClear: boolean): boolean => {
      for (let n = 0; n < (mustClear ? 8 : 26); n++) {
        side = n % 2 ? !up : up;
        lane = Math.floor(n / 2);
        for (textX of spots) {
          const a = textX - w, b = textX + w;
          if (taken.some((t) => t.up === side && t.lane === lane && t.a < b + GAP && t.b > a - GAP)) continue;
          if (!mustClear || (!ties.some((t) => t.up === side && t.lane > lane && t.x > a - 4 && t.x < b + 4) && !taken.some((t) => t.up === side && t.lane < lane && t.a - 4 < at && t.b + 4 > at))) return true;
        }
      }
      return false;
    };
    if (!find(true)) find(false);
    taken.push({ up: side, lane, a: textX - w, b: textX + w });
    if (lane > 0) ties.push({ up: side, lane, x: at });
    up = !side;
    return { key: d.key, x: at, textX, up: side, lane, label: d.label, when, past: d.past };
  });
  const rows = (side: boolean) => labels.reduce((n, l) => (l.up === side ? Math.max(n, l.lane + 1) : n), 1);
  const y = rows(true) * LANE + 30;
  const at = (key: string) => { const i = dates.findIndex((d) => d.key === key); return i < 0 ? null : all[i]; };
  const opens = at("openingDay"), starts = at("playoffsStart"), ends = at("seasonEnd");
  const playedTo = Math.min(now, ends ?? hi);
  return {
    height: y + rows(false) * LANE + 26, y, todayX, labels,
    played: opens != null && playedTo > opens ? [x(opens), x(playedTo)] : null,
    playoffs: starts != null && ends != null && ends > starts ? [x(starts), x(ends)] : null,
  };
}

/** The two baselines of a label, name then date. */
export const labelY = (l: LineLabel, line: KeyDatesLine): [number, number] => {
  const first = l.up ? line.y - 52 - l.lane * LANE : line.y + 34 + l.lane * LANE;
  return [first, first + 17];
};
