/**
 * Keys for the vote-driven resources: `/api/player-ratings` and
 * `/api/vote/stats`. Pure module (no React).
 */

export const playerRatingUrls = {
  /** `/api/player-ratings?mode=<mode>`; bare `/api/player-ratings` when no mode. */
  list: (mode?: string) => (mode ? `/api/player-ratings?mode=${mode}` : "/api/player-ratings"),
} as const;

export const voteUrls = {
  /** `/api/vote/stats` (all-modes payload) or `/api/vote/stats?mode=<mode>`. */
  stats: (mode?: string) => (mode ? `/api/vote/stats?mode=${mode}` : "/api/vote/stats"),
} as const;

export const playerRatingKeys = {
  list: (mode?: string) => [playerRatingUrls.list(mode)] as const,
} as const;

export const voteKeys = {
  stats: (mode?: string) => [voteUrls.stats(mode)] as const,
} as const;

const firstKey = (queryKey: readonly unknown[]): string | null =>
  typeof queryKey[0] === "string" ? queryKey[0] : null;

export const votingKeyPredicates = {
  /** Every `/api/player-ratings*` query (bare + every `?mode=`). The old
   *  `invalidateQueries({ queryKey: ["/api/player-ratings"] })` matched only
   *  the bare key, which no site queries, so it was a no-op. */
  anyPlayerRatings: (queryKey: readonly unknown[]) =>
    firstKey(queryKey)?.startsWith("/api/player-ratings") ?? false,
  /** Every `/api/vote/stats*` query (bare + every `?mode=`). */
  anyVoteStats: (queryKey: readonly unknown[]) => firstKey(queryKey)?.startsWith("/api/vote/stats") ?? false,
};
