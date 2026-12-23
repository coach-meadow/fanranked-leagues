import { isSourceStale } from "../constants/staleness";
import type { AdpSource, PoolPlayer } from "./types";

/**
 * Frank board: until the ADP feed holds real drafts for the
 * season Frank projects, a baseball redraft room prices players off Frank's
 * projected value instead. In October 2026 the only ADP was NFBC's March 2026
 * market and the expert consensus was end-of-2026 rest-of-season lists (CJ
 * Abrams 5th, Paul Skenes 75th), so the bots, the Players list and "Pick for
 * me" all drafted off last season.
 *
 * With the Frank board the pool's `adp` is the player's rank by Frank dollars
 * (1 = most valuable), `consensusRank` and `adpStdev` are cleared (the bots
 * sample around Frank's rank with the engine's fallback sigma), and the room
 * records `adpSource: "frank"`. Once NFBC posts drafts for the season the
 * pool loader goes back to ADP on its own.
 */

/** NFBC opens next season's drafts in late September (the 2026 set began
 *  Sep 27 2025); its in-season contests draft well before September. */
const SEASON_ADP_OPENS = { month: 8, day: 1 } as const; // Sep 1, 0-based month

/** True when the ADP feed carries NFBC drafts for `season`: NFBC's newest
 *  entry is dated on or after Sep 1 of the year before. NFBC is the market
 *  the board prefers; the other sources only fill its gaps. */
export function adpCoversSeason(asOf: Readonly<Record<string, string>> | null | undefined, season: number): boolean {
  const iso = asOf?.NFBC;
  if (!iso) return false;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return false;
  return at >= Date.UTC(season - 1, SEASON_ADP_OPENS.month, SEASON_ADP_OPENS.day);
}

/** The day the current baseball draft season opened, as YYYY-MM-DD: the latest
 *  Sep 1 on or before `day` (YYYY-MM-DD). NFBC drafts on or after it are for
 *  next season, so it is the earliest date a next-season ADP window may reach. */
export function adpSeasonOpenedOn(day: string): string {
  const year = Number(day.slice(0, 4));
  const opens = (y: number) => `${y}-${String(SEASON_ADP_OPENS.month + 1).padStart(2, "0")}-${String(SEASON_ADP_OPENS.day).padStart(2, "0")}`;
  return day >= opens(year) ? opens(year) : opens(year - 1);
}

/** True when a side ADP feed (Fantrax, ESPN, CBS) holds the draft season that opened on `opened` (adpSeasonOpenedOn):
 *  its list changed on or after that day and has not gone stale. Until then its rows are last season's prices, so
 *  they stay off the board. NFBC never reads this: it is the market the board follows, and adpCoversSeason decides
 *  whether it counts. One rule for the mock's board and the /adp page. */
export function adpFeedIsCurrent(lastChangedAt: Date | string | null | undefined, opened: string, now: Date): boolean {
  if (!lastChangedAt) return false;
  const changed = new Date(lastChangedAt);
  return changed.toISOString().slice(0, 10) >= opened && !isSourceStale(changed, now, "season_long");
}

/** The source a baseball redraft room actually uses: the one picked, or
 *  `frank` while the ADP feed has no NFBC drafts for Frank's season and
 *  Frank has values to price with (`valued` = players with a dollar value). */
export function effectiveAdpSource(
  picked: AdpSource,
  asOf: Readonly<Record<string, string>> | null | undefined,
  frank: { season: number | null; valued: number },
): AdpSource {
  if (frank.season == null || frank.valued === 0) return picked;
  return adpCoversSeason(asOf, frank.season) ? picked : "frank";
}

/**
 * The pool priced by Frank: `adp` = rank by Frank dollars among the pool's
 * players (ties keep pool order). Players Frank does not value follow in
 * their old order (ADP, else consensus) so a deep room never runs out of
 * draftable players; players with no signal at all stay unranked.
 */
export function applyFrankBoard(pool: readonly PoolPlayer[], dollars: ReadonlyMap<string, number>): PoolPlayer[] {
  const valued = pool
    .map((p, i) => ({ p, i, usd: dollars.get(p.id) }))
    .filter((r): r is { p: PoolPlayer; i: number; usd: number } => r.usd != null && Number.isFinite(r.usd))
    .sort((a, b) => b.usd - a.usd || a.i - b.i);
  const rank = new Map<string, number>();
  valued.forEach((r, k) => rank.set(r.p.id, k + 1));
  const oldOrder = (p: PoolPlayer) => p.adp ?? p.consensusRank;
  const rest = pool
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !rank.has(p.id) && oldOrder(p) != null)
    .sort((a, b) => oldOrder(a.p)! - oldOrder(b.p)! || a.i - b.i);
  rest.forEach(({ p }, k) => rank.set(p.id, valued.length + k + 1));
  return pool.map((p) => ({ ...p, adp: rank.get(p.id) ?? null, adpStdev: null, consensusRank: null }));
}
