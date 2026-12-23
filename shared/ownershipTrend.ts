/**
 * Rostered-share movement from the daily ownership archive (ownership_history): one platform's captures by day, the
 * capture a given number of days back, and the movement across platforms. One home for the rule the Waiver Wire
 * Radar (server/lib/ownershipRadar.ts) and the Team tab's Ownership view (Team Page Views wave C, Oct 30 2026)
 * both read. Pure.
 */

/** One platform's rostered share by capture day (YYYY-MM-DD), several captures in a day already averaged. */
export type DailyShare = ReadonlyMap<string, number>;

const dayDiff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

/**
 * The capture nearest `target` days before `from`, within `tol` days either side (a missed scrape still finds the
 * day beside it), never on or after `from`. The earliest of two equally near captures wins. Null without one.
 */
export function captureBack(byDay: DailyShare, from: string, target: number, tol: number): number | null {
  let best: string | null = null;
  for (const d of Array.from(byDay.keys()).sort()) {
    const diff = dayDiff(from, d);
    if (Math.abs(diff - target) <= tol && diff > 0) {
      if (!best || Math.abs(diff - target) < Math.abs(dayDiff(from, best) - target)) best = d;
    }
  }
  return best ? byDay.get(best)! : null;
}

/** The latest capture on or before `asOf`, and no more than `fresh` days before it (a platform that stopped is none). */
export function captureAsOf(byDay: DailyShare, asOf: string, fresh: number): { day: string; pct: number } | null {
  let best: string | null = null;
  for (const d of byDay.keys()) {
    const back = dayDiff(asOf, d);
    if (back >= 0 && back <= fresh && (!best || d > best)) best = d;
  }
  return best ? { day: best, pct: byDay.get(best)! } : null;
}

const tenth = (x: number) => Math.round(x * 10) / 10;

/** The mean of the platforms' numbers to the tenth, or null with none. */
export function meanShare(xs: readonly (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? tenth(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

/** One platform's change from its capture `days` back (captureBack, within `tol`), to the tenth; null without one. */
export function platformMove(byDay: DailyShare, from: string, pct: number, days: number, tol: number): number | null {
  const back = captureBack(byDay, from, days, tol);
  return back == null ? null : tenth(pct - back);
}

/** One platform's line over the last `days` days up to `today` (inclusive): the captures in order, the first and the
 *  latest, and the 7-day change from the latest (platformMove, a day either side). The Morning Brief's Still Free Here
 *.
 */
export interface ShareLine {
  series: { day: string; pct: number }[];
  then: { day: string; pct: number } | null;
  now: { day: string; pct: number } | null;
  d7: number | null;
}

export function shareLine(byDay: DailyShare, today: string, days: number): ShareLine {
  const series = Array.from(byDay.entries())
    .filter(([d]) => { const back = dayDiff(today, d); return back >= 0 && back < days; })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, pct]) => ({ day, pct: tenth(pct) }));
  const now = series.length ? series[series.length - 1] : null;
  return { series, then: series[0] ?? null, now, d7: now ? platformMove(byDay, now.day, now.pct, 7, 1) : null };
}

/**
 * How a player's share moved over `days`: each platform's change (platformMove), averaged over the platforms that
 * have both ends (meanShare). Null when none does.
 */
export function shareMove(now: readonly { byDay: DailyShare; day: string; pct: number }[], days: number, tol: number): number | null {
  return meanShare(now.map((n) => platformMove(n.byDay, n.day, n.pct, days, tol)));
}
