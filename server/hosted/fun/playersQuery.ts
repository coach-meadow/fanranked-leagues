/**
 * Server-side filters, sort and pages for the Players tab.
 *
 * GET /fun/available used to send a dynasty board's whole universe (about 3,100 free-agent hitters, 3.8 MB
 * of JSON) and let the browser filter, sort and page it. The route now keeps the computed board in the
 * league read cache and answers one page at a time; this module is the pure part: read the query string,
 * filter, sort, count and slice. It follows the browser rules it replaces (client playersFilters.ts before
 * this change), and playersQuery.test.ts pins the two against each other on a 3,000-player fixture.
 *
 * A board row carries what every filter and sort reads: owner, addable, waiversUntil and injuryTag are laid
 * over by the route per request (they depend on rosters and on who is asking); `lv` marks the level pools a
 * dynasty row belongs to (a Playoff Draft row has none, so Level does not apply there).
 */
import { boardStatus } from "../../../shared/hosted/waivers";
import { MAX_CONDS, modeValue, parseCond, statOf, type StatCond, type StatMode } from "../../../shared/hosted/playersFilters";

// The condition, stat and mode rules are the shared owner's (the website and the app read them too); re-exported for the
// callers that have always imported them from here.
export { condParam, isRateStat, modeValue, parseCond, statOf, type Op, type StatCond, type StatMode } from "../../../shared/hosted/playersFilters";

export type Show = "avail" | "fa" | "waivers" | "team" | "all" | "watch";
export type Level = "mlb" | "minors" | "il" | "all";

export interface BoardQuery {
  slot: "H" | "P";
  show: Show;
  level: Level;
  /** "" for any; CI and MI are the corner and middle infield groups. */
  pos: string;
  /** MLB club abbreviation, "" for any. */
  team: string;
  /** Lower-cased search text. A search looks at hitters and pitchers, every availability and every level. */
  q: string;
  /** The raw range (season, l30, l14, l7, proj, post). */
  range: string;
  sort: string | null;
  dir: 1 | -1;
  mode: StatMode;
  page: number;
  pageSize: number;
  /** False for a caller that sends no page (an older bundle): every match comes back, as before. */
  paged: boolean;
  countOnly: boolean;
  rosMin: number | null;
  rosMax: number | null;
  minG7: number;
  /** Probable starts in the next seven days (the Probable Pitchers view's "2+ starts"). */
  minGs7: number;
  playingToday: boolean;
  ageMax: number | null;
  hideIl: boolean;
  hideDtd: boolean;
  conds: StatCond[];
  /** One player by id, whatever the filters say (the player card's Add hand-off). */
  id: string | null;
  /**
   * A list another owner already ranked (Streams, Who Is Hot): these players' rows in this order, whatever the filters
   * say, on one page. Only a caller that passes an array sets it; a query string's single value does not.
   */
  ids?: string[] | null;
}

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;
const SHOWS: Show[] = ["avail", "fa", "waivers", "team", "all", "watch"];
const LEVELS: Level[] = ["mlb", "minors", "il", "all"];

const one = (v: unknown): string => (Array.isArray(v) ? String(v[v.length - 1] ?? "") : v == null ? "" : String(v));
const many = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? "")) : v == null || v === "" ? [] : [String(v)]);
const flag = (v: unknown) => { const s = one(v).toLowerCase(); return s === "1" || s === "true" || s === "yes"; };
const numOrNull = (v: unknown): number | null => { const s = one(v).trim(); if (s === "") return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const intOr = (v: unknown, d: number) => { const n = numOrNull(v); return n == null ? d : Math.floor(n); };

/** The query string as the route reads it. `show` falls back to the older `scope` (fa meant free agents and waivers). */
export function parseBoardQuery(query: Record<string, unknown>): BoardQuery {
  const showRaw = one(query.show) as Show;
  const scope = one(query.scope);
  const show: Show = SHOWS.includes(showRaw) ? showRaw : scope === "all" ? "all" : "avail";
  const lvRaw = (one(query.level) || one(query.pool)) as Level;
  const dirRaw = one(query.dir).toLowerCase();
  const limit = intOr(query.limit, 0);
  const pageSizeRaw = intOr(query.pageSize, 0);
  const paged = one(query.page) !== "" || pageSizeRaw > 0 || limit > 0;
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, pageSizeRaw || limit || DEFAULT_PAGE_SIZE));
  const mode = one(query.mode) as StatMode;
  const sort = one(query.sort).trim();
  return {
    slot: one(query.slot) === "P" ? "P" : "H",
    show,
    level: LEVELS.includes(lvRaw) ? lvRaw : "mlb",
    pos: one(query.pos).trim().toUpperCase(),
    team: one(query.team).trim().toUpperCase(),
    q: one(query.q).trim().toLowerCase(),
    range: one(query.range).trim() || "season",
    sort: sort || null,
    dir: dirRaw === "desc" || dirRaw === "-1" ? -1 : 1,
    mode: mode === "perGame" || mode === "per600" ? mode : "totals",
    page: Math.max(1, intOr(query.page, 1)),
    pageSize,
    paged,
    countOnly: flag(query.countOnly),
    rosMin: numOrNull(query.rosteredMin),
    rosMax: numOrNull(query.rosteredMax),
    minG7: Math.max(0, intOr(query.minG7, 0)),
    minGs7: Math.max(0, intOr(query.minGs7, 0)),
    playingToday: flag(query.playingToday),
    ageMax: numOrNull(query.ageMax),
    hideIl: flag(query.hideIl),
    hideDtd: flag(query.hideDtd),
    conds: many(query.cond).map(parseCond).filter((c): c is StatCond => !!c).slice(0, MAX_CONDS),
    id: one(query.id).trim() || null,
    ids: Array.isArray(query.ids) ? query.ids.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, MAX_PAGE_SIZE) : null,
  };
}

// ── Row readers ─────────────────────────────────────────────────────────────

export function posMatch(positions: string[] | null | undefined, pos: string): boolean {
  if (!pos) return true;
  const ps = (positions ?? []).map((x) => String(x).toUpperCase());
  if (pos === "CI") return ps.includes("1B") || ps.includes("3B");
  if (pos === "MI") return ps.includes("2B") || ps.includes("SS");
  if (pos === "OF") return ps.some((x) => x === "OF" || x === "LF" || x === "CF" || x === "RF");
  return ps.includes(pos);
}

export const condPasses = (p: any, c: StatCond): boolean => {
  const v = statOf(p, c.stat);
  if (v == null) return false;
  return c.op === "gte" ? v >= c.value : v <= c.value;
};

const isDtd = (p: any) => !!p?.injuryTag && /dtd|day/i.test(`${p.injuryTag.key ?? ""} ${p.injuryTag.abbr ?? ""} ${p.injuryTag.label ?? ""}`);
const onWaivers = (p: any) => !!p?.waiversUntil;
/** Anyone this team could still add: nobody holds him, or (with copies) a copy is left. */
const free = (p: any) => !p?.owner || !!p?.addable;

/** A prospect's minor-league line stands in for the MLB columns he does not have. */
const MILB_KEY: Record<string, string> = { HR: "HR", SB: "SB", R: "R", RBI: "RBI", H: "H", "2B": "2B", "3B": "3B", BB: "BB", K_B: "K_B", TB: "TB", AVG: "AVG", OBP: "OBP", SLG: "SLG", OPS: "OPS", ERA: "ERA", WHIP: "WHIP", K_P: "K", K: "K", IP: "IP", W: "W", SV: "SV", K9: "K9" };
export const milbVal = (p: any, c: string): number | null => {
  if (p?.hasLine || !p?.milb?.stats) return null;
  const v = p.milb.stats[MILB_KEY[c] ?? ""];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/** The next unplayed game: today's if it has not started, else tomorrow's. A Playoff Draft row carries only `next`. */
export function nextGameOf(p: any, today: string): any | null {
  if (!p.games) return p.next ?? null;
  const t = p.games.today;
  if (t && !t.live && !t.final) return t;
  if (p.games.tomorrow) return p.games.tomorrow;
  return !t && p.next && p.next.date > today ? p.next : null;
}

export interface QueryCtx {
  /** The reader's watch list (read server-side from the league's settings). */
  watched: Set<string>;
  /** The board's capabilities: g7 and probables gate their filters. */
  caps: Set<string>;
  /** The league's effective today, for the Next Game sort. */
  today: string;
  /** Postseason columns (a Playoff Draft in October): stats read the cats and points lines. */
  post?: boolean;
  /** A synced board's own sorts (FanRanked ranks, streamer columns): undefined leaves the key to the board's. */
  sortExtra?: (p: any, key: string) => string | number | null | undefined;
}

export function sortValue(p: any, key: string, q: Pick<BoardQuery, "mode">, ctx: QueryCtx): string | number | null {
  const extra = ctx.sortExtra?.(p, key);
  if (extra !== undefined) return extra;
  switch (key) {
    case "player": return p.name;
    case "rank": return p.rank ?? null;
    case "dollars": return p.dollars ?? null;
    // The site's consensus rank (the iPhone board's Consensus sort, Nov 7 2026): ascending reads best first.
    case "consensus": return p.consensusRank ?? null;
    case "points": return p.points ?? null;
    case "rate": return p.rate ?? null;
    case "net": return p.net ?? null;
    case "rateRank": return p.rateRank ?? null;
    case "netRank": return p.netRank ?? null;
    case "overall": return p.overallRank ?? null;
    case "overallRate": return p.overallRateRank ?? null;
    case "overallNet": return p.overallNetRank ?? null;
    case "own": return p.rosteredPct ?? null;
    case "adds": return (p.addsWeek ?? 0) - (p.dropsWeek ?? 0);
    case "addsWeek": return p.addsWeek ?? 0;
    case "dropsWeek": return p.dropsWeek ?? 0;
    case "watch": return ctx.watched.has(p.id) ? 0 : 1;
    case "status": return boardStatus(p);
    case "next": { const g = nextGameOf(p, ctx.today); return g ? `${g.date}${g.start ?? ""}` : null; }
    case "nextStart": { const s = Array.isArray(p.starts7) ? p.starts7[0] : null; return s ? s.date : null; }
    case "g7": return p.g7 ?? null;
    case "gs7": return p.gs7 ?? null;
    case "G": return p.ytd?.G ?? null;
    case "AB": return p.ytd?.AB ?? null;
    case "IP": return p.ytd?.IP ?? null;
    // A synced board's ranked list (Best Adds for You, Streamers, Bat Streamers): its number on the list.
    case "list": return p.listValue ?? null;
    default: {
      const raw = ctx.post ? (key === "PTS" ? p.points ?? null : p.cats?.[key] ?? null) : p.ytd?.[key] ?? milbVal(p, key);
      return key === "PTS" ? raw : modeValue(p, key, raw, q.mode);
    }
  }
}

/** Sort with blanks last whichever way the column runs; ties keep the board's order (stable). */
export function sortRows<T>(rows: T[], dir: 1 | -1, val: (r: T) => string | number | null): T[] {
  const keyed = rows.map((r, i) => ({ r, i, v: val(r) }));
  keyed.sort((a, b) => {
    const va = a.v, vb = b.v;
    if (va == null && vb == null) return a.i - b.i;
    if (va == null) return 1;
    if (vb == null) return -1;
    const c = typeof va === "string" || typeof vb === "string" ? String(va).localeCompare(String(vb)) : Number(va) - Number(vb);
    return c * dir || a.i - b.i;
  });
  return keyed.map((k) => k.r);
}

// ── Filters ─────────────────────────────────────────────────────────────────

export const showPasses = (p: any, show: Show, watched: Set<string>): boolean => {
  switch (show) {
    case "fa": return free(p) && !onWaivers(p);
    case "waivers": return free(p) && onWaivers(p);
    case "avail": return free(p);
    case "team": return !!p.owner;
    case "watch": return watched.has(p.id);
    default: return true;
  }
};

/** Whether a dynasty row sits in a level pool; a row with no `lv` (Playoff Draft) is in every one. */
export const levelPasses = (p: any, level: Level): boolean => {
  if (level === "all" || !p?.lv) return true;
  return !!p.lv[level];
};

/** Every filter but Show and Level (those also drive the level counts). */
export function detailPasses(p: any, q: BoardQuery, ctx: QueryCtx): boolean {
  if (!posMatch(p.positions, q.pos)) return false;
  if (q.team && String(p.team ?? "").toUpperCase() !== q.team) return false;
  if (q.hideIl && (p.onIl || /^IL/i.test(String(p.injuryTag?.abbr ?? "")))) return false;
  if (q.hideDtd && isDtd(p)) return false;
  if (q.ageMax != null && !(p.age != null && Number(p.age) <= q.ageMax)) return false;
  if (q.minG7 > 0 && ctx.caps.has("g7") && !(Number(p.g7 ?? 0) >= q.minG7)) return false;
  if (q.minGs7 > 0 && ctx.caps.has("probables") && !(Number(p.gs7 ?? 0) >= q.minGs7)) return false;
  if (q.playingToday && !p.games?.today) return false;
  const ros = Number(p.rosteredPct ?? 0);
  if (q.rosMin != null && ros < q.rosMin) return false;
  if (q.rosMax != null && ros > q.rosMax) return false;
  for (const c of q.conds) if (!condPasses(p, c)) return false;
  return true;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The minors pool reads like a prospect list: site consensus first, then value. */
const byConsensus = (a: any, b: any) => (a.consensusRank ?? 1e9) - (b.consensusRank ?? 1e9) || String(a.name).localeCompare(String(b.name)) || (a.rank ?? 1e9) - (b.rank ?? 1e9);

export interface QueryResult<T> {
  /** Every match (before the page is cut). */
  total: number;
  /** This page's rows. Empty for countOnly. */
  players: T[];
  page: number;
  pages: number;
  /** Each level pool's size under the Show choice, for the Level menu and chips. Dynasty only. */
  poolCounts: Record<Level, number> | null;
}

/**
 * Filter, sort and page one slot's board. `rows` is the board in its natural order (value, with the unpriced
 * tail in site consensus order). A search ignores every filter and is handled by `searchBoards`.
 */
export function queryBoard<T extends { id: string }>(rows: T[], q: BoardQuery, ctx: QueryCtx): QueryResult<T> {
  const counts: Record<Level, number> = { mlb: 0, minors: 0, il: 0, all: 0 };
  const dynasty = rows.some((r: any) => r.lv);
  const matched: T[] = [];
  for (const p of rows as any[]) {
    if (!showPasses(p, q.show, ctx.watched)) continue;
    if (dynasty) {
      counts.all++;
      if (p.lv?.mlb) counts.mlb++;
      if (p.lv?.minors) counts.minors++;
      if (p.lv?.il) counts.il++;
    }
    if (!levelPasses(p, q.level)) continue;
    if (!detailPasses(p, q, ctx)) continue;
    matched.push(p);
  }
  return finish(matched, q, ctx, dynasty ? counts : null, q.level === "minors" && dynasty);
}

/** Search: hitters and pitchers, every availability and level; the filters stay as they were for when the search clears. */
export function searchBoards<T extends { id: string; name: string }>(boards: { slot: "H" | "P"; rows: T[] }[], q: BoardQuery, ctx: QueryCtx): QueryResult<T & { kind: "H" | "P" }> {
  const fq = fold(q.q);
  const seen = new Set<string>();
  const out: (T & { kind: "H" | "P" })[] = [];
  for (const b of boards) {
    for (const r of b.rows) {
      if (seen.has(r.id) || !fold(String(r.name)).includes(fq)) continue;
      seen.add(r.id);
      out.push({ ...r, kind: b.slot });
    }
  }
  // Across both slots rank means different lists, so without a chosen sort: names that start with the text
  // first, then the priced players by dollars, then site consensus.
  if (!q.sort) {
    const starts = (r: any) => (fold(String(r.name)).startsWith(fq) || fold(String(r.name)).split(/\s+/).some((w) => w.startsWith(fq)) ? 0 : 1);
    out.sort((a: any, b: any) => starts(a) - starts(b) || (b.dollars ?? -1e9) - (a.dollars ?? -1e9) || byConsensus(a, b));
  }
  return finish(out, q, ctx, null, false);
}

function finish<T>(matched: T[], q: BoardQuery, ctx: QueryCtx, poolCounts: Record<Level, number> | null, consensus: boolean): QueryResult<T> {
  let list = consensus ? matched.slice().sort(byConsensus) : matched;
  if (q.sort) list = sortRows(list, q.dir, (p) => sortValue(p, q.sort!, q, ctx));
  const total = list.length;
  if (q.countOnly) return { total, players: [], page: 1, pages: 1, poolCounts };
  if (!q.paged) return { total, players: list, page: 1, pages: 1, poolCounts };
  const pages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, pages);
  return { total, players: list.slice((page - 1) * q.pageSize, page * q.pageSize), page, pages, poolCounts };
}

/** The week ahead for the clubs on this page only (teamSched7 used to carry every club on the board). */
export function schedFor<S>(sched: Record<string, S>, players: { team?: string | null; schedTeam?: string }[]): Record<string, S> {
  const out: Record<string, S> = {};
  for (const p of players) {
    const k = p.schedTeam ?? p.team;
    if (k && sched[k] && !out[k]) out[k] = sched[k];
  }
  return out;
}

/**
 * A Playoff Draft's Postseason view: players rank by the playoff points they have scored under the
 * league's weights, most first; a player with no playoff points has no rank. Returns copies with `rank` replaced,
 * so the cached board is untouched.
 */
export function rankByPlayoffPoints<T extends { id: string; points?: number | null; rank?: number | null }>(rows: T[]): T[] {
  const order = rows.filter((r) => r.points != null && Number(r.points) !== 0).slice().sort((a, b) => Number(b.points) - Number(a.points));
  const rankOf = new Map(order.map((r, i) => [r.id, i + 1]));
  return rows.map((r) => ({ ...r, rank: rankOf.get(r.id) ?? null }));
}
