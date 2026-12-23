import { siteHost } from "../../../league-site/identity";
/**
 * Statcast feed adapter (Long Ball, spec §2.3): per game-date, per batter
 * home-run distance events from Baseball Savant's statcast_search CSV.
 * Owns three ledger stats so the sync layer never confuses them with the
 * box-score feed:
 *   HR_DIST  sum of projected distance (ft) over the batter's HRs in a game
 *   HR_MAX   longest HR (ft) in that game
 *   HR_N     HR count
 * HR_DIST and HR_MAX count an untracked HR at the adapter's fallback (400 ft),
 * as they always have; the draft board and older ledger rows read them.
 *
 * Per-HR rows, so read time can apply any
 * league's Minimum Distance per home run and its own Untracked Home Run value:
 *   HR_D1..HR_D8  each tracked HR's distance (ft), longest first
 *   HR_UNTRACKED  how many HRs Savant has no distance for (written only when > 0)
 * A game whose slots plus HR_UNTRACKED add up to HR_N is read per home run;
 * anything else (rows written before this, or a ninth tracked HR in one game,
 * which has never happened) is read from the per-game sums as before.
 * Keys stay 3-segment (`gamePk:playerId:STAT`) per the ledger contract.
 */
import type { StatEvent } from "./ledger";
import type { DayFetch, MlbamResolver, StatFeedAdapter } from "./ingest";
import { HR_SLOTS, STATCAST_KEYS } from "../../../shared/hosted/statCatalog";

export { HR_SLOTS };
export const STATCAST_STATS = new Set<string>(STATCAST_KEYS);

/** Quote-aware CSV parser (Savant's `des` column carries commas). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  if (rows.length === 0) return [];
  const header = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

export interface StatcastOptions {
  /** Distance to score when Savant has no hit_distance_sc for a HR (inside-the-park, tracking miss). */
  fallbackDistanceFt?: number;
}

/** Savant rows for one date -> ledger events (pure). */
export function homeRunEventsFromRows(
  rows: Record<string, string>[],
  date: string,
  resolvePlayerId: MlbamResolver,
  opts: StatcastOptions = {},
): StatEvent[] {
  const fallback = opts.fallbackDistanceFt ?? 400;
  const acc = new Map<string, { gamePk: number; playerId: string; dist: number; max: number; n: number; tracked: number[]; untracked: number }>();
  for (const r of rows) {
    if (r.events !== "home_run") continue;
    const gamePk = Number(r.game_pk);
    const mlbam = Number(r.batter);
    if (!Number.isFinite(gamePk) || !Number.isFinite(mlbam)) continue;
    // Home runs are batting: a two-way player's land on his hitter record (F5).
    const playerId = resolvePlayerId(mlbam, "hitter");
    if (!playerId) continue;
    const raw = Number(r.hit_distance_sc);
    const isTracked = Number.isFinite(raw) && raw > 0;
    const ft = isTracked ? raw : fallback;
    const k = `${gamePk}:${playerId}`;
    const a = acc.get(k) ?? { gamePk, playerId, dist: 0, max: 0, n: 0, tracked: [], untracked: 0 };
    a.dist += ft; a.max = Math.max(a.max, ft); a.n += 1;
    if (isTracked) a.tracked.push(raw); else a.untracked += 1;
    acc.set(k, a);
  }
  const events: StatEvent[] = [];
  for (const a of Array.from(acc.values())) {
    const mk = (stat: string, value: number): StatEvent => ({
      sourceEventKey: `${a.gamePk}:${a.playerId}:${stat}`, gameDate: date, gamePk: a.gamePk, playerId: a.playerId, stat, value,
    });
    events.push(mk("HR_DIST", a.dist), mk("HR_MAX", a.max), mk("HR_N", a.n));
    const tracked = [...a.tracked].sort((x, y) => y - x);
    tracked.slice(0, HR_SLOTS.length).forEach((ft, i) => events.push(mk(HR_SLOTS[i], ft)));
    if (a.untracked > 0) events.push(mk("HR_UNTRACKED", a.untracked));
  }
  return events;
}

/**
 * Every batter who saw a pitch in each game of the day's CSV, as `gamePk:playerId` (L-E8). The sync zeroes a
 * player's HR rows in a game only when he is in this list, so a home run Savant reclassifies goes away even when
 * it was his only one, while a game or batter missing from a fetch is never touched.
 */
export function presentBatters(rows: Record<string, string>[], resolvePlayerId: MlbamResolver): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    const gamePk = Number(r.game_pk);
    const mlbam = Number(r.batter);
    if (!Number.isFinite(gamePk) || !Number.isFinite(mlbam)) continue;
    // A two-way batter is listed on both records, so a home run once keyed to his pitcher record is zeroed there (F5).
    for (const side of ["hitter", "pitcher"] as const) {
      const playerId = resolvePlayerId(mlbam, side);
      if (playerId) out.add(`${gamePk}:${playerId}`);
    }
  }
  return Array.from(out);
}

export async function fetchSavantDay(date: string): Promise<string> {
  const url = `https://baseballsavant.mlb.com/statcast_search/csv?all=true&type=details&player_type=batter&game_date_gt=${date}&game_date_lt=${date}&min_pitches=0&min_results=0&group_by=name&sort_col=pitches&player_event_sort=api_p_release_speed&sort_order=desc`;
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { "user-agent": `LeagueSite Leagues (${siteHost()})` } });
  if (!res.ok) throw new Error(`savant HTTP ${res.status}`);
  return res.text();
}

export function createStatcastAdapter(
  resolvePlayerId: MlbamResolver,
  opts: StatcastOptions & { fetchCsv?: (date: string) => Promise<string> } = {},
): StatFeedAdapter {
  const fetchCsv = opts.fetchCsv ?? fetchSavantDay;
  return {
    name: "statcast",
    stats: STATCAST_STATS,
    async fetchDayEvents(date: string): Promise<DayFetch> {
      const rows = parseCsv(await fetchCsv(date));
      return { events: homeRunEventsFromRows(rows, date, resolvePlayerId, opts), failedGames: [], presentPlayers: presentBatters(rows, resolvePlayerId) };
    },
  };
}
