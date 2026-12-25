/**
 * Per-viewer watchlist (hardening plan 4.1), kept on the server since hardening plan 5.4 so drop
 * alerts can find the watcher. localStorage stays as the cache that renders before the server answers.
 */
import { apiRequest } from "@/lib/queryClient";

const key = (leagueId: string) => `fr:watch:${leagueId}`;
const synced = new Set<string>();
/** Flips made per league: an answer that left before a newer flip never replaces the cache. */
const flips = new Map<string, number>();
const flipsOf = (leagueId: string) => flips.get(leagueId) ?? 0;

function save(leagueId: string, ids: Iterable<string>) {
  try { localStorage.setItem(key(leagueId), JSON.stringify(Array.from(ids))); } catch { /* private mode */ }
}

export function watchedIds(leagueId: string): Set<string> {
  try { return new Set<string>(JSON.parse(localStorage.getItem(key(leagueId)) ?? "[]")); } catch { return new Set(); }
}
export function isWatched(leagueId: string, playerId: string): boolean { return watchedIds(leagueId).has(playerId); }

/** Pull the server's list once per league per page load; returns the ids. */
export async function syncWatchlist(leagueId: string): Promise<Set<string>> {
  if (synced.has(leagueId)) return watchedIds(leagueId);
  synced.add(leagueId);
  const at = flipsOf(leagueId);
  try {
    const r = await apiRequest("GET", `/api/hosted/leagues/${leagueId}/fun/watchlist`);
    const j = await r.json();
    if (Array.isArray(j?.ids) && flipsOf(leagueId) === at) save(leagueId, j.ids.map(String));
  } catch { /* offline: the cache stands */ }
  return watchedIds(leagueId);
}

/** Flip a player on or off the list; returns the new state. The server copy follows in the background.
 *  Only this one player is sent, never the cached list: a new browser's cache is empty, and saving it used to erase
 *  everyone the member already watched. The server's answer is the whole list and refreshes the cache.
 *  Speed pass: when the server refuses, this one flip is undone (later flips stand) and
 *  `onFail` hears why, so the star goes back and the toast says so.
 */
export function toggleWatch(leagueId: string, playerId: string, onFail?: (e: unknown) => void, onSaved?: () => void): boolean {
  const s = watchedIds(leagueId);
  const on = !s.has(playerId);
  if (on) s.add(playerId); else s.delete(playerId);
  save(leagueId, s);
  const mine = flipsOf(leagueId) + 1;
  flips.set(leagueId, mine);
  void (async () => {
    const r = await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/watchlist`, { playerId, watched: on });
    const j = await r.json();
    if (Array.isArray(j?.ids)) {
      if (flipsOf(leagueId) === mine) save(leagueId, j.ids.map(String));
      if (on && !j.ids.map(String).includes(playerId)) throw new Error("Your watch list is full.");
    }
    onSaved?.();
  })().catch((e) => {
    const now = watchedIds(leagueId);
    if (now.has(playerId) === on) { if (on) now.delete(playerId); else now.add(playerId); save(leagueId, now); }
    onFail?.(e);
  });
  return on;
}
