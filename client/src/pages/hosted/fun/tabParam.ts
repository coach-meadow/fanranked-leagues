import { useCallback, useEffect, useRef, useState } from "react";
import { LEAGUE_STEP_PARAM } from "@shared/hosted/pageLinks";
/**
 * A league link may name the tab to open (`?tab=league`), which is how
 * Discord posts (plan 7.3) and emails land on the right screen. Unknown
 * tabs fall back to the shell's own default. `alias` sends a tab this league
 * does not offer to the one that opens in its place (roto: matchups -> league).
 */
export function tabFromUrl<T extends string>(allowed: readonly string[], fallback: T, alias: Readonly<Record<string, string>> = {}): T {
  try {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && Object.prototype.hasOwnProperty.call(alias, t)) return alias[t] as T;
    if (t && allowed.includes(t)) return t as T;
  } catch { /* server render or no window */ }
  return fallback;
}

/**
 * Tabs live in the URL (hardening plan 1.5): a tab change pushes ?tab=, so Back
 * returns to the last tab and a reload keeps the one you were on.
 */
export function useTabState<T extends string>(allowed: readonly string[], fallback: T, alias: Readonly<Record<string, string>> = {}): [T, (t: T) => void] {
  const [tab, setTabState] = useState<T>(() => tabFromUrl(allowed, fallback, alias));
  const key = allowed.join("|");
  const aliasKey = JSON.stringify(alias);
  useEffect(() => {
    const onPop = () => setTabState(tabFromUrl(allowed, fallback, alias));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [key, fallback, aliasKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = useCallback((to: T) => {
    const t = (Object.prototype.hasOwnProperty.call(alias, to) ? alias[to] : to) as T;
    setTabState(t);
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.get("tab") !== t) { u.searchParams.set("tab", t); window.history.pushState({ tab: t }, "", u.toString()); }
    } catch { /* no window */ }
  }, [aliasKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return [tab, setTab];
}

/**
 * A League tab sub-view in the link (claims management, Oct 10 2026): `?tab=league&view=waivers` opens the Waivers
 * panel. Read once when the page opens; `openLeagueView` moves there from inside the app. `views` names the screen
 * a tab the league does not offer opens on (leagueTabs aliasViews: `?tab=draft` is the Draft screen).
 */
export function viewFromUrl(views: Readonly<Record<string, string>> = {}, search?: string): string | null {
  try {
    const u = new URLSearchParams(search ?? window.location.search);
    const tab = u.get("tab");
    if (tab === "league") return u.get("view");
    return tab && Object.prototype.hasOwnProperty.call(views, tab) ? views[tab] : null;
  } catch { return null; }
}

/**
 * `search` with a tab the league does not offer written as the tab and screen that open in its place
 * (`?tab=draft` -> `?tab=league&view=draft`), or null when the link names no such tab. So a reload, Back and a copied
 * link all agree with what the page shows.
 */
export function aliasedSearch(search: string, alias: Readonly<Record<string, string>>, views: Readonly<Record<string, string>> = {}): string | null {
  const p = new URLSearchParams(search);
  const tab = p.get("tab");
  if (!tab || !Object.prototype.hasOwnProperty.call(alias, tab)) return null;
  p.set("tab", alias[tab]);
  if (alias[tab] === "league" && Object.prototype.hasOwnProperty.call(views, tab) && !p.get("view")) p.set("view", views[tab]);
  return `?${p.toString()}`;
}

/** Rewrites an aliased tab in the link once, on arrival (see aliasedSearch). */
export function useAliasedLink(alias: Readonly<Record<string, string>>, views: Readonly<Record<string, string>>): void {
  useEffect(() => {
    try {
      const s = aliasedSearch(window.location.search, alias, views);
      if (s != null) window.history.replaceState(window.history.state, "", `${window.location.pathname}${s}${window.location.hash}`);
    } catch { /* no window */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The trade a link names (`?trade=<id>`, every trade notification), or null. */
export function tradeFromUrl(search?: string): string | null {
  try { return new URLSearchParams(search ?? window.location.search).get("trade") || null; } catch { return null; }
}

/**
 * The link each Back or Forward (or a jump's popstate) landed on, read as it happened. The page's listeners run one by
 * one and React draws between them, so by the time a later listener runs, an earlier one's redraw may have rewritten
 * the link (clearViewParam takes `view` off it when the League tab draws with no screen open). Listening from the moment
 * this module loads, ahead of every component, it reads the link first.
 */
let poppedSearch: string | null = null;
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("popstate", () => { poppedSearch = window.location.search; }, true);
}
/** The link the last history move landed on (the link as it is, before any). */
export function searchAtPop(): string {
  try { return poppedSearch ?? window.location.search; } catch { return ""; }
}

const VIEW_EVENT = "fr:league-view";

/** The League screen a jump's link names (`?tab=league&view=draft`), or null. goWithin opens it with openLeagueView. */
export function viewOfHref(href: string): string | null {
  const q = new URLSearchParams(href.replace(/^\?/, ""));
  return q.get("tab") === "league" ? q.get("view") || null : null;
}

/** Go to a League sub-view from anywhere on the league page (a toast's link): the tab moves, then the view opens. The
 *  entry names the screen (`leagueView`), so the phone's screen takes this entry as its own instead of adding a second
 *  (one Back closes it, and goes back to where it was opened from). */
export function openLeagueView(view: string): void {
  try {
    const u = new URL(window.location.href);
    u.searchParams.set("tab", "league");
    u.searchParams.set("view", view);
    window.history.pushState({ tab: "league", leagueView: view }, "", u.toString());
    window.dispatchEvent(new PopStateEvent("popstate", { state: { tab: "league", leagueView: view } }));
    window.dispatchEvent(new CustomEvent(VIEW_EVENT, { detail: view }));
  } catch { /* no window */ }
}

/**
 * How a phone League screen meets the history entry it opens on: `push` one of its own (opened on the page, or by a
 * link the page arrived on, so Back closes it to the League tab), `mark` the entry openLeagueView just pushed for it
 * (one entry, so one Back returns to where it was opened from, Commissioner Tools included), or `keep` an entry that
 * already is the screen's (Forward back onto it). Pure.
 */
export function screenEntry(state: unknown, urlView: string | null, screen: string): "push" | "mark" | "keep" {
  const s = state && typeof state === "object" ? (state as Record<string, unknown>) : {};
  if (urlView !== screen) return "push";
  if (s.leagueScreen) return "keep";
  return s.leagueView === screen ? "mark" : "push";
}

/** The Settings tab's page a link names: League Settings for a commissioner when it says `settings=league`, or names a
 *  step (`group`, as Commissioner Tools and every step write it) with no `settings`; else My Team. Null when the link
 *  is not on the Settings tab (another tab's link leaves the Settings page as it is). */
export function settingsPageOf(search: string, isCommissioner: boolean): "team" | "league" | null {
  const q = new URLSearchParams(search);
  if (q.get("tab") !== "settings") return null;
  const league = q.get("settings") === "league" || (!q.has("settings") && !!q.get("group"));
  return league && isCommissioner ? "league" : "team";
}

/** `search` naming a Settings page: League Settings as settingsHref writes it, My Team with no League Settings step
 *  left in it. Null when it already says so. */
export function searchWithSettingsPage(search: string, page: "team" | "league"): string | null {
  const q = new URLSearchParams(search);
  const before = q.toString();
  if (page === "league") q.set("settings", "league");
  else for (const k of ["settings", "group", "section"]) q.delete(k);
  const next = q.toString();
  return next === before ? null : next ? `?${next}` : "";
}

/**
 * Where a jump inside the league page lands (goWithin): `current` with the tab, settings, group and section that
 * `href` names (a key `href` leaves out is dropped), and the history state for that entry. The state carries only the
 * tab, never the flags a phone screen keys its Back off (leagueScreen, matchupScreen, tradeReport), so the screen the
 * jump started from closes rather than staying up over the tab it jumped to.
 */
export function withinTarget(href: string, current: string): { url: string; state: { tab?: string } } {
  const q = new URLSearchParams(href.replace(/^\?/, ""));
  const u = new URL(current);
  // `discordSetup` and `guild` are the Connect a Discord Server flow's step and server (DiscordSetup.tsx): a jump that
  // does not name them leaves the flow. `step` names a League tab card's step to bring into view (LEAGUE_STEP_PARAM).
  for (const k of ["tab", "settings", "group", "section", "discordSetup", "guild", LEAGUE_STEP_PARAM]) { const v = q.get(k); if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
  const tab = q.get("tab");
  return { url: u.toString(), state: tab ? { tab } : {} };
}

const STEP_EVENT = "fr:league-step";

/** The card step a jump's link names (`?tab=league&step=fantrax-helper`), or null. */
export function stepOfHref(href: string): string | null {
  return new URLSearchParams(href.replace(/^\?/, "")).get(LEAGUE_STEP_PARAM) || null;
}

/** Does a jump to a card's step leave the page where it is (the same tab and settings, only the step named)? Then goWithin adds no history entry. */
export function stepStaysHere(href: string, current: string): boolean {
  if (!stepOfHref(href)) return false;
  const bare = (url: string) => { const u = new URL(url); u.searchParams.delete(LEAGUE_STEP_PARAM); return u.toString(); };
  return bare(withinTarget(href, current).url) === bare(current);
}

/** Ask the League tab to bring a card's step into view (goWithin, for a link that names one). */
export function requestLeagueStep(step: string): void {
  try { window.dispatchEvent(new CustomEvent(STEP_EVENT, { detail: step })); } catch { /* no window */ }
}

/** The step this page's link names, taken off the link so a reload or a tab change does not ask again. */
export function takeStepFromUrl(): string | null {
  const step = paramFromUrl(LEAGUE_STEP_PARAM);
  if (!step) return null;
  try { const url = urlWithParam(LEAGUE_STEP_PARAM, null); if (url != null) window.history.replaceState(window.history.state, "", url); } catch { /* no window */ }
  return step;
}

/** Calls `onStep` when a link asks for a card's step while the card is on the page (see requestLeagueStep). */
export function useLeagueStepRequests(onStep: (step: string) => void): void {
  const ref = useRef(onStep);
  useEffect(() => { ref.current = onStep; });
  useEffect(() => {
    const on = (e: Event) => ref.current(String((e as CustomEvent).detail ?? ""));
    window.addEventListener(STEP_EVENT, on);
    return () => window.removeEventListener(STEP_EVENT, on);
  }, []);
}

/** Jump to a tab and settings group (and section) inside the league page: write the query, then let the tab and group
 *  hooks re-read it. The entry drops the phone screen flags (withinTarget), so a link on a League screen (Season
 *  History, Dues) closes that screen instead of leaving it up over the tab it opened. A link that names a card's step
 *  (the Fantrax Helper's, FANTRAX_HELPER_STEP_HREF) asks the League tab to bring it into view instead of going to the top. */
export function goWithin(href: string) {
  try {
    // VW3: a link that names a League screen (the Draft row's, `?tab=league&view=draft`) opens that screen. The League
    // tab alone would go nowhere: the checklist already sits at its top.
    const view = viewOfHref(href);
    if (view) { openLeagueView(view); return; }
    const step = stepOfHref(href);
    // A link to a card's step on the tab already showing (the checklist's Helper row, on the League tab) goes nowhere: the card brings its step into view.
    if (step && stepStaysHere(href, window.location.href)) { requestLeagueStep(step); return; }
    const { url, state } = withinTarget(href, window.location.href);
    window.history.pushState(state, "", url);
    window.dispatchEvent(new PopStateEvent("popstate", { state }));
    if (step) requestLeagueStep(step);
    else window.scrollTo({ top: 0 });
  } catch { /* no window */ }
}

/** Take `view` off the link once its screen closes, so a reload lands on the League home. */
export function clearViewParam(): void {
  try {
    const u = new URL(window.location.href);
    if (!u.searchParams.has("view")) return;
    u.searchParams.delete("view");
    window.history.replaceState(window.history.state, "", u.toString());
  } catch { /* no window */ }
}

/** Calls `onView` when something on the page asks for a League sub-view (see openLeagueView). */
export function useLeagueViewRequests(onView: (view: string) => void): void {
  const ref = useRef(onView);
  useEffect(() => { ref.current = onView; });
  useEffect(() => {
    const on = (e: Event) => ref.current(String((e as CustomEvent).detail ?? ""));
    window.addEventListener(VIEW_EVENT, on);
    return () => window.removeEventListener(VIEW_EVENT, on);
  }, []);
}

/** A link param's value, or null when it is missing or `valid` turns it down. */
export function paramFromUrl(name: string, valid?: (v: string) => boolean, search?: string): string | null {
  try {
    const v = new URLSearchParams(search ?? window.location.search).get(name);
    return v && (!valid || valid(v)) ? v : null;
  } catch { return null; }
}

/** `search` with `?name=next` written in (null drops it), or null when the link already says so. */
export function searchWithParam(search: string, name: string, next: string | null): string | null {
  const p = new URLSearchParams(search);
  if ((p.get(name) || null) === next) return null;
  if (next == null) p.delete(name); else p.set(name, next);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** This page's link with `?name=next` written in (null drops it), or null when the link already says so. */
export function urlWithParam(name: string, next: string | null): string | null {
  try {
    const s = searchWithParam(window.location.search, name, next);
    return s == null ? null : `${window.location.pathname}${s}${window.location.hash}`;
  } catch { return null; }
}

/**
 * One piece of page state in the link (L22, Oct 11 2026): the chosen day, the open matchup, a standings view.
 * A change pushes a history entry (Back returns to the last value, a shared link opens it); `replace` rewrites
 * the current entry instead, for closing a view on the way to another screen. `state` is merged into the
 * pushed entry's history state, so a screen that keys its Back off history state keeps working.
 */
export function useUrlParam(name: string, valid?: (v: string) => boolean): [string | null, (next: string | null, opts?: { replace?: boolean; state?: Record<string, unknown> }) => void] {
  const [value, setValue] = useState<string | null>(() => paramFromUrl(name, valid));
  const validRef = useRef(valid);
  useEffect(() => { validRef.current = valid; });
  useEffect(() => {
    const onPop = () => setValue(paramFromUrl(name, validRef.current));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [name]);
  const set = useCallback((next: string | null, opts: { replace?: boolean; state?: Record<string, unknown> } = {}) => {
    setValue(next);
    try {
      const url = urlWithParam(name, next);
      if (url == null) return;
      if (opts.replace) window.history.replaceState(window.history.state, "", url);
      else window.history.pushState({ ...(window.history.state ?? {}), ...(opts.state ?? {}) }, "", url);
    } catch { /* no window */ }
  }, [name]);
  return [value, set];
}
