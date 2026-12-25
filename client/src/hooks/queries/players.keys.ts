/**
 * URL + query-key factories for `/api/players*`.
 *
 * Same contract as `leagues.keys.ts`: every key is `[url]`, byte-identical to
 * the strings the call sites built by hand, so the default queryFn and every
 * existing cache entry / invalidation keep working. Pure module (no React).
 *
 * `/api/players?mode=<mode>` is THE hot key of the app: the full consensus
 * pool per mode, shared by rankings pages, the header search, KPI rows,
 * mock-draft pools, trade tools and player pages. One string per mode.
 */

/** Sites interpolate ids that can still be undefined while the query is
 *  disabled (`enabled: !!playerId`), producing `/api/players/undefined/...`
 *  as a never-fetched key. Accepting the nullable keeps those keys as they were. */
export type PlayerIdArg = string | null | undefined;

// No player URL encodes its arguments: sites pass ids and mode strings verbatim.
const one = (id: PlayerIdArg) => `/api/players/${id}`;

export const playerUrls = {
  /** `/api/players?mode=<mode>`; bare `/api/players` when no mode (Feed search). */
  list: (mode?: string) => (mode ? `/api/players?mode=${mode}` : "/api/players"),
  /** The rows ranked in `mode` only: all a consensus board draws, a tenth or less of the full list. */
  ranked: (mode: string) => `/api/players?mode=${mode}&ranked=1`,
  /** `ranked`, plus the rows a list ranks that the consensus leaves out: they still have a source range to show. */
  listed: (mode: string) => `/api/players?mode=${mode}&listed=1`,
  customConsensus: (mode: string, sources: readonly string[] | null | undefined) =>
    `/api/players/custom-consensus?mode=${mode}&sources=${sources?.join(",") ?? ""}`,
  bySlug: (idOrSlug: string | undefined, sport: "baseball" | "football") =>
    `/api/players/by-slug/${idOrSlug}${sport === "football" ? "?sport=football" : ""}`,
  /** Player page first paint: slug or id -> id + comparison, staff takes, KPI summary, opening trend series. */
  page: (idOrSlug: string | undefined, sport: "baseball" | "football") =>
    `/api/players/page/${idOrSlug}${sport === "football" ? "?sport=football" : ""}`,
  comparison: (id: PlayerIdArg) => `${one(id)}/comparison`,
  consensusHistory: (id: PlayerIdArg, mode: string) => `${one(id)}/consensus-history?mode=${mode}`,
  frvHistory: (id: PlayerIdArg, mode: string) => `${one(id)}/frv-history?mode=${mode}`,
  rankingHistory: (id: PlayerIdArg, mode: string) => `${one(id)}/ranking-history?mode=${mode}`,
  sourceHistory: (id: PlayerIdArg) => `${one(id)}/source-history`,
  ownership: (id: PlayerIdArg) => `${one(id)}/ownership`,
  staffTakes: (id: PlayerIdArg, mode: string) => `${one(id)}/staff-takes?mode=${mode}`,
  stats: (id: PlayerIdArg) => `${one(id)}/stats`,
  /** His regular season off the box score ledger (the card's season categories). */
  seasonBox: (id: PlayerIdArg, season: number) => `${one(id)}/season-box?season=${season}`,
  statPercentiles: (id: PlayerIdArg) => `${one(id)}/stat-percentiles`,
  /** Baseball player page Splits card (Statcast pitch data); no season = his newest season. */
  splits: (id: PlayerIdArg, season?: number | "career" | null) => `${one(id)}/splits${season != null ? `?season=${season}` : ""}`,
  /** Baseball player page Pitch Arsenal card (Savant arsenal leaderboards); no season = his newest season. */
  arsenal: (id: PlayerIdArg, season?: number | null) => `${one(id)}/arsenal${season != null ? `?season=${season}` : ""}`,
  /** Baseball player page Versus Pitch Types card (Savant batter arsenal leaderboard); no season = his newest season. */
  vsPitchTypes: (id: PlayerIdArg, season?: number | null) => `${one(id)}/vs-pitch-types${season != null ? `?season=${season}` : ""}`,
  externalProjections: (id: PlayerIdArg, season: number | string) => `${one(id)}/external-projections?season=${season}`,
  v3Projections: (id: PlayerIdArg) => `${one(id)}/v3-projections`,
  /** Optional mode narrows to one board's votes (football_dynasty); no mode = every mode, the baseball page's read. */
  votes: (id: PlayerIdArg, limit: number, mode?: string) => `${one(id)}/votes?limit=${limit}${mode ? `&mode=${mode}` : ""}`,
  /** Baseball player page: Latest Updates from player_news (MLB Stats API events). */
  news: (id: PlayerIdArg, limit: number) => `${one(id)}/news?limit=${limit}`,
  /** Baseball player page: weekly live-board redraft median + season_long consensus average. */
  redraftHistory: (id: PlayerIdArg) => `${one(id)}/redraft-history`,
  /** Baseball player page: each live board's rank then vs now, since his IL date or 30 days. */
  boardMoves: (id: PlayerIdArg, mode: string) => `${one(id)}/board-moves?mode=${mode}`,
  /** Baseball player page: this season's weekly band, median and average plus every board's line (Rank Over Time, Every Board Over Time). */
  boardHistory: (id: PlayerIdArg, mode: string) => `${one(id)}/board-history?mode=${mode}`,
  /** Baseball player page: MLB game log, newest first, with last-10 / last-30 / season totals. Group only for two-way players. */
  gameLog: (id: PlayerIdArg, season: number | string, group?: "hitting" | "pitching") =>
    `${one(id)}/game-log?season=${season}${group ? `&group=${group}` : ""}`,
  /** Baseball player page: current injured-list status from MLB transactions. */
  ilStatus: (id: PlayerIdArg) => `${one(id)}/il-status`,
  /** The league player card's News and Notes tabs: everything we hold on him, newest first (shared/news/playerFeed.ts). */
  newsFeed: (id: PlayerIdArg) => `${one(id)}/news-feed`,
  /** Baseball player page, signed in: his team, value and roster place in each of the viewer's synced leagues. */
  inMyLeagues: (id: PlayerIdArg) => `${one(id)}/in-my-leagues`,
  /** Baseball player page, Rankings tab: the 2015-onward archive (draft price, $ Earned, expert spread, projections vs actual, rank history). */
  rankArchive: (id: PlayerIdArg) => `${one(id)}/rank-archive`,
  /** Baseball player page, Projections tab: Frank's seven seasons, summary and $ Earned history ({ available: false } when he is not in the set). */
  sevenYear: (id: PlayerIdArg) => `${one(id)}/seven-year`,
  /** The league player card's Market ADP tile: his blend and each feed's ADP off the ADP board ({ adp: null } when no feed lists him). */
  marketAdp: (id: PlayerIdArg) => `${one(id)}/market-adp`,
  daySplits: () => "/api/players/day-splits",
} as const;

type UrlFn = (...args: never[]) => string;
type KeyOf<F extends UrlFn> = (...args: Parameters<F>) => readonly [string];
const key = <F extends UrlFn>(fn: F): KeyOf<F> => ((...args) => [fn(...args)] as const) as KeyOf<F>;

export const playerKeys = {
  list: key(playerUrls.list),
  ranked: key(playerUrls.ranked),
  listed: key(playerUrls.listed),
  customConsensus: key(playerUrls.customConsensus),
  bySlug: key(playerUrls.bySlug),
  page: key(playerUrls.page),
  comparison: key(playerUrls.comparison),
  consensusHistory: key(playerUrls.consensusHistory),
  frvHistory: key(playerUrls.frvHistory),
  rankingHistory: key(playerUrls.rankingHistory),
  sourceHistory: key(playerUrls.sourceHistory),
  ownership: key(playerUrls.ownership),
  staffTakes: key(playerUrls.staffTakes),
  stats: key(playerUrls.stats),
  statPercentiles: key(playerUrls.statPercentiles),
  splits: key(playerUrls.splits),
  arsenal: key(playerUrls.arsenal),
  vsPitchTypes: key(playerUrls.vsPitchTypes),
  externalProjections: key(playerUrls.externalProjections),
  v3Projections: key(playerUrls.v3Projections),
  votes: key(playerUrls.votes),
  news: key(playerUrls.news),
  redraftHistory: key(playerUrls.redraftHistory),
  boardMoves: key(playerUrls.boardMoves),
  boardHistory: key(playerUrls.boardHistory),
  gameLog: key(playerUrls.gameLog),
  ilStatus: key(playerUrls.ilStatus),
  newsFeed: key(playerUrls.newsFeed),
  inMyLeagues: key(playerUrls.inMyLeagues),
  rankArchive: key(playerUrls.rankArchive),
  sevenYear: key(playerUrls.sevenYear),
  marketAdp: key(playerUrls.marketAdp),
} as const;

const firstKey = (queryKey: readonly unknown[]): string | null =>
  typeof queryKey[0] === "string" ? queryKey[0] : null;

export const playerKeyPredicates = {
  /** Every `/api/players*` query: all mode lists, custom consensus, per-player
   *  sub-resources. `invalidateQueries({ queryKey: ["/api/players"] })` does
   *  NOT do this (element-wise match hits only the bare list), which is why the
   *  admin maintenance actions never refreshed the mode'd boards. */
  any: (queryKey: readonly unknown[]) => firstKey(queryKey)?.startsWith("/api/players") ?? false,
  /** Every `/api/players?mode=…` list (+ the bare list). */
  lists: (queryKey: readonly unknown[]) => {
    const k = firstKey(queryKey);
    return k === "/api/players" || (k?.startsWith("/api/players?") ?? false);
  },
};
