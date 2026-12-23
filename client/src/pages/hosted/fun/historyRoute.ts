/**
 * Where the League History hub is, in the link (League History hub, Oct 14 2026): the view (Seasons, Drafts, Records,
 * Teams, Trades), the draft open in Drafts and its tab, the season open in the Season Viewer (or the year the Record Book narrows to), its tab and its Matchups
 * week, the team (the Franchise Card open in Teams, or the Trades owner filter; League History PR 9c) and the Trades
 * filters. Pure: the hub's hook
 * (useHistoryRoute) reads and writes the address bar through these, so every rule here tests without a window.
 *
 * Old links keep working: the League tab's Record Book, Awards and Season History screens, and the desktop standings'
 * Record Book view, now open the hub (legacyHistorySearch). Leaving the tab drops the hub's params (withoutHistoryParams);
 * closing a trade report over the Trades view keeps its filters (withoutReport).
 */
import { SEASON_TABS, parseSeasonYear, type SeasonTab } from "@shared/hosted/seasonView";
import { DEFAULT_VALUE_MODE, VALUE_MODES, type Mode, type TradeHistoryFilters } from "@shared/hosted/tradeHistoryWalk";
import { draftIdOf } from "@shared/hosted/draftHistory";
import { teamKeyOf } from "@shared/hosted/franchiseHistory";

export type HistoryView = "seasons" | "drafts" | "records" | "teams" | "trades";
export const HISTORY_VIEWS: readonly HistoryView[] = ["seasons", "drafts", "records", "teams", "trades"];

/** An open draft's tab. */
export type DraftView = "board" | "picks" | "teams";
export const DRAFT_VIEWS: readonly DraftView[] = ["board", "picks", "teams"];

export interface HistoryRoute {
  view: HistoryView;
  /** The season open in the Season Viewer (Seasons), or the year the Record Book narrows to (Records); null shows the
   *  list, or All Time. */
  season: number | null;
  /** The Season Viewer's tab. */
  part: SeasonTab;
  /** The week the Season Viewer's Matchups tab shows (League History PR 7c); null is its last week. Only on Matchups. */
  week: number | null;
  /** The Trades value mode; null is the default mode. */
  mode: Mode | null;
  /** False when the Trades view leaves draft picks out. */
  picks: boolean;
  /** The Trades season filter; null is every season. */
  tseason: number | null;
  /** The team: the Franchise Card open in Teams (a franchise key), or the Trades owner filter; null for none. */
  team: string | null;
  /** The draft open in Drafts (shared/hosted/draftHistory.ts draftIdOf); null is the newest. */
  draft: string | null;
  /** The open draft's tab. */
  dview: DraftView;
}

export const DEFAULT_HISTORY_ROUTE: HistoryRoute = { view: "seasons", season: null, part: "final", week: null, mode: null, picks: true, tseason: null, team: null, draft: null, dview: "board" };

/** Every param the hub writes. */
export const HISTORY_PARAMS = ["hv", "season", "sv", "wk", "mode", "picks", "tseason", "team", "draft", "dv"] as const;

/** The views whose link names a season: the Season Viewer's open season, and the Record Book's narrowed year (League
 *  History PR 8b). */
const SEASON_VIEWS: readonly HistoryView[] = ["seasons", "records"];

/** A season's Matchups tab, the only place a week belongs in the link. */
const onMatchups = (r: Pick<HistoryRoute, "view" | "season" | "part">) => r.view === "seasons" && r.season != null && r.part === "matchups";

/** A week from the link: a whole number from 1 to 99; null for anything else. */
function weekOf(v: string | null): number | null {
  return v != null && /^[1-9]\d?$/.test(v) ? Number(v) : null;
}

const searchOf = (p: URLSearchParams) => { const s = p.toString(); return s ? `?${s}` : ""; };

/** The hub's place from a link's search. Anything it does not recognize reads as the default. */
export function historyRouteFrom(search: string): HistoryRoute {
  const p = new URLSearchParams(search);
  const hv = p.get("hv");
  const view = HISTORY_VIEWS.includes(hv as HistoryView) ? (hv as HistoryView) : "seasons";
  const season = SEASON_VIEWS.includes(view) ? parseSeasonYear(p.get("season")) : null;
  const sv = p.get("sv");
  const part = view === "seasons" && season != null && SEASON_TABS.includes(sv as SeasonTab) ? (sv as SeasonTab) : "final";
  const week = onMatchups({ view, season, part }) ? weekOf(p.get("wk")) : null;
  const trades = view === "trades";
  const m = p.get("mode");
  const mode = trades && VALUE_MODES.includes(m as Mode) ? (m as Mode) : null;
  const team = view === "teams" || trades ? teamKeyOf(p.get("team")) : null;
  const drafts = view === "drafts";
  const dv = p.get("dv");
  const dview = drafts && DRAFT_VIEWS.includes(dv as DraftView) ? (dv as DraftView) : DEFAULT_HISTORY_ROUTE.dview;
  return { view, season, part, week, draft: drafts ? draftIdOf(p.get("draft")) : null, dview, mode, picks: !(trades && p.get("picks") === "off"), tseason: trades ? parseSeasonYear(p.get("tseason")) : null, team };
}

/** `search` with the hub at `r`: the History tab, its view, and only the params that view reads. The League screen
 *  params (`view`, `stand`) go; every other param (`report`, `day`, ...) stays. */
export function historySearch(search: string, r: HistoryRoute): string {
  const p = new URLSearchParams(search);
  for (const k of [...HISTORY_PARAMS, "view", "stand"]) p.delete(k);
  p.set("tab", "history");
  p.set("hv", r.view);
  if (SEASON_VIEWS.includes(r.view) && r.season != null) p.set("season", String(r.season));
  if (r.view === "seasons" && r.season != null) p.set("sv", r.part);
  if (onMatchups(r) && r.week != null) p.set("wk", String(r.week));
  if (r.view === "trades") {
    if (r.mode != null) p.set("mode", r.mode);
    if (!r.picks) p.set("picks", "off");
    if (r.tseason != null) p.set("tseason", String(r.tseason));
  }
  if (r.view === "drafts") {
    if (r.draft != null) p.set("draft", r.draft);
    if (r.dview !== DEFAULT_HISTORY_ROUTE.dview) p.set("dv", r.dview);
  }
  if ((r.view === "teams" || r.view === "trades") && r.team != null) p.set("team", r.team);
  return searchOf(p);
}

/** The hub's place after `next`: the current place with `next` written over it. A new view starts on its default
 *  season, tab and team unless `next` names them; a new view, season or tab starts on the last week unless `next` names
 *  one. */
export function nextHistoryRoute(cur: HistoryRoute, next: Partial<HistoryRoute>): HistoryRoute {
  const r = { ...cur, ...next };
  if (next.view != null && next.view !== cur.view) {
    if (next.season === undefined) r.season = DEFAULT_HISTORY_ROUTE.season;
    if (next.part === undefined) r.part = DEFAULT_HISTORY_ROUTE.part;
    if (next.team === undefined) r.team = DEFAULT_HISTORY_ROUTE.team;
    if (next.draft === undefined) r.draft = DEFAULT_HISTORY_ROUTE.draft;
    if (next.dview === undefined) r.dview = DEFAULT_HISTORY_ROUTE.dview;
  }
  if (next.week === undefined && (r.view !== cur.view || r.season !== cur.season || r.part !== cur.part)) r.week = DEFAULT_HISTORY_ROUTE.week;
  return r;
}

/** Where a link to one past season lands: the Seasons view, that season, its Final tab. */
export const seasonViewRoute = (season: number): Partial<HistoryRoute> => ({ view: "seasons", season, part: "final" });

/** An old link to a League screen the hub replaced, rewritten to the hub; null for any other link. The Awards panel
 *  lives in Records. `stand=records` (the desktop standings' Record Book view) moves on any tab, so a desktop link
 *  opened on a phone lands in the same place. */
export function legacyHistorySearch(search: string): string | null {
  const p = new URLSearchParams(search);
  const league = p.get("tab") === "league";
  const view = p.get("view");
  const hv: HistoryView | null = league && (view === "records" || view === "awards") ? "records"
    : league && view === "history" ? "seasons"
    : p.get("stand") === "records" ? "records"
    : null;
  if (!hv) return null;
  p.delete("view");
  p.delete("stand");
  p.set("tab", "history");
  p.set("hv", hv);
  return searchOf(p);
}

/** `search` without the hub's params, for a link on another tab; null when it has none. `mode` stays while a trade
 *  report is open (`report`), which reads it. `keep` names the params the tab the link is on reads too (the Front
 *  Office's `season` and `team`), which stay. */
export function withoutHistoryParams(search: string, keep: readonly string[] = []): string | null {
  const p = new URLSearchParams(search);
  const before = p.toString();
  for (const k of HISTORY_PARAMS) if (k !== "mode" && !keep.includes(k)) p.delete(k);
  if (!p.has("report")) p.delete("mode");
  return p.toString() === before ? null : searchOf(p);
}

/** `search` with the trade report closed: `report` goes, and `mode` (the report's view) with it, except over the hub's
 *  Trades view, where `mode` is also the list's filter and stays, as `picks` and `tseason` do. */
export function withoutReport(search: string): string {
  const p = new URLSearchParams(search);
  p.delete("report");
  if (!(p.get("tab") === "history" && historyRouteFrom(search).view === "trades")) p.delete("mode");
  return searchOf(p);
}

const VISITOR_VIEWS: readonly HistoryView[] = ["trades"];

/** What the hub shows a viewer: the views they may open, and the one on screen (the route's when they may open it,
 *  else their first). The season list, the Record Book and the awards are members-only on the server, so a visitor to
 *  a public league, whom the server refuses the season list, has the trade history alone, as the tab held before the
 *  hub. */
export function hubViewsFor(view: HistoryView, member: boolean): { views: readonly HistoryView[]; view: HistoryView } {
  const views = member ? HISTORY_VIEWS : VISITOR_VIEWS;
  return { views, view: views.includes(view) ? view : views[0] };
}

/** The Trades view's filters, as the trade list reads them. */
export function tradeFiltersOf(r: HistoryRoute): TradeHistoryFilters {
  return { mode: r.mode ?? DEFAULT_VALUE_MODE, season: r.tseason != null ? String(r.tseason) : "all", noPicks: !r.picks, team: r.team };
}

/** The route change for a change of the Trades filters: only the filters given move, and the defaults leave the link. */
export function routePatchOfFilters(p: Partial<TradeHistoryFilters>): Partial<HistoryRoute> {
  const out: Partial<HistoryRoute> = {};
  if (p.mode !== undefined) out.mode = p.mode === DEFAULT_VALUE_MODE ? null : p.mode;
  if (p.season !== undefined) out.tseason = p.season === "all" ? null : Number(p.season);
  if (p.noPicks !== undefined) out.picks = !p.noPicks;
  if (p.team !== undefined) out.team = p.team;
  return out;
}
