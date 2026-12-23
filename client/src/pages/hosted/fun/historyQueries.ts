/**
 * League History reads in parts: the season list and one past season's summary, matchups and pages of
 * moves, and the Teams view's All-Time Standings and each franchise's card, each its own
 * version-keyed read (server/hosted/historyParts.ts), so a repeat read is a 304 and a season's cards never wait on its
 * draft or rosters. The keys are ./prefetch's builders, all under /history/, so invalidating
 * "/history" refetches them. Switching seasons keeps the last one on screen until the next lands, so the cards dim (SeasonBody) rather than blank.
 */
import { useMemo } from "react";
import { useQuery, useQueryClient, keepPreviousData, type QueryClient } from "@tanstack/react-query";
import type { SeasonDraftResponse, SeasonMatchupsResponse, SeasonMovesResponse, SeasonRostersResponse, SeasonSummaryResponse, SeasonsListResponse } from "@shared/hosted/historyParts";
import type { FranchiseCardResponse, TeamsListResponse } from "@shared/hosted/franchiseHistory";
import type { DraftHistoryDetail, DraftHistoryList } from "@shared/hosted/draftHistory";
import type { MovesQuery } from "@shared/hosted/historyMoves";
import type { RecordBookResponse } from "@shared/hosted/recordBook";
import type { SeasonAwardsResponse } from "@shared/hosted/seasonAwards";
import { awardsKey, draftDetailKey, draftListKey, historySeasonsKey, historyTeamKey, historyTeamsKey, prefetchKey, recordsKey, seasonMovesKey, seasonPartKey, type IntentProps } from "./prefetch";
import { FranchiseCard, LeagueHistoryHub } from "./lazyParts";
import { errStatus } from "@/lib/errMsg";

const SEASON_STALE_MS = 10 * 60_000;

/** The season list: every archived season with its podium and source, the titles, and the league's own season.
 *  `retryOnMount: false` keeps a refused or failed list as it is when the reader mounts, rather than reading it again;
 *  left out, the query client's default applies. */
export function useHistorySeasons(leagueId: string, opts: { retryOnMount?: boolean } = {}) {
  return useQuery<SeasonsListResponse>({ queryKey: [historySeasonsKey(leagueId)], staleTime: 60_000, ...opts });
}

/** A member, as League History reads the season list: the server refuses a visitor to a public league the list (403,
 *  members only), and every other answer, another error included, is a member's. The hub's views and the League tab's
 *  League History card both decide by this. */
export function historyMember(listError: unknown): boolean {
  return errStatus(listError) !== 403;
}

/** What League History holds for a visitor, said where they see it: the hub and the League tab's card (TEAM-16). */
export const HISTORY_VISITOR_LINE = "Every trade the league has made, with what each side got. Seasons, records and teams are for the league's members.";

/** One past season's summary: standings, regular-season lines, bracket, podium, weeks and tabs. No season: no read. */
export function useSeasonSummary(leagueId: string, season: number | null) {
  return useQuery<SeasonSummaryResponse>({ queryKey: [seasonPartKey(leagueId, season ?? 0, "summary")], enabled: season != null, staleTime: SEASON_STALE_MS, placeholderData: keepPreviousData });
}

/** One past season's matchups, every week's games. No season: no read. */
export function useSeasonMatchups(leagueId: string, season: number | null) {
  return useQuery<SeasonMatchupsResponse>({ queryKey: [seasonPartKey(leagueId, season ?? 0, "matchups")], enabled: season != null, staleTime: SEASON_STALE_MS, placeholderData: keepPreviousData });
}

/** One past season's draft, every pick (null when none is stored). */
export function useSeasonDraft(leagueId: string, season: number) {
  return useQuery<SeasonDraftResponse>({ queryKey: [seasonPartKey(leagueId, season, "draft")], staleTime: SEASON_STALE_MS, placeholderData: keepPreviousData });
}

/** One past season's closing rosters, every team (null when none are stored). */
export function useSeasonRosters(leagueId: string, season: number) {
  return useQuery<SeasonRostersResponse>({ queryKey: [seasonPartKey(leagueId, season, "rosters")], staleTime: SEASON_STALE_MS, placeholderData: keepPreviousData });
}

/** One page of a past season's moves as cards, with the counts per tab, the team list and the page window. */
export function useSeasonMoves(leagueId: string, season: number, q: MovesQuery) {
  return useQuery<SeasonMovesResponse>({ queryKey: [seasonMovesKey(leagueId, season, q)], staleTime: SEASON_STALE_MS, placeholderData: keepPreviousData });
}

// A past season's awards and record book (League History PR 7c, Final's Season Awards and Season Marks) keep no
// previous data: last season's awards must never sit under this season's podium.

/** One past season's awards, standings and team of the week (GET /awards?season=). */
export function useSeasonAwards(leagueId: string, season: number) {
  return useQuery<SeasonAwardsResponse>({ queryKey: [awardsKey(leagueId, season)], staleTime: SEASON_STALE_MS });
}

/** One past season's record book (GET /records?season=). `enabled: false` reads nothing. */
export function useSeasonRecords(leagueId: string, season: number, o: { enabled?: boolean } = {}) {
  return useQuery<RecordBookResponse>({ queryKey: [recordsKey(leagueId, { season })], staleTime: SEASON_STALE_MS, enabled: o.enabled ?? true });
}

/** Every finished draft, newest first (members only). `enabled: false` reads nothing. */
export function useDraftHistory(leagueId: string, o: { enabled?: boolean } = {}) {
  return useQuery<DraftHistoryList>({ queryKey: [draftListKey(leagueId)], staleTime: 60_000, enabled: o.enabled ?? true });
}

/** One draft, every pick. No placeholder from the last one: a draft's picks never show under another's name. */
export function useDraftHistoryDetail(leagueId: string, draftId: string) {
  return useQuery<DraftHistoryDetail>({ queryKey: [draftDetailKey(leagueId, draftId)], staleTime: SEASON_STALE_MS });
}

/** Handlers for a link that opens the League History hub: a pointer over, a press on, or focus on it fetches the hub's
 *  code and the season list, so the hub opens on its list. A list the server refused (a visitor to a public league:
 *  members only) or failed is left alone: fetching it again would put every card that reads it back in its loading
 *  state, the link under the pointer with it. The hub's own read tries again when it opens. */
export function historyIntentProps(qc: QueryClient, leagueId: string): IntentProps {
  const go = () => {
    LeagueHistoryHub.preload().catch(() => { /* retried on render */ });
    const key = historySeasonsKey(leagueId);
    if (qc.getQueryState([key])?.status !== "error") prefetchKey(qc, key);
  };
  return { onPointerEnter: go, onPointerDown: go, onFocus: go };
}

export function useHistoryIntent(leagueId: string): IntentProps {
  const qc = useQueryClient();
  return useMemo(() => historyIntentProps(qc, leagueId), [qc, leagueId]);
}

/** All-Time Standings: every current franchise's row, the teams that left, and what the totals count (members only). */
export function useHistoryTeams(leagueId: string) {
  return useQuery<TeamsListResponse>({ queryKey: [historyTeamsKey(leagueId)], staleTime: 60_000 });
}

/** One franchise's card by its key. No key: no read. No placeholder from the last card: a card for one team never shows
 *  under another team's link (a rival's chevron prefetches on intent, so a switch usually lands warm). */
export function useHistoryTeam(leagueId: string, key: string | null) {
  return useQuery<FranchiseCardResponse>({ queryKey: [historyTeamKey(leagueId, key ?? "")], enabled: key != null, staleTime: SEASON_STALE_MS });
}

/** Handlers for a link that opens a franchise's card in the hub (the Team tab's Franchise History): a pointer over, a
 *  press on, or focus on it fetches the hub's and the card's code, All-Time Standings and the card. */
export function franchiseHistoryIntentProps(qc: QueryClient, leagueId: string, key: string | null): IntentProps {
  const go = () => {
    LeagueHistoryHub.preload().catch(() => { /* retried on render */ });
    FranchiseCard.preload().catch(() => { /* retried on render */ });
    prefetchKey(qc, historyTeamsKey(leagueId));
    if (key) prefetchKey(qc, historyTeamKey(leagueId, key));
  };
  return { onPointerEnter: go, onPointerDown: go, onFocus: go };
}

export function useFranchiseHistoryIntent(leagueId: string, key: string | null): IntentProps {
  const qc = useQueryClient();
  return useMemo(() => franchiseHistoryIntentProps(qc, leagueId, key), [qc, leagueId, key]);
}
