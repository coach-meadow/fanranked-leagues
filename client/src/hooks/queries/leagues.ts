/**
 * Query hooks for `/api/leagues*`.
 *
 * Thin wrappers over `useQuery` + the key factories in `./leagues.keys`. Each
 * hook issues the exact URL (and cache key) its call sites issued by hand, and
 * passes every option through untouched, so cache lifetimes (`staleTime`,
 * `enabled`, `refetchInterval`, …) stay per-site.
 *
 * Generic on the payload type on purpose: sites read structurally different
 * slices of the same endpoint (`{ id }[]` vs the full `LeagueConnection`), and
 * collapsing them onto one type is not this layer's job.
 */
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { LeagueConnection } from "@shared/schema";
import { connectionSport } from "@shared/constants/sports";
import { leagueKeys, leagueKeyPredicates, type LeagueIdArg } from "./leagues.keys";
import { invalidateWhere, withQueryFn, type QueryHookOptions } from "./shared";

export { leagueKeys, leagueNumberLookupKey, leagueUrls, leagueKeyPredicates } from "./leagues.keys";
export type { LeagueFreeAgentsParams, LeagueIdArg, LeagueProjectionsParams } from "./leagues.keys";

/** `GET /api/leagues` — the signed-in user's league connections (both sports). */
export function useLeagues<T = LeagueConnection[]>(options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(leagueKeys.list(), options));
}

/** `select` for a baseball page's league list: football leagues list on the football pages only. */
export const baseballLeagues = <L extends { sport?: string | null; provider?: string | null }>(leagues: L[]): L[] =>
  leagues.filter((l) => connectionSport(l) === "baseball");

// ─── Invalidation helpers ────────────────────────────────────────────────────

/** Refetch the league list (`["/api/leagues"]` only — not per-league data). */
export function invalidateLeagues(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: leagueKeys.list() });
}

/** Refetch everything under one league (`/api/leagues/:id...`). */
export function invalidateLeague(queryClient: QueryClient, id: LeagueIdArg) {
  return invalidateWhere(queryClient, leagueKeyPredicates.league(id));
}
