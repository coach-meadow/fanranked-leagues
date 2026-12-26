/**
 * League query keys (hardening plan 0.6). The shell loads a league by the id
 * in the URL, which becomes its seven-digit number after the redirect, while
 * every panel keys its queries by the internal id. Invalidations that matched
 * one form missed the other, so the roster never refreshed during games and a
 * renamed team kept its old name until a reload. Every league invalidation
 * goes through here and matches both forms.
 */
import type { QueryClient } from "@tanstack/react-query";

const aliases = new Map<string, Set<string>>();

/** Remember another id the same league is fetched under (the URL param, the number). */
export function registerLeagueAlias(leagueId: string, alias: string | number | null | undefined): void {
  if (!leagueId || alias == null || alias === "" || String(alias) === leagueId) return;
  const set = aliases.get(leagueId) ?? new Set<string>();
  set.add(String(alias));
  aliases.set(leagueId, set);
}

export function leagueKeyPrefixes(leagueId: string): string[] {
  return [leagueId, ...(aliases.get(leagueId) ?? [])].map((id) => `/api/hosted/leagues/${id}`);
}

/** True when a query key belongs to the league, optionally only under a sub-path such as "/fun". */
export function isLeagueKey(key: unknown, leagueId: string, sub = ""): boolean {
  const k = String(key ?? "");
  return leagueKeyPrefixes(leagueId).some((p) => {
    const base = p + sub;
    return k === base || k.startsWith(base + "/") || k.startsWith(base + "?");
  });
}

/** Refetch every query the league owns, under either id. */
export function invalidateLeague(qc: QueryClient, leagueId: string, sub = ""): Promise<void> {
  return qc.invalidateQueries({ predicate: (q) => isLeagueKey(q.queryKey[0], leagueId, sub) });
}

/** Forget the league's queries (after leaving it). */
export function removeLeague(qc: QueryClient, leagueId: string): void {
  qc.removeQueries({ predicate: (q) => isLeagueKey(q.queryKey[0], leagueId) });
}

/** True for the league page's own read (GET /api/hosted/leagues/:id/fun), under either id. */
export function isLeagueMetaKey(key: unknown, leagueId: string): boolean {
  const k = String(key ?? "");
  return leagueKeyPrefixes(leagueId).some((p) => k === `${p}/fun`);
}

/** Refetch the league page's read alone (after a write that changes it), under either id. */
export function invalidateLeagueMeta(qc: QueryClient, leagueId: string): Promise<void> {
  return qc.invalidateQueries({ predicate: (q) => isLeagueMetaKey(q.queryKey[0], leagueId) });
}

/** Write into the league page's read in place (after a save that answers with the new value), under either id. */
export function updateLeagueMeta<T = any>(qc: QueryClient, leagueId: string, update: (old: T | undefined) => T | undefined): void {
  qc.setQueriesData<T>({ predicate: (q) => isLeagueMetaKey(q.queryKey[0], leagueId) }, update);
}
