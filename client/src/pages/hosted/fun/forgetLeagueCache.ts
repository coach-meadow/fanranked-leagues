import { queryClient } from "@/lib/queryClient";
import { leagueKeyMatcher } from "./leagueKeyMatch";

/**
 * Drop every cached query that names this league's number (or id) before a
 * create flow opens it. League numbers are "highest + 1", so deleting the top
 * league frees its number and the next league created reuses it; with
 * staleTime Infinity the tab would otherwise show the deleted league under
 * the reused /api/hosted/leagues/<number>/... keys until a reload.
 */
export function forgetLeagueCache(league: { id?: string | null; number?: number | string | null }): void {
  const names = [league.number, league.id].filter((v) => v != null && String(v) !== "").map(String);
  if (names.length === 0) return;
  const hit = leagueKeyMatcher(names);
  if (!hit) return;
  queryClient.removeQueries({
    predicate: (q) => q.queryKey.some((k) => typeof k === "string" && k.includes("/api/hosted/") && hit.test(k)),
  });
}
