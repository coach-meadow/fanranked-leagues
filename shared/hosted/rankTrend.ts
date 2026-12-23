/**
 * The League tab's Rank Trend (nightly standings snapshots, server/hosted/fun/snapshots.ts `rankTrend`): each team's
 * standings rank day by day over the last 30 days, where it stands now, and how far it moved over the last week. Pure;
 * the website's Trend list (client LeagueStrip.tsx) and the app's GET /leagues/:id/rank-trend both read it from here.
 */

/** Fewer snapshot days than this and there is no trend to draw. */
export const RANK_TREND_MIN_DAYS = 2;
/** The move compares today's rank with the rank this many snapshots back (a week of nightly snapshots). */
const WEEK_BACK = 7;

export interface RankTrendRow {
  id: string;
  name: string;
  /** One rank per snapshot date, oldest first; null where the team had no snapshot that day. */
  ranks: (number | null)[];
  /** The latest rank on record, or null with none. */
  last: number | null;
  /** Places moved up since a week ago (negative: down), or null without both ranks. */
  delta: number | null;
}

/** Every team's row, best current rank first; a team with no rank yet goes last. */
export function rankTrendRows(franchises: readonly { id: string; name: string }[], series: Record<string, (number | null)[]>): RankTrendRow[] {
  return franchises.map((f) => {
    const r = series[f.id] ?? [];
    const last = [...r].reverse().find((v) => v != null) ?? null;
    const weekAgo = r.length > WEEK_BACK ? r[r.length - WEEK_BACK - 1] : r[0];
    return { id: f.id, name: f.name, ranks: r, last, delta: last != null && weekAgo != null ? weekAgo - last : null };
  }).sort((a, b) => (a.last ?? 999) - (b.last ?? 999));
}
