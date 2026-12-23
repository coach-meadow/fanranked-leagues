/**
 * Prefetch on intent (speed pass, Sep 26 2026): a pointer over, a press on, or
 * focus on a team link, a player name, a matchup card or the next day's arrow
 * starts that screen's read, so the tap opens on data already in the cache.
 *
 * Keys are the exact strings the screens read (the default query function
 * fetches the key as the URL), so a prefetch lands in the entry the screen
 * uses. A key already cached is left alone (the default staleTime is Infinity),
 * and one prefetched in the last few seconds is skipped.
 */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { movesQueryString, type MovesQuery } from "@shared/hosted/historyMoves";
import type { HistoryPartName } from "@shared/hosted/historyParts";

const DEDUPE_MS = 3_000;
const recent = new Map<string, number>();

/** True when the key was asked for inside the dedupe window; records the ask otherwise. */
export function seenRecently(key: string, now = Date.now(), windowMs = DEDUPE_MS): boolean {
  const last = recent.get(key);
  if (last != null && now - last < windowMs) return true;
  recent.set(key, now);
  if (recent.size > 400) for (const [k, t] of Array.from(recent)) if (now - t >= windowMs) recent.delete(k);
  return false;
}

export function prefetchKey(qc: QueryClient, key: string | null | undefined): void {
  if (!key || seenRecently(key)) return;
  const state = qc.getQueryState([key]);
  if (state?.data !== undefined || state?.fetchStatus === "fetching") return;
  void qc.prefetchQuery({ queryKey: [key] });
}

export interface IntentProps { onPointerEnter: () => void; onPointerDown: () => void; onFocus: () => void }

/** Handlers for an element whose tap opens `key` (or several keys). */
export function intentProps(qc: QueryClient, keys: string | null | undefined | Array<string | null | undefined> | (() => string | null | undefined | Array<string | null | undefined>)): IntentProps {
  const go = () => {
    const k = typeof keys === "function" ? keys() : keys;
    for (const one of Array.isArray(k) ? k : [k]) prefetchKey(qc, one);
  };
  return { onPointerEnter: go, onPointerDown: go, onFocus: go };
}

/** The hook form: `const intent = useIntent(); <button {...intent(key)} />`. */
export function useIntent(): (keys: Parameters<typeof intentProps>[1]) => IntentProps {
  const qc = useQueryClient();
  return (keys) => intentProps(qc, keys);
}

// ── Keys the league screens read ─────────────────────────────────────────────

const base = (leagueId: string) => `/api/hosted/leagues/${leagueId}`;

/** A team's day view as DayView reads it on the default stat range. */
export const teamDayKey = (leagueId: string, date: string, franchiseId?: string | null) =>
  `${base(leagueId)}/fun/team-day?date=${date}${franchiseId ? `&franchiseId=${franchiseId}` : ""}`;

/** The player profile the name opens. */
export const playerProfileKey = (leagueId: string, playerId: string) => `${base(leagueId)}/fun/player/${playerId}/profile`;

/** The matchup recap or preview the sheet and the detail read: the recap once the week has started. */
export function matchupRecapKey(leagueId: string, m: { id?: string | null; status?: string | null; startsOn?: string | null }, today: string): string | null {
  if (!m?.id || m.id === "none") return null;
  const started = m.status === "final" || (!!m.startsOn && String(m.startsOn).slice(0, 10) <= today);
  return `${base(leagueId)}/matchups/${m.id}/${started ? "recap" : "preview"}`;
}

/** The Record Book: this season's, every season's with `scope: "all"`, or one past season's with `season` (League
 *  History PR 7c). */
export const recordsKey = (leagueId: string, o: { scope?: "all"; season?: number } = {}) => `${base(leagueId)}/records${o.scope === "all" ? "?scope=all" : o.season != null ? `?season=${o.season}` : ""}`;

/** This season's awards, or one past season's (League History PR 7c). */
export const awardsKey = (leagueId: string, season?: number) => `${base(leagueId)}/awards${season != null ? `?season=${season}` : ""}`;

// League History in parts: every key sits under /history/, so invalidating "/history" catches them all.

/** The League History season list (GET /history/seasons): the hub's list and the League tab's season picker. */
export const historySeasonsKey = (leagueId: string) => `${base(leagueId)}/history/seasons`;

/** One part of one past season: its summary, matchups, draft or rosters. */
export const seasonPartKey = (leagueId: string, season: number, part: HistoryPartName) => `${base(leagueId)}/history/${season}/${part}`;

/** One page of a past season's moves, by its canonical query (movesQueryString), so two reads of the same page share
 *  one entry. */
export const seasonMovesKey = (leagueId: string, season: number, q: MovesQuery) => `${base(leagueId)}/history/${season}/moves?${movesQueryString(q)}`;

/** All-Time Standings: every franchise's row and the coverage. */
export const historyTeamsKey = (leagueId: string) => `${base(leagueId)}/history/teams`;

/** The Drafts view's list, and one draft with every pick (GET /history/drafts, /history/drafts/:id). */
export const draftListKey = (leagueId: string) => `${base(leagueId)}/history/drafts`;
export const draftDetailKey = (leagueId: string, draftId: string) => `${draftListKey(leagueId)}/${draftId}`;

/** One franchise's card (GET /history/teams/:key) by its franchise key: a current franchise's id, or a team that
 *  left ("g:...", "t:...", ...), encoded for the path. */
export const historyTeamKey = (leagueId: string, key: string) => `${base(leagueId)}/history/teams/${encodeURIComponent(key)}`;

/** The league's trade history (GET /trade-history): the Trades view's list and the Franchise Card's Trade Balance. */
export const tradeHistoryKey = (leagueId: string) => `${base(leagueId)}/trade-history`;

/** A team's trophy case (GET /fun/trophies): the My Team rail's Trophy Case and the Franchise Card's This Season. */
export const trophiesKey = (leagueId: string, franchiseId: string) => `${base(leagueId)}/fun/trophies?franchiseId=${franchiseId}`;

/** A team's trophy share card (GET /fun/trophies/card.png), as ShareCardButton fetches it: the rail's Trophy Case and
 *  the Franchise Card share the same PNG. */
export const trophyCardPath = (leagueId: string, franchiseId: string) => `${base(leagueId)}/fun/trophies/card.png?franchiseId=${franchiseId}`;
