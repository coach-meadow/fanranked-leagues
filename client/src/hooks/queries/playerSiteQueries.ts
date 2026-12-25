/**
 * The player queries only FanRanked's own pages make: the player page, compare, voting and the player lists. The ones a
 * league's player card shares are in players.ts, and the same rules hold: exact pre-existing URLs, every option passed
 * through, no defaults added, generic on the payload type.
 */
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { PlayerListItem } from "@shared/schema";
import type { PlayerIlStatus, PlayerInMyLeagues, PlayerOwnership, PlayerPagePayload } from "@shared/baseball/playerPage";
import type { RankArchive } from "@shared/baseball/rankArchive";
import type { PitchArsenalPayload, VsPitchTypesPayload } from "@shared/baseball/pitchArsenal";
import { playerKeys, playerKeyPredicates, type PlayerIdArg } from "./players.keys";
import { votingKeyPredicates } from "./voting.keys";
import { invalidateWhere, withQueryFn, type QueryHookOptions } from "./shared";

export { playerRatingKeys, playerRatingUrls, voteKeys, voteUrls, votingKeyPredicates } from "./voting.keys";

/** `GET /api/players?mode=<mode>` — the full consensus pool for one ranking
 *  mode (`dynasty`, `season_long`, `prospects`, `football_*`). No mode = the
 *  bare `/api/players` list. Rows are the slimmed list projection
 *  (`PlayerListItem`, B5); sites that only read a few keys narrow `T`. */
export function usePlayers<T = PlayerListItem[]>(mode?: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.list(mode), options));
}

/** `GET /api/players?mode=<mode>&ranked=1` — `usePlayers` cut to the rows ranked in the mode, for a page that shows
 *  only its board. A page that searches or joins unranked players needs `usePlayers`. */
export function useRankedPlayers<T = PlayerListItem[]>(mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.ranked(mode), options));
}

/** `GET /api/players?mode=<mode>&listed=1` — the ranked rows plus the ones too few lists rank for a consensus rank,
 *  for a page that shows their source range. */
export function useListedPlayers<T = PlayerListItem[]>(mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.listed(mode), options));
}

/** `GET /api/players/:id/comparison` */
export function usePlayerComparison<T>(id: PlayerIdArg, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.comparison(id), options));
}

/** `GET /api/players/:id/consensus-history?mode=<mode>` */
export function usePlayerConsensusHistory<T>(id: PlayerIdArg, mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.consensusHistory(id, mode), options));
}

/** `GET /api/players/:id/frv-history?mode=<mode>` */
export function usePlayerFrvHistory<T>(id: PlayerIdArg, mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.frvHistory(id, mode), options));
}

/** `GET /api/players/:id/ranking-history?mode=<mode>` */
export function usePlayerRankingHistory<T>(id: PlayerIdArg, mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.rankingHistory(id, mode), options));
}

/** `GET /api/players/:id/ownership` — rostered % now and over time, per platform. */
export function usePlayerOwnership<T = PlayerOwnership>(id: PlayerIdArg, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.ownership(id), options));
}

/** `GET /api/players/:id/il-status` — current injured-list status (header pill, Player Info). */
export function usePlayerIlStatus<T = PlayerIlStatus>(id: PlayerIdArg, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.ilStatus(id), options));
}

/** `GET /api/players/:id/in-my-leagues` (signed in) — his team, value and roster place in each synced baseball league. */
export function usePlayerInMyLeagues<T = PlayerInMyLeagues>(id: PlayerIdArg, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.inMyLeagues(id), options));
}

/** `GET /api/players/:id/arsenal[?season=]` — the Stats tab Pitch Arsenal card; no season = his newest season. */
export function usePlayerArsenal<T = PitchArsenalPayload>(id: PlayerIdArg, season: number | null, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.arsenal(id, season), options));
}

/** `GET /api/players/:id/vs-pitch-types[?season=]` — the Stats tab Versus Pitch Types card; no season = his newest season. */
export function usePlayerVsPitchTypes<T = VsPitchTypesPayload>(id: PlayerIdArg, season: number | null, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.vsPitchTypes(id, season), options));
}

/** `GET /api/players/:id/rank-archive` — the Rankings tab archive since 2015 (draft price, $ Earned, spread, projections vs actual, rank history). */
export function usePlayerRankArchive<T = RankArchive>(id: PlayerIdArg, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.rankArchive(id), options));
}

/**
 * Copy a `/api/players/page/:idOrSlug` payload into the per-resource keys its
 * pieces normally load under (comparison, dynasty staff takes, consensus and
 * FRV history), so the cards and charts that read those keys find them
 * cached and never fetch. Run it inside the page query's queryFn, before the
 * data resolves: the dependents mount on that data and must see the cache
 * already filled. Existing entries are left alone (same bodies either way).
 */
export function seedPlayerPageQueries(queryClient: QueryClient, page: PlayerPagePayload) {
  const seed = (key: readonly string[], data: unknown) => {
    if (data !== undefined && queryClient.getQueryData(key) === undefined) queryClient.setQueryData(key, data);
  };
  seed(playerKeys.comparison(page.id), page.comparison);
  seed(playerKeys.staffTakes(page.id, "dynasty"), page.staffTakes);
  for (const [mode, rows] of Object.entries(page.history?.consensus ?? {})) {
    seed(playerKeys.consensusHistory(page.id, mode), rows);
  }
  seed(playerKeys.frvHistory(page.id, "dynasty"), page.history?.frv);
}

/** Refetch every `/api/players*` query (all mode lists + per-player data). */
export function invalidateAllPlayerQueries(queryClient: QueryClient) {
  return invalidateWhere(queryClient, playerKeyPredicates.any);
}

/** Refetch every `/api/player-ratings*` query (bare + every mode). */
export function invalidatePlayerRatings(queryClient: QueryClient) {
  return invalidateWhere(queryClient, votingKeyPredicates.anyPlayerRatings);
}

/** Refetch every `/api/vote/stats*` query (bare + every mode). */
export function invalidateVoteStats(queryClient: QueryClient) {
  return invalidateWhere(queryClient, votingKeyPredicates.anyVoteStats);
}
