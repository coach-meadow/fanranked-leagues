/**
 * A season's real Opening Day: the date of the first regular-season game on
 * the statsapi schedule (sportId=1, gameType=R). Cached per season for a day
 * (a schedule can move before it is played). When the call fails the answer
 * is the default calendar's Mar 26 (shared/hosted/calendar.ts), not cached,
 * so the next read retries.
 */
import { createBoundedCache } from "../cache";
import { fetchWithTimeout } from "./http";
import { defaultCalendar, mlbSeasonDates } from "@shared/hosted/calendar";

const DAY_MS = 24 * 60 * 60 * 1000;
const cache = createBoundedCache<string>({ name: "mlb-opening-day", maxEntries: 20 });

/** The earliest date in a statsapi schedule payload, or null when it lists no games. */
export function earliestScheduleDate(json: { dates?: { date?: string; totalGames?: number }[] }): string | null {
  const days = (json.dates ?? []).map((d) => d.date).filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d));
  return days.length ? days.sort()[0] : null;
}

const spanCache = createBoundedCache<{ start: string; end: string }>({ name: "mlb-season-span", maxEntries: 40 });
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The regular season's first and last day in a statsapi /seasons payload, or null when it names neither. */
export function seasonSpanOf(json: { seasons?: { regularSeasonStartDate?: unknown; regularSeasonEndDate?: unknown }[] }): { start: string; end: string } | null {
  const s = json?.seasons?.[0];
  return s && isDay(s.regularSeasonStartDate) && isDay(s.regularSeasonEndDate) ? { start: s.regularSeasonStartDate, end: s.regularSeasonEndDate } : null;
}

/**
 * A regular season's first and last day: MLB's published dates where the calendar table has the year
 * (shared/hosted/calendar.ts MLB_SEASON_DATES), else statsapi's season record (a shortened season such as 2020 reads
 * its own dates), kept a day. When the call fails the answer is the default calendar's, not kept, so the next read
 * retries.
 */
export async function getMlbSeasonSpan(season: number): Promise<{ start: string; end: string }> {
  const published = mlbSeasonDates(season);
  if (published) return { start: published.openingDay, end: published.lastGame };
  try {
    return await spanCache.getOrCompute(String(season), DAY_MS, async () => {
      const res = await fetchWithTimeout(`https://statsapi.mlb.com/api/v1/seasons/${season}?sportId=1`, { headers: { Accept: "application/json" }, timeoutMs: 8_000 });
      if (!res.ok) throw new Error(`statsapi season ${season}: ${res.status}`);
      const span = seasonSpanOf((await res.json()) as any);
      if (!span) throw new Error(`statsapi season ${season}: no regular-season dates`);
      return span;
    });
  } catch (err) {
    console.warn(`[season-span] ${season} lookup failed, using the default calendar: ${(err as Error).message}`);
    const c = defaultCalendar(season);
    return { start: c.openingDay, end: c.seasonEnd };
  }
}

export async function getMlbOpeningDay(season: number): Promise<string> {
  try {
    return await cache.getOrCompute(String(season), DAY_MS, async () => {
      const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&season=${season}&gameType=R&fields=dates,date`;
      const res = await fetchWithTimeout(url, { headers: { Accept: "application/json" }, timeoutMs: 8_000 });
      if (!res.ok) throw new Error(`statsapi schedule ${season}: ${res.status}`);
      const first = earliestScheduleDate((await res.json()) as { dates?: { date?: string }[] });
      if (!first) throw new Error(`statsapi schedule ${season}: no regular-season games`);
      return first;
    });
  } catch (err) {
    console.warn(`[opening-day] ${season} lookup failed, using the default calendar: ${(err as Error).message}`);
    return defaultCalendar(season).openingDay;
  }
}
