/**
 * Filter state for the desktop Players tab. Pure so the views, pills, counts and stat conditions test without a DOM.
 *
 * A view is a preset of filter state: choosing one fills the filters, and the pills under the toolbar show
 * what it set. The active view is whichever preset equals the current filters, so a hand-made change drops
 * the underline. Saved views and the Columns choice live in localStorage per league, wrapped in try/catch.
 */

import { WINDOW_FALLBACK, condParam, moreFilterChips, rosteredLabel, type StatCond, type StatMode } from "@shared/hosted/playersFilters";
import type { ValueView } from "@shared/baseball/valueViews";
import type { ScoringContext } from "@shared/hosted/scoringFormats";

// The condition, stat, mode and label rules are the shared owner's (the server's board and the app read them too).
export {
  STAT_LABEL, condLabel, dayHead, isRateStat, modeValue, per600Available, per600Shown, rosteredLabel, shownMode, statLabel, statModeLabel, statOf, windowLabel,
  type Op, type StatCond, type StatMode,
} from "@shared/hosted/playersFilters";

export type Slot = "H" | "P";
export type Show = "fa" | "waivers" | "avail" | "team" | "all" | "watch";
export type Level = "mlb" | "minors" | "il" | "all";
/** "post" is a playoff league's October line, shown once the postseason starts. */
export type Range = "season" | "l30" | "l14" | "l7" | "proj" | "post";
export interface SortState { key: string; dir: 1 | -1 }

export interface Filters {
  slot: Slot;
  /** "" is All. CI and MI are the corner and middle infield groups. */
  pos: string;
  show: Show;
  level: Level;
  range: Range;
  /** MLB club abbreviation, "" for any. */
  team: string;
  hideIl: boolean;
  hideDtd: boolean;
  ageMax: number | null;
  /** Games in the next seven days: 0 (any), 3 or 4. Needs the "g7" capability. */
  gamesMin: number;
  /** Probable starts in the next seven days (More Filters' "2+ starts"). Needs the "probables" capability. */
  startsMin: number;
  playingToday: boolean;
  rosMin: number | null;
  rosMax: number | null;
  conds: StatCond[];
  sort: SortState | null;
  /** A synced league's ranked list (league look, Nov 3 2026: Best Adds for You, Streamers, Bat Streamers), sent as
   *  `list`; hosted boards never set it, so their keys and params are unchanged. */
  list?: string;
  /** A source's view (league look Round 2): it picks the columns and survives a sort. Sent as `view`; never set on a hosted board. */
  view?: string;
  /** Hide this year's draft class (a source's board). Sent as `excludeDraftees`; never set on a hosted board. */
  hideDraftees?: boolean;
}

export const HIT_POS = ["C", "1B", "2B", "3B", "SS", "OF", "DH", "CI", "MI"];
export const PIT_POS = ["SP", "RP"];

/** The default is Available, free agents plus players on waivers (a claim is still a way to get him). */
export const SHOW_ITEMS: { key: Show; label: string; radio: string; noun: string }[] = [
  { key: "avail", label: "Available", radio: "Available (free agents and waivers)", noun: "available" },
  { key: "fa", label: "Free Agents Only", radio: "Free agents only", noun: "free agents" },
  { key: "waivers", label: "On Waivers", radio: "On waivers", noun: "on waivers" },
  { key: "team", label: "On a Team", radio: "On a team", noun: "on teams" },
  { key: "all", label: "Everyone", radio: "Everyone", noun: "players" },
  { key: "watch", label: "Watching", radio: "Watching", noun: "watched" },
];
export const LEVEL_ITEMS: { key: Level; label: string }[] = [{ key: "mlb", label: "MLB" }, { key: "minors", label: "Minors" }, { key: "il", label: "IL" }, { key: "all", label: "Everyone" }];
export const RANGE_ITEMS: { key: Range; label: string; cap: string | null }[] = [
  { key: "season", label: "Season", cap: null },
  { key: "l30", label: "Last 30", cap: "range:l30" },
  { key: "l14", label: "Last 14", cap: "range:l14" },
  { key: "l7", label: "Last 7", cap: "range:l7" },
  { key: "proj", label: "Projected", cap: "proj" },
  { key: "post", label: "Postseason", cap: null },
];
/** The range the server computes; Season is the default line and Postseason is already in the payload. */
export const serverRange = (r: Range): string | null => (r === "l30" || r === "l14" || r === "l7" || r === "proj" ? r : null);

export function defaultFilters(slot: Slot): Filters {
  return { slot, pos: "", show: "avail", level: "mlb", range: "season", team: "", hideIl: false, hideDtd: false, ageMax: null, gamesMin: 0, startsMin: 0, playingToday: false, rosMin: null, rosMax: null, conds: [], sort: null };
}

// ── Views ────────────────────────────────────────────────────────────────────

export interface ViewDef { key: string; label: string; /** The capability the view's filters depend on; without it the tab is disabled. */ needs?: string; build: (slot: Slot) => Filters }

const d = defaultFilters;
export const HIT_VIEWS: ViewDef[] = [
  { key: "default", label: "Default", build: d },
  { key: "streamers", label: "Streamers", needs: "g7", build: (s) => ({ ...d(s), rosMax: 25, gamesMin: 4 }) },
  { key: "power", label: "Power", build: (s) => ({ ...d(s), sort: { key: "HR", dir: -1 } }) },
  { key: "speed", label: "Speed", build: (s) => ({ ...d(s), sort: { key: "SB", dir: -1 }, conds: [{ stat: "SB", op: "gte", value: 5 }] }) },
  { key: "prospects", label: "Prospects", build: (s) => ({ ...d(s), level: "minors", sort: { key: "rank", dir: 1 } }) },
  { key: "watchlist", label: "Watchlist", build: (s) => ({ ...d(s), show: "watch" }) },
];
export const PIT_VIEWS: ViewDef[] = [
  { key: "default", label: "Default", build: d },
  // Probable Pitchers replaces Two-Start SP. Starters by announced starts this week, then rank.
  { key: "probables", label: "Probable Pitchers", needs: "probables", build: (s) => ({ ...d(s), pos: "SP", sort: { key: "gs7", dir: -1 } }) },
  { key: "savesHolds", label: "Saves and Holds", build: (s) => ({ ...d(s), pos: "RP", conds: [{ stat: "SVHLD", op: "gte", value: 15 }] }) },
  { key: "ratios", label: "Ratios", build: (s) => ({ ...d(s), sort: { key: "ERA", dir: 1 }, conds: [{ stat: "IP", op: "gte", value: 20 }] }) },
  { key: "prospects", label: "Prospects", build: (s) => ({ ...d(s), level: "minors", sort: { key: "rank", dir: 1 } }) },
  { key: "watchlist", label: "Watchlist", build: (s) => ({ ...d(s), show: "watch" }) },
];
export const viewsFor = (slot: Slot) => (slot === "P" ? PIT_VIEWS : HIT_VIEWS);

/** A stable string for comparing two filter states. Rank ascending is the board's natural order, so it compares as no sort. */
export function filterKey(f: Filters): string {
  return JSON.stringify([f.slot, f.pos, f.show, f.level, f.range, f.team, f.hideIl, f.hideDtd, f.ageMax, f.gamesMin, f.startsMin, f.playingToday, f.rosMin, f.rosMax,
    f.conds.map((c) => [c.stat, c.op, c.value]), f.sort && !(f.sort.key === "rank" && f.sort.dir === 1) ? [f.sort.key, f.sort.dir] : null, ...(f.list ? [f.list] : []), ...(f.view ? [`view:${f.view}`] : []), ...(f.hideDraftees ? ["hideDraftees"] : [])]);
}
export const sameFilters = (a: Filters, b: Filters) => filterKey(a) === filterKey(b);

/** The preset the current filters match, or null after a hand-made change. Saved views are checked after the built-ins.
 *  `views`: the board's own presets when they are not the hosted ones (a synced league's). */
export function activeView(f: Filters, saved: SavedView[] = [], views: ViewDef[] = viewsFor(f.slot)): string | null {
  for (const v of views) if (sameFilters(v.build(f.slot), f)) return v.key;
  for (const s of saved) if (s.filters.slot === f.slot && sameFilters(s.filters, f)) return `saved:${s.name}`;
  return null;
}

// ── Pills and counts ────────────────────────────────────────────────────────

export interface PillCtx {
  dynasty: boolean; /** "Sat 7/11 to Fri 7/17" when the server sends window7. */ windowLabel?: string | null; statsSeason?: number | null;
  /** The league's scoring context, so a stat condition's pill names a league's own category ("Runs Plus RBI", not R_RBI). */
  sctx?: ScoringContext | null;
}
export interface Pill { id: string; label: string; clear: (f: Filters) => Filters }

export const rangeLabel = (r: Range) => RANGE_ITEMS.find((x) => x.key === r)?.label ?? "Season";

const MORE_CLEARS: Record<string, (f: Filters) => Filters> = {
  hideIl: (x) => ({ ...x, hideIl: false }),
  hideDtd: (x) => ({ ...x, hideDtd: false }),
  age: (x) => ({ ...x, ageMax: null }),
  ros: (x) => ({ ...x, rosMin: null, rosMax: null }),
  games: (x) => ({ ...x, gamesMin: 0 }),
  starts: (x) => ({ ...x, startsMin: 0 }),
  today: (x) => ({ ...x, playingToday: false }),
};
const clearCond = (i: number) => (x: Filters): Filters => ({ ...x, conds: x.conds.filter((_, j) => j !== i) });

/** One removable pill for every filter that is not at its default. `base`: the defaults when they are a source's view's. */
export function pillsFor(f: Filters, ctx: PillCtx, base: Filters = defaultFilters(f.slot)): Pill[] {
  const out: Pill[] = [];
  const win = ctx.windowLabel ?? WINDOW_FALLBACK;
  if (f.pos) out.push({ id: "pos", label: f.pos, clear: (x) => ({ ...x, pos: "" }) });
  if (f.show !== base.show) out.push({ id: "show", label: SHOW_ITEMS.find((s) => s.key === f.show)?.label ?? f.show, clear: (x) => ({ ...x, show: base.show }) });
  if (ctx.dynasty && f.level !== base.level) out.push({ id: "level", label: `Level: ${LEVEL_ITEMS.find((l) => l.key === f.level)?.label ?? f.level}`, clear: (x) => ({ ...x, level: base.level }) });
  if (f.range !== base.range) out.push({ id: "range", label: rangeLabel(f.range), clear: (x) => ({ ...x, range: base.range }) });
  if (f.team) out.push({ id: "team", label: `MLB Team: ${f.team}`, clear: (x) => ({ ...x, team: "" }) });
  // The More Filters chips and their words are the shared owner's (the app's Players list echoes the same).
  for (const chip of moreFilterChips(f, win, ctx.sctx)) out.push({ ...chip, clear: MORE_CLEARS[chip.id] ?? clearCond(Number(chip.id.slice("cond".length))) });
  return out;
}

/** Filters that only the More Filters popover shows, for the count badge on its button. */
export function hiddenCount(f: Filters): number {
  return (f.hideIl ? 1 : 0) + (f.hideDtd ? 1 : 0) + (f.ageMax != null ? 1 : 0) + (f.gamesMin > 0 ? 1 : 0) + (f.startsMin > 0 ? 1 : 0)
    + (f.playingToday ? 1 : 0) + (rosteredLabel(f.rosMin, f.rosMax) ? 1 : 0) + f.conds.length;
}

/** Clear all: back to the slot's defaults, keeping the sort the reader chose in the header. */
export const clearAll = (f: Filters): Filters => ({ ...defaultFilters(f.slot), sort: f.sort });

// ── Server params ───────────────────────────────────────────────────────────

/** The older `scope` the server still reads (and the optimistic add patch matches on): fa for the free-agent choices. */
export const serverScope = (show: Show): "fa" | "all" => (show === "fa" || show === "waivers" || show === "avail" ? "fa" : "all");

/** Sorts that mean the same for hitters and pitchers, so a search (both sides at once) keeps them; rank and stats are per side. */
export const SEARCH_SORTS = new Set(["player", "points", "dollars", "rate", "net", "overall", "overallRate", "overallNet", "own", "adds", "addsWeek", "dropsWeek", "status", "watch", "next", "g7"]);
export const searchSort = (sort: SortState | null): SortState | null => (sort && SEARCH_SORTS.has(sort.key) ? sort : null);

export interface ParamExtras { page?: number; pageSize?: number; mode?: StatMode; q?: string; countOnly?: boolean }

/**
 * The query string for GET /fun/available: every filter, the sort and the page
 * go to the server, which answers one page and the match count. Defaults are left out so equal states share a
 * cache key. A search sends only the text: it looks at everyone, and the filters wait for it to clear.
 */
export function boardParams(f: Filters, x: ParamExtras = {}): string {
  const sp = new URLSearchParams();
  sp.set("slot", f.slot);
  const q = (x.q ?? "").trim();
  if (q) sp.set("q", q);
  else {
    sp.set("show", f.show);
    sp.set("scope", serverScope(f.show));
    sp.set("pool", f.level);
    if (f.pos) sp.set("pos", f.pos);
    if (f.team) sp.set("team", f.team);
    if (f.hideIl) sp.set("hideIl", "1");
    if (f.hideDtd) sp.set("hideDtd", "1");
    if (f.ageMax != null) sp.set("ageMax", String(f.ageMax));
    if (f.gamesMin > 0) sp.set("minG7", String(f.gamesMin));
    if (f.startsMin > 0) sp.set("minGs7", String(f.startsMin));
    if (f.playingToday) sp.set("playingToday", "1");
    if (f.rosMin != null && f.rosMin > 0) sp.set("rosteredMin", String(f.rosMin));
    if (f.rosMax != null && f.rosMax < 100) sp.set("rosteredMax", String(f.rosMax));
    for (const c of f.conds) sp.append("cond", condParam(c));
    if (f.list) sp.set("list", f.list);
    if (f.view) sp.set("view", f.view);
    if (f.hideDraftees) sp.set("excludeDraftees", "1");
  }
  if (f.range !== "season") sp.set("range", f.range);
  const sort = q ? searchSort(f.sort) : f.sort;
  if (sort) {
    sp.set("sort", sort.key);
    sp.set("dir", sort.dir === 1 ? "asc" : "desc");
    // Per Game and Per 600 PA change the order only when a stat column is the sort.
    if (x.mode && x.mode !== "totals") sp.set("mode", x.mode);
  }
  if (x.countOnly) sp.set("countOnly", "1");
  else {
    sp.set("page", String(Math.max(1, x.page ?? 1)));
    sp.set("pageSize", String(x.pageSize ?? 50));
  }
  return sp.toString();
}

// ── Sorting ─────────────────────────────────────────────────────────────────

/** Stats a pitcher wants low, so a first press puts the best on top. */
export const ASC_FIRST: ReadonlySet<string> = new Set(["ERA", "WHIP", "L", "BB9", "HR9"]);
const TEXT_COLS = new Set(["player", "next", "nextStart", "status"]);

/** The Rank and $ columns' sort keys under each value read. */
export const VALUE_READ_SORTS: Record<ValueView, { rank: string; overall: string; dollars: string }> = {
  gross: { rank: "rank", overall: "overall", dollars: "dollars" },
  rate: { rank: "rateRank", overall: "overallRate", dollars: "rate" },
  net: { rank: "netRank", overall: "overallNet", dollars: "net" },
};
const RANK_SORTS = new Set(Object.values(VALUE_READ_SORTS).flatMap((s) => [s.rank, s.overall]));
/** The board's order when no column is chosen: rank on the read in view (Gross is the board's own order, no sort). */
export const readDefaultSort = (read: ValueView): SortState | null => (read === "gross" ? null : { key: VALUE_READ_SORTS[read].rank, dir: 1 });
/** Switching reads: a sort on the old read's Rank or $ moves to the new read's, in the same direction; any other sort stays. */
export function sortForRead(sort: SortState | null, from: ValueView, to: ValueView): SortState | null {
  if (!sort) return null;
  const f = VALUE_READ_SORTS[from], t = VALUE_READ_SORTS[to];
  const key = sort.key === f.rank ? t.rank : sort.key === f.overall ? t.overall : sort.key === f.dollars ? t.dollars : sort.key;
  return key === "rank" && sort.dir === 1 ? null : { key, dir: sort.dir };
}
/** A source's rank columns (league look Round 2): best first, like Rank. */
export const SOURCE_RANK_SORTS = new Set(["staff", "dynasty", "redraft", "pStaff", "pCons", "eta", "eraProj"]);
/** The direction a first click sorts in: text and rank ascending, ERA-type ascending, everything else descending. */
export function defaultDir(key: string): 1 | -1 {
  if (TEXT_COLS.has(key) || RANK_SORTS.has(key) || key === "watch" || SOURCE_RANK_SORTS.has(key)) return 1;
  return ASC_FIRST.has(key) ? 1 : -1;
}
/** `first`: the direction of a first click, for a column whose rule the board that draws it owns. */
export function nextSort(cur: SortState | null, key: string, first: 1 | -1 = defaultDir(key)): SortState {
  return cur?.key === key ? { key, dir: (cur.dir * -1) as 1 | -1 } : { key, dir: first };
}
// ── Saved views (localStorage, per league) ───────────────────────────────────

export interface SavedView { name: string; filters: Filters }
const VIEWS_KEY = (leagueId: string) => `fr_players_views:${leagueId}`;
export function readSavedViews(leagueId: string): SavedView[] {
  try {
    const raw = localStorage.getItem(VIEWS_KEY(leagueId));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((v) => v && typeof v.name === "string" && v.filters && (v.filters.slot === "H" || v.filters.slot === "P")).map((v) => ({ name: v.name, filters: { ...defaultFilters(v.filters.slot), ...v.filters } })) : [];
  } catch { return []; }
}
export function writeSavedViews(leagueId: string, views: SavedView[]): boolean {
  try { localStorage.setItem(VIEWS_KEY(leagueId), JSON.stringify(views)); return true; } catch { return false; }
}
/** Add or replace a named view; names compare without case. */
export function upsertView(views: SavedView[], v: SavedView): SavedView[] {
  const n = v.name.trim();
  return [...views.filter((x) => x.name.toLowerCase() !== n.toLowerCase()), { name: n, filters: v.filters }];
}

// ── Columns (localStorage, per league) ───────────────────────────────────────

export interface ColumnPrefs { next: boolean; g7: boolean; gp: boolean; rank: boolean; overall: boolean; points: boolean; dollars: boolean; rate: boolean; net: boolean; rost: boolean; addsDrops: boolean; age: boolean; mode: StatMode }
export const DEFAULT_COLUMNS: ColumnPrefs = { next: true, g7: true, gp: false, rank: true, overall: true, points: false, dollars: true, rate: false, net: false, rost: true, addsDrops: false, age: true, mode: "totals" };
/** A points league shows fantasy points by default in place of $ Earned. */
export function defaultColumns(pointsLeague: boolean): ColumnPrefs {
  return pointsLeague ? { ...DEFAULT_COLUMNS, points: true, dollars: false } : DEFAULT_COLUMNS;
}
const COLS_KEY = (leagueId: string) => `fr_players_desk_cols:${leagueId}`;
export function readColumnPrefs(leagueId: string, pointsLeague = false, over?: Partial<ColumnPrefs>): ColumnPrefs {
  const base = { ...defaultColumns(pointsLeague), ...over };
  try {
    const raw = localStorage.getItem(COLS_KEY(leagueId));
    const o = raw ? JSON.parse(raw) : null;
    if (!o || typeof o !== "object") return base;
    const out: any = { ...base };
    for (const k of Object.keys(base) as (keyof ColumnPrefs)[]) if (typeof o[k] === typeof base[k]) out[k] = o[k];
    // Choices saved before the Points column existed: a points league moves from $ to Points once.
    if (pointsLeague && typeof o.points !== "boolean") { out.points = true; out.dollars = false; }
    if (!["totals", "perGame", "per600"].includes(out.mode)) out.mode = "totals";
    return out;
  } catch { return base; }
}
export function writeColumnPrefs(leagueId: string, prefs: ColumnPrefs) {
  try { localStorage.setItem(COLS_KEY(leagueId), JSON.stringify(prefs)); } catch { /* storage blocked */ }
}
