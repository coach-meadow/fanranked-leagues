/**
 * URL + query-key factories for `/api/leagues*`.
 *
 * Every key is a one-element tuple whose element IS the request URL. That is
 * the contract `lib/queryClient.ts` relies on (the default queryFn fetches
 * `queryKey[0]`), and it keeps every key byte-identical to what the call sites
 * built by hand before this module existed, so caches, prefix invalidations
 * and `setQueryData` calls keep matching. Query-string order is part of the
 * key: never reorder params here without checking every consumer.
 *
 * Pure module (no React, no react-query import) so node:test can load it.
 */

export type LeagueFreeAgentsParams = {
  sortBy?: string;
  page?: number;
  limit?: number;
  excludeDraftees?: boolean;
  /** Server-side search and filters (applied before pagination). Each one is
   *  appended only when set, so keys without them stay byte-identical. */
  q?: string;
  position?: string;
  team?: string;
  mlbLeague?: "AL" | "NL";
  prospectFilter?: "prospects" | "non-prospects";
};

export type LeagueProjectionsParams = {
  lineup: string;
  /** Interpolated as-is (`true`/`false` for the boolean toggle). */
  streaming: string | boolean;
};

/** Sites interpolate `leagueId` while it can still be null/undefined (the
 *  query is `enabled: !!leagueId` then), which yields `/api/leagues/null/...`
 *  as a never-fetched cache key. Accepting the nullable here keeps those keys
 *  byte-identical instead of forcing a `?? ""` at every site. */
export type LeagueIdArg = string | null | undefined;

const base = (id: LeagueIdArg) => `/api/leagues/${id}`;
const enc = encodeURIComponent;

/** Request URLs. Reads AND writes live here so `apiRequest` call sites share
 *  the same strings as the query keys. */
export const leagueUrls = {
  list: () => "/api/leagues",
  grades: () => "/api/leagues/grades",
  homeCards: () => "/api/leagues/home-cards",
  /** The member's archived leagues, `{ ready, ids }`. */
  archived: () => "/api/leagues/archived",
  detail: (id: LeagueIdArg) => base(id),

  roster: (id: LeagueIdArg) => `${base(id)}/roster`,
  myRoster: (id: LeagueIdArg) => `${base(id)}/my-roster`,
  rosteredPlayers: (id: LeagueIdArg) => `${base(id)}/rostered-players`,
  tradeRoster: (id: LeagueIdArg) => `${base(id)}/trade-roster`,
  trades: (id: LeagueIdArg) => `${base(id)}/trades`,
  assessment: (id: LeagueIdArg) => `${base(id)}/assessment`,
  tradeGrades: (id: LeagueIdArg) => `${base(id)}/trade-grades`,
  standings: (id: LeagueIdArg) => `${base(id)}/standings`,
  categoryRankings: (id: LeagueIdArg) => `${base(id)}/category-rankings`,
  categoryBreakdown: (id: LeagueIdArg, teamId: string | undefined, category: string) =>
    `${base(id)}/category-breakdown?teamId=${teamId}&category=${enc(category)}`,
  powerRankings: (id: LeagueIdArg, mode: string, topN?: number) =>
    `${base(id)}/power-rankings?mode=${mode}${topN != null && topN > 0 ? `&topN=${topN}` : ""}`,
  positionPowerRankings: (id: LeagueIdArg, mode: string) => `${base(id)}/power-rankings/positions?mode=${mode}`,
  freeAgents: (id: LeagueIdArg, p: LeagueFreeAgentsParams = {}) => {
    const sortBy = p.sortBy ?? "dynastyRank";
    const page = p.page ?? 1;
    const limit = p.limit ?? 25;
    const filters =
      (p.q ? `&q=${enc(p.q)}` : "") +
      (p.position && p.position !== "all" ? `&position=${enc(p.position)}` : "") +
      (p.team && p.team !== "all" ? `&team=${enc(p.team)}` : "") +
      (p.mlbLeague ? `&mlbLeague=${p.mlbLeague}` : "") +
      (p.prospectFilter ? `&prospectFilter=${p.prospectFilter}` : "");
    return `${base(id)}/free-agents?sortBy=${sortBy}&page=${page}&limit=${limit}${p.excludeDraftees ? "&excludeDraftees=1" : ""}${filters}`;
  },
  syncStatus: (id: LeagueIdArg) => `${base(id)}/sync-status`,
  morningBrief: (id: LeagueIdArg) => `${base(id)}/morning-brief`,
  projections: (id: LeagueIdArg, p: LeagueProjectionsParams) =>
    `${base(id)}/projections?lineup=${p.lineup}&streaming=${p.streaming}`,
  playoffOdds: (id: LeagueIdArg) => `${base(id)}/playoff-odds`,
  recordBook: (id: LeagueIdArg, includeIrregular: boolean) => `${base(id)}/record-book?includeIrregular=${includeIrregular}`,
  waiverAssistant: (id: LeagueIdArg) => `${base(id)}/waiver-assistant`,
  scoringSettings: (id: LeagueIdArg) => `${base(id)}/scoring-settings`,
  yahooAddUrl: (id: LeagueIdArg, playerId: string, playerName: string) =>
    `${base(id)}/yahoo-add-url?playerId=${enc(playerId)}&name=${enc(playerName)}`,

  // The league look (admin test, Nov 3 2026): the host's weekly matchups with category lines, and a team's stat lines.
  /** No week = the league's current (or last played) week. */
  matchups: (id: LeagueIdArg, week?: number | null) => `${base(id)}/matchups${week != null ? `?week=${week}` : ""}`,
  /** `span` is season | last30 | last14 | last7. */
  teamStats: (id: LeagueIdArg, teamId: string, span: string) => `${base(id)}/team-stats?team=${enc(teamId)}&span=${span}`,
  /** The Players board's read, ending in "?": the hosted board appends GET /fun/available's params (and `list`). */
  playersBoard: (id: LeagueIdArg) => `${base(id)}/players-board?`,

  // History (league-history tab)
  history: (id: LeagueIdArg) => `${base(id)}/history`,
  historyTeams: (id: LeagueIdArg) => `${base(id)}/history/teams`,
  historyPowerRankings: (id: LeagueIdArg, mode: string) => `${base(id)}/history/power-rankings?mode=${mode}`,
  /** `teamName` must already be URL-encoded by the caller (matches the
   *  pre-existing sites, which encode once and reuse the string). */
  historyRosterDates: (id: LeagueIdArg, encodedTeamName: string) => `${base(id)}/history/roster/${encodedTeamName}/dates`,
  historyRosterSnapshot: (id: LeagueIdArg, encodedTeamName: string, date: string) =>
    `${base(id)}/history/roster/${encodedTeamName}?date=${date}`,
  historyRosterDiff: (id: LeagueIdArg, encodedTeamName: string, from: string | null, to: string) =>
    `${base(id)}/history/roster/${encodedTeamName}/diff?from=${from}&to=${to}`,
  historyBackfillStatus: (id: LeagueIdArg) => `${base(id)}/history/backfill-status`,
  historyBackfill: (id: LeagueIdArg) => `${base(id)}/history/backfill`,
  historySync: (id: LeagueIdArg) => `${base(id)}/history/sync`,

  // Mock Draft v2 item 7a: the league's shape as a mock setup
  /** `keepers: "projected"` adds the member's projected keepers (the offseason Prep view's mock). */
  draftSetup: (id: LeagueIdArg, keepers?: "projected") => `${base(id)}/draft-setup${keepers === "projected" ? "?keepers=projected" : ""}`,
  /** `asFree` adds `asFree=1`, which only an admin's free preview sends (server/auth/pro.ts proAccessFor);
   *  `previewOff` adds `previewOff=1`, which only an admin's DraftMachine Preview off switch sends
   *  (server/auth/draftMachinePreview.ts). Neither set, the URL is the bare read as ever. */
  liveDraft: (id: LeagueIdArg, asFree = false, previewOff = false) => {
    const q = [asFree && "asFree=1", previewOff && "previewOff=1"].filter(Boolean).join("&");
    return `${base(id)}/live-draft${q ? `?${q}` : ""}`;
  },
  /** POST { playerIds }: the Live Draft queue as Fantrax ids, for the FanRanked Queue bookmark. */
  fantraxQueue: (id: LeagueIdArg) => `${base(id)}/live-draft/fantrax-queue`,
  liveDraftProfiles: (id: LeagueIdArg) => `${base(id)}/live-draft/profiles`,
  /** Projected Keepers (the offseason Live Draft tab's Prep for the Season view). */
  keeperProjection: (id: LeagueIdArg) => `${base(id)}/keeper-projection`,

  // Salary cap
  cap: (id: LeagueIdArg) => `${base(id)}/cap`,
  capSettings: (id: LeagueIdArg) => `${base(id)}/cap/settings`,
  capKeepers: (id: LeagueIdArg) => `${base(id)}/cap/keepers`,
  capKeepersLock: (id: LeagueIdArg) => `${base(id)}/cap/keepers/lock`,
  capContracts: (id: LeagueIdArg) => `${base(id)}/cap/contracts`,
  capContract: (id: LeagueIdArg, contractId: string) => `${base(id)}/cap/contracts/${contractId}`,
  capContractCut: (id: LeagueIdArg, contractId: string) => `${base(id)}/cap/contracts/${contractId}/cut`,
  capAdjustments: (id: LeagueIdArg) => `${base(id)}/cap/adjustments`,
  capAdjustment: (id: LeagueIdArg, adjustmentId: string) => `${base(id)}/cap/adjustments/${adjustmentId}`,
  capAdvance: (id: LeagueIdArg) => `${base(id)}/cap/advance`,
  /** Changes panel (shared league access Phase 2, item 4). */
  capAudit: (id: LeagueIdArg, limit = 100) => `${base(id)}/cap/audit?limit=${limit}`,

  // Mock Draft v2 item 7c: leaguemate priors (Pro)
  draftProfiles: (id: LeagueIdArg) => `${base(id)}/draft-profiles`,
  draftProfilesRefit: (id: LeagueIdArg) => `${base(id)}/draft-profiles/refit`,

  // Mutations
  sync: (id: LeagueIdArg) => `${base(id)}/sync`,
  makeDefault: (id: LeagueIdArg) => `${base(id)}/default`,
  /** PUT `{ archived }`: */
  archive: (id: LeagueIdArg) => `${base(id)}/archive`,
  setType: (id: LeagueIdArg) => `${base(id)}/type`,
  setPlayerPool: (id: LeagueIdArg) => `${base(id)}/player-pool`,
  setUserTeam: (id: LeagueIdArg, rosterId: string) => `${base(id)}/roster/${rosterId}/set-user-team`,
} as const;

type UrlFn = (...args: never[]) => string;
type KeyOf<F extends UrlFn> = (...args: Parameters<F>) => readonly [string];
const key = <F extends UrlFn>(fn: F): KeyOf<F> => ((...args) => [fn(...args)] as const) as KeyOf<F>;

/** Query keys: `[url]`, one per readable resource. */
export const leagueKeys = {
  list: key(leagueUrls.list),
  grades: key(leagueUrls.grades),
  homeCards: key(leagueUrls.homeCards),
  archived: key(leagueUrls.archived),
  detail: key(leagueUrls.detail),
  roster: key(leagueUrls.roster),
  myRoster: key(leagueUrls.myRoster),
  rosteredPlayers: key(leagueUrls.rosteredPlayers),
  tradeRoster: key(leagueUrls.tradeRoster),
  trades: key(leagueUrls.trades),
  assessment: key(leagueUrls.assessment),
  tradeGrades: key(leagueUrls.tradeGrades),
  standings: key(leagueUrls.standings),
  categoryRankings: key(leagueUrls.categoryRankings),
  categoryBreakdown: key(leagueUrls.categoryBreakdown),
  powerRankings: key(leagueUrls.powerRankings),
  positionPowerRankings: key(leagueUrls.positionPowerRankings),
  freeAgents: key(leagueUrls.freeAgents),
  syncStatus: key(leagueUrls.syncStatus),
  morningBrief: key(leagueUrls.morningBrief),
  projections: key(leagueUrls.projections),
  playoffOdds: key(leagueUrls.playoffOdds),
  recordBook: key(leagueUrls.recordBook),
  waiverAssistant: key(leagueUrls.waiverAssistant),
  matchups: key(leagueUrls.matchups),
  teamStats: key(leagueUrls.teamStats),
  historyTeams: key(leagueUrls.historyTeams),
  historyPowerRankings: key(leagueUrls.historyPowerRankings),
  historyRosterDates: key(leagueUrls.historyRosterDates),
  historyRosterSnapshot: key(leagueUrls.historyRosterSnapshot),
  historyRosterDiff: key(leagueUrls.historyRosterDiff),
  historyBackfillStatus: key(leagueUrls.historyBackfillStatus),
  cap: key(leagueUrls.cap),
  capAudit: key(leagueUrls.capAudit),
  draftSetup: key(leagueUrls.draftSetup),
  liveDraft: key(leagueUrls.liveDraft),
  liveDraftProfiles: key(leagueUrls.liveDraftProfiles),
  keeperProjection: key(leagueUrls.keeperProjection),
  draftProfiles: key(leagueUrls.draftProfiles),
} as const;

/** Predicates for prefix invalidation. TanStack's own partial matching works
 *  element-wise, so `invalidateQueries({ queryKey: ["/api/leagues"] })` only
 *  hits the list — everything under a league needs a string-prefix predicate.
 *  These reproduce the predicates the call sites used to inline. */
const firstKey = (queryKey: readonly unknown[]): string | null =>
  typeof queryKey[0] === "string" ? queryKey[0] : null;

export const leagueKeyPredicates = {
  /** Every `/api/leagues*` query (list, grades, every league). */
  any: (queryKey: readonly unknown[]) => firstKey(queryKey)?.startsWith("/api/leagues") ?? false,
  /** Every query under one league (`/api/leagues/:id...`). Same `startsWith`
   *  the sites used; ids are UUIDs so a shorter id can't shadow a longer one. */
  league: (id: LeagueIdArg) => (queryKey: readonly unknown[]) =>
    firstKey(queryKey)?.startsWith(base(id)) ?? false,
  /** Every history query for one league (`/api/leagues/:id/history...`). */
  leagueHistory: (id: LeagueIdArg) => (queryKey: readonly unknown[]) =>
    firstKey(queryKey)?.startsWith(`${base(id)}/history`) ?? false,
  /** Every projections query for one league (any lineup/streaming combo). */
  leagueProjections: (id: LeagueIdArg) => (queryKey: readonly unknown[]) =>
    firstKey(queryKey)?.startsWith(`${base(id)}/projections`) ?? false,
};

/**
 * Which league a short number belongs to (useLeagueRouteId). The first element is still the URL, so the default
 * query function fetches it, but it is not leagueKeys.detail(): on one cache entry, a failed lookup and the page's
 * league query refetch each other in a loop.
 */
export const leagueNumberLookupKey = (leagueNumber: string) => [leagueUrls.detail(leagueNumber), "lookup"] as const;

