/**
 * The League History hub's place in the address bar (League History hub, Oct 14 2026). The rules live in
 * ./historyRoute; these hooks read and write the link with them.
 *
 * - useHistoryRoute: the hub's place and its setter. A view change pushes a history entry (Back returns to the last
 *   view); a season stepper, a viewer tab or a Trades filter replaces the entry.
 * - openHistory: go to the hub from anywhere on the league page (the openLeagueView pattern): the tab moves, then
 *   the hub opens at that place.
 * - useLegacyHistoryLink: an old Record Book, Awards or Season History link opens the hub. The FIRST hook in each
 *   shell, so the tab hook reads the rewritten link.
 * - useDropHistoryParams: the hub's params leave the link once the tab is another.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_HISTORY_ROUTE, historyRouteFrom, historySearch, legacyHistorySearch, nextHistoryRoute, withoutHistoryParams, type HistoryRoute } from "./historyRoute";
import { hereWith, useLinkSearch } from "./linkSearch";

export const HISTORY_ROUTE_EVENT = "fr:history-route";

export type SetHistoryRoute = (next: Partial<HistoryRoute>, opts?: { push?: boolean; state?: Record<string, unknown> }) => void;

/** History-state keys that count how many hub entries sit above the list a Back returns to: a season opened from the
 *  Seasons list, a card opened from All-Time Standings (and a rival's card from that card). */
export const HUB_BACK_KEYS = ["historySeason", "historyTeam"] as const;
export type HubBackKey = (typeof HUB_BACK_KEYS)[number];

/** A pushed entry's state: the entry it leaves, without the hub's back keys (a back key belongs to the entry that
 *  names it, never to the entries pushed after it), plus what the push names, on the History tab. */
export function pushedHubState(cur: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = cur && typeof cur === "object" ? { ...(cur as Record<string, unknown>) } : {};
  for (const k of HUB_BACK_KEYS) delete out[k];
  return { ...out, ...extra, tab: "history" };
}

/** How many hub entries this one sits above its list; 0 when the hub did not open it (a reload of an old link,
 *  openHistory). `true` reads as 1. */
export function hubBackDepth(key: HubBackKey): number {
  try {
    const v: unknown = window.history.state?.[key];
    if (v === true) return 1;
    return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0;
  } catch { return 0; }
}

/** The state for one more place above the same list (a rival's card pushed from a card): the depth plus one when the
 *  hub opened this place; nothing when it did not (openHistory, a reload), so Back from the new place still shows the
 *  list in place rather than landing on the place it left. */
export function deeperInHub(key: HubBackKey): Record<string, number> {
  const depth = hubBackDepth(key);
  return depth > 0 ? { [key]: depth + 1 } : {};
}

/** Back to the list: history.go(-depth) when the hub opened this place, so the list keeps its scroll; else `patch` in
 *  place. */
export function backInHub(setRoute: SetHistoryRoute, key: HubBackKey, patch: Partial<HistoryRoute>): void {
  const depth = hubBackDepth(key);
  if (depth > 0) {
    try { window.history.go(-depth); return; } catch { /* no history */ }
  }
  setRoute(patch);
}

/** The hub's place, and a setter that writes it over the current one. */
export function useHistoryRoute(): [HistoryRoute, SetHistoryRoute] {
  const search = useLinkSearch(HISTORY_ROUTE_EVENT);
  const route = useMemo(() => historyRouteFrom(search), [search]);
  const setRoute = useCallback<SetHistoryRoute>((next, opts) => writeHistoryRoute(next, opts), []);
  return [route, setRoute];
}

/** The hook's setter: `next` written over the hub's place in the link, as a new entry (`push`) or over this one. A
 *  replace keeps the entry's own state, so a step inside a season keeps its way back. */
export function writeHistoryRoute(next: Partial<HistoryRoute>, opts: { push?: boolean; state?: Record<string, unknown> } = {}): void {
  try {
    const r = nextHistoryRoute(historyRouteFrom(window.location.search), next);
    const url = hereWith(historySearch(window.location.search, r));
    if (opts.push) window.history.pushState(pushedHubState(window.history.state, opts.state), "", url);
    else window.history.replaceState({ ...(window.history.state ?? {}), ...(opts.state ?? {}) }, "", url);
    window.dispatchEvent(new Event(HISTORY_ROUTE_EVENT));
  } catch { /* no window */ }
}

/** Open the hub at `next` (the rest at its defaults) from anywhere on the league page: one history entry, the tab moves,
 *  and the page starts at its top (the links that open it sit low on the League tab). */
export function openHistory(next: Partial<HistoryRoute>): void {
  try {
    const url = hereWith(historySearch(window.location.search, { ...DEFAULT_HISTORY_ROUTE, ...next }));
    window.history.pushState({ tab: "history" }, "", url);
    window.dispatchEvent(new PopStateEvent("popstate", { state: { tab: "history" } }));
    window.dispatchEvent(new Event(HISTORY_ROUTE_EVENT));
    window.scrollTo(0, 0);
  } catch { /* no window */ }
}

/** An old link to a screen the hub replaced opens the hub, rewritten before anything reads the link. Call it first. */
export function useLegacyHistoryLink(): void {
  useState(() => {
    try {
      const s = legacyHistorySearch(window.location.search);
      if (s != null) window.history.replaceState(window.history.state, "", hereWith(s));
    } catch { /* server render or no history */ }
    return 0;
  });
}

/** The hub's params leave the link while another tab is open, so a reload or a shared link lands clean. `keep` names
 *  the ones the open tab reads too (the Front Office's `season` and `team`); a constant per tab, so the tab alone
 *  decides when this runs. */
export function useDropHistoryParams(tab: string, keep: readonly string[] = []): void {
  useEffect(() => {
    if (tab === "history") return;
    try {
      const s = withoutHistoryParams(window.location.search, keep);
      if (s != null) window.history.replaceState(window.history.state, "", hereWith(s));
    } catch { /* no history */ }
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
}
