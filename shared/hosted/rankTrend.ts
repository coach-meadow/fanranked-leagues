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

/** The nightly standings as GET /fun/trend sends them, oldest day first. */
export interface StandingsTrend { dates: string[]; series: Record<string, (number | null)[]>; totals?: Record<string, (number | null)[]> }

const DAY_MS = 86_400_000;
const daysApart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
/** A gap longer than this between two stops is missing days, not a week. */
const LONGEST_WEEK = 10;

/**
 * The week ends to read the standings at: the newest day on record, then
 * the nearest day at least a week before it, and so on, up to `most` of them. Indexes into `dates`, oldest first.
 */
export function weekStops(dates: readonly string[], most = 4): number[] {
  if (!dates.length) return [];
  const out = [dates.length - 1];
  while (out.length < most) {
    const at = out[0];
    let i = at - 1;
    while (i >= 0 && daysApart(dates[i], dates[at]) < 7) i--;
    if (i < 0 || daysApart(dates[i], dates[at]) > LONGEST_WEEK) break;
    out.unshift(i);
  }
  return out;
}

export interface WeekRace {
  /** The day each week ended on, oldest first. */ dates: string[];
  /** Each team's season total at each of those days. */ totals: Record<string, (number | null)[]>;
  /** What each team added in each week after the first day: one shorter than `dates`. */ weeks: Record<string, (number | null)[]>;
  /** Everything each team added over those weeks. */ added: Record<string, number>;
  /** Places gained over the last week (negative: lost), or null without both ranks. */ moved: Record<string, number | null>;
  /** How far each team was behind that day's leader: 0 for the leader, negative for the rest. */ behind: Record<string, (number | null)[]>;
}

/** The last weeks of the standings from the nightly record. Fewer than two week ends leave nothing to compare. */
export function weekRace(t: StandingsTrend | null | undefined, most = 4): WeekRace {
  const stops = weekStops(t?.dates ?? [], most);
  const ids = Object.keys(t?.series ?? {});
  const cents = (n: number) => Math.round(n * 100) / 100;
  const totals = Object.fromEntries(ids.map((id) => [id, stops.map((i) => t?.totals?.[id]?.[i] ?? null)]));
  const top = stops.map((_, k) => Math.max(...ids.map((id) => totals[id][k] ?? -Infinity)));
  const last = stops[stops.length - 1], before = stops[stops.length - 2];
  const weeks: Record<string, (number | null)[]> = Object.fromEntries(ids.map((id) => [id, totals[id].slice(1).map((v, k) => (v == null || totals[id][k] == null ? null : cents(v - totals[id][k]!)))]));
  return {
    dates: stops.map((i) => t!.dates[i]),
    totals,
    weeks,
    added: Object.fromEntries(ids.map((id) => [id, cents(weeks[id].reduce<number>((sum, v) => sum + (v ?? 0), 0))])),
    moved: Object.fromEntries(ids.map((id) => { const a = t!.series[id]?.[before], b = t!.series[id]?.[last]; return [id, before == null || a == null || b == null ? null : a - b]; })),
    behind: Object.fromEntries(ids.map((id) => [id, totals[id].map((v, k) => (v == null ? null : cents(v - top[k])))])),
  };
}

/** How many points each team is behind the leader, from the standings as they are now; 0 for the leader. */
export const pointsBehind = (points: readonly number[]): number[] => { const top = Math.max(...points); return points.map((n) => Math.round((top - n) * 100) / 100); };
