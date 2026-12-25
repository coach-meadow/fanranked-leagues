/**
 * Real quality starts, per pitcher, from MLB game logs.
 *
 * No aggregate feed carries QS — statsapi's season pitching split has
 * gamesStarted and holds but no qualityStarts — so the only honest source is
 * the game log: a start with 6+ IP and 3 or fewer earned runs is a QS.
 * statsapi hydrates game logs in BULK (personIds + hydrate=stats gameLog),
 * so the whole starter pool costs a handful of requests, cached in-process.
 *
 * Dated per-start results are kept (not just totals) so the rolling-window
 * value bases (last 7/14/30/60) can count QS inside their window.
 */

import { fetchWithTimeout } from "./http";

interface StartLine {
  date: string;      // YYYY-MM-DD
  qs: boolean;
}

export interface PitcherQs {
  total: number;
  starts: StartLine[];
}

/** A QS read: the map, plus the ids whose game logs could not be read (a thrown fetch or a non-ok response). */
export interface QsFetch {
  map: Map<number, PitcherQs>;
  failed: number[];
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** How long a failed id waits before a call fetches it again. During a statsapi outage a caller
 *  that reads QS on every request (the playoff route) would otherwise wait up to 30s per failing chunk each time.
 *  Trade history stores a season with unread QS as not final, so it picks the ids up after the wait.
 */
export const QS_RETRY_MS = 5 * 60 * 1000;
/** Incremental per-season cache: callers arrive with DIFFERENT pitcher pools
 *  (season basis = everyone, a 7-day window = whoever pitched last week), so
 *  a whole-pool cache primed by the smaller caller would starve the larger
 *  one with zeros for 6 hours. Only ids never fetched this cycle are fetched. */
interface SeasonCache {
  at: number;
  season: number;
  map: Map<number, PitcherQs>;
  /** Ids read or being read this cycle. A failed id is taken back out, so the next call retries it. */
  requested: Set<number>;
  /** Ids whose game logs were read this cycle (with or without a start). */
  fetched: Set<number>;
  /** When each id last failed; it is not fetched again until QS_RETRY_MS has passed. */
  failedAt: Map<number, number>;
  /** The last fetch in line. Each call's fetch runs after the ones before it, so awaiting it settles every id requested so far. */
  tail: Promise<void>;
}

/**
 * One cache per season, the most recently used few kept. The team page reads a past season's lines
 * (span=2025) beside the live season, and a next-year shell league reads last season's; with one cache for one
 * season, each switch threw the other season's game logs away and the next reader fetched the whole pool again.
 */
const caches = new Map<number, SeasonCache>();
const MAX_SEASONS = 4;

function seasonCache(season: number): SeasonCache {
  let c = caches.get(season);
  if (!c || Date.now() - c.at > CACHE_TTL_MS) {
    c = { at: Date.now(), season, map: new Map(), requested: new Set(), fetched: new Set(), failedAt: new Map(), tail: Promise.resolve() };
  }
  caches.delete(season);
  caches.set(season, c);
  while (caches.size > MAX_SEASONS) caches.delete(caches.keys().next().value as number);
  return c;
}

/** "6.1" innings notation -> 6⅓ as a decimal. */
function parseIp(raw: unknown): number {
  const s = String(raw ?? "0");
  const [whole, frac] = s.split(".");
  return Number(whole || 0) + Number(frac || 0) / 3;
}

/**
 * Uncached game-log QS for a pool (trade history prices past seasons and stores them). A chunk that throws or answers non-ok is logged and its ids come back in
 * `failed`, so a caller can tell "no quality starts" from "not read".
 */
export async function fetchQsMap(season: number, mlbamIds: number[]): Promise<QsFetch> {
  const map = new Map<number, PitcherQs>();
  const failed: number[] = [];
  for (let i = 0; i < mlbamIds.length; i += 75) {
    const chunk = mlbamIds.slice(i, i + 75);
    const ids = chunk.join(",");
    const url = `https://statsapi.mlb.com/api/v1/people?personIds=${ids}`
      + `&hydrate=stats(group=[pitching],type=[gameLog],season=${season})`;
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: 30_000 });
      if (!res.ok) {
        failed.push(...chunk);
        console.warn(`[qualityStarts] gameLog chunk HTTP ${res.status} (${ids.slice(0, 40)}…)`);
        continue;
      }
      const json: any = await res.json();
      for (const person of (json.people ?? [])) {
        const splits = person?.stats?.[0]?.splits ?? [];
        const starts: StartLine[] = [];
        for (const s of splits) {
          const st = s?.stat ?? {};
          if (Number(st.gamesStarted ?? 0) < 1) continue; // relief outings aren't QS-eligible
          const qs = parseIp(st.inningsPitched) >= 6 && Number(st.earnedRuns ?? 99) <= 3;
          starts.push({ date: String(s.date ?? ""), qs });
        }
        if (starts.length) {
          map.set(Number(person.id), { total: starts.filter((x) => x.qs).length, starts });
        }
      }
    } catch (err) {
      // Logged so a systemic statsapi problem is visible; the ids come back in `failed` for the caller to retry.
      failed.push(...chunk);
      console.warn(`[qualityStarts] gameLog chunk failed (${ids.slice(0, 40)}…):`, err);
    }
  }
  return { map, failed };
}

/**
 * QS map for the season, keyed by mlbam id, plus the ids of `mlbamIds` whose game logs could not be read.
 * `mlbamIds` is the caller's pitcher pool; only ids with at least one start appear in the map. Fetches are
 * incremental: an id read once this cycle is never re-fetched, a failed id is retried by the first call after
 * QS_RETRY_MS, and concurrent callers queue behind the fetches already in flight.
 */
export async function getQualityStartsReport(season: number, mlbamIds: number[]): Promise<QsFetch> {
  const c = seasonCache(season);
  const pool = mlbamIds.filter((id) => Number.isFinite(id));
  const cooling = (id: number) => { const t = c.failedAt.get(id); return t != null && Date.now() - t < QS_RETRY_MS; };
  const missing = pool.filter((id) => !c.requested.has(id) && !cooling(id));
  if (missing.length) {
    for (const id of missing) c.requested.add(id);
    c.tail = c.tail.then(async () => {
      let failed: Set<number>;
      try {
        const got = await fetchQsMap(season, missing);
        got.map.forEach((entry, id) => c.map.set(id, entry));
        failed = new Set(got.failed);
      } catch (err) {
        console.warn("[qualityStarts] gameLog fetch failed:", err);
        failed = new Set(missing);
      }
      const at = Date.now();
      for (const id of missing) {
        if (failed.has(id)) { c.requested.delete(id); c.failedAt.set(id, at); }
        else { c.fetched.add(id); c.failedAt.delete(id); }
      }
    });
  }
  // Wait only when this pool has an id being read (queued above or pending in another caller's fetch); a fully
  // cached pool, or one whose unread ids are waiting out QS_RETRY_MS, returns at once instead of waiting behind
  // other callers' retries during an outage.
  if (pool.some((id) => c.requested.has(id) && !c.fetched.has(id))) await c.tail;
  return { map: c.map, failed: Array.from(new Set(pool.filter((id) => !c.fetched.has(id)))) };
}

/** The season's QS map alone, for callers that read it live and keep nothing (an unread id reads as no QS until the next call). */
export async function getQualityStarts(season: number, mlbamIds: number[]): Promise<Map<number, PitcherQs>> {
  return (await getQualityStartsReport(season, mlbamIds)).map;
}

/** QS total inside a date window (both ends inclusive), for the rolling-window bases. The entry holds the whole season's
 *  starts, so a window that ends before today (a sample league's clock) needs its end as much as its start. */
export function qsInWindow(entry: PitcherQs | undefined, fromDate: string, toDate: string): number {
  if (!entry) return 0;
  return entry.starts.filter((s) => s.date >= fromDate && s.date <= toDate && s.qs).length;
}
