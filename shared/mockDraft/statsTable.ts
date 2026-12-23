/**
 * The live room's stats table: which stat columns a league
 * shows, a player's value in each, the header sort, All's Hitters and Pitchers sections (or One List's two-line
 * headers), the $ column and the "Your Pick" lines. Pure. Every number comes from the baseball scoring owner
 * (shared/hosted/scoringFormats.ts: derivedStat, isLowerBetter) over a player's line in ledger keys
 * (shared/hosted/ledgerLines.ts); this module only picks the columns, lays the values out and orders the rows. Shared so the app's draft pool (server/hosted/draftRoomStats.ts) prints the same cells the website's room does.
 */
import { VALUE_VIEW_DOLLAR_FIELD, type ValueView } from "@shared/baseball/valueViews";
import {
  DEFAULT_ROTO_CATS, categoryInputs, knownCategoryValue, isLowerBetter, isPitcherStat, isPointsFormat, scoringContext, statShort, type ScoringContext, type StatLine,
} from "../hosted/scoringFormats";
import { valueLedgerLine } from "../hosted/ledgerLines";
import { isHitterPos, isPitcherOnlyPos, isPitcherPos } from "../hosted/rosterSlots";
import { STAT_BY_KEY } from "../hosted/statCatalog";
import { positionsOf, type PoolPlayer } from "./types";
import { fmtStat } from "../hosted/numberFormats";
import { orderCats } from "../hosted/categoryOrder";

export type StatSide = "hitting" | "pitching";
/** The All / Hitters / Pitchers control. */
export type PlayerKind = "all" | "hitters" | "pitchers";
/** How All lays out: a Hitters table over a Pitchers table ("split", the default), or every player
 *  in one list under two-line headers, the hitter category over the pitcher one ("one").
 */
export type AllLayout = "split" | "one";

export interface StatColumn {
  key: string;
  /** The header: the catalog's short name ("K" for K_P) or the league's own label for a custom category. */
  label: string;
  lowerIsBetter: boolean;
  /** The league's scoring context for its own categories; null on the 5x5 columns a side falls back to, so a
   *  league's lower-is-better list never flips a default column it does not score. */
  ctx: ScoringContext | null;
}

export interface RoomStatColumns { hitting: StatColumn[]; pitching: StatColumn[] }

/** One player's lines in ledger keys, per side (a two-way player carries both). */
export interface LedgerLines { hitter?: StatLine; pitcher?: StatLine }
export type LedgerBook = ReadonlyMap<string, LedgerLines>;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);

/**
 * The table's columns from the league's scoring (settings.scoring): its own categories, hitting and pitching apart,
 * in the league's order. A points league, a league with no categories saved, or a side the league scores nothing on
 * reads the standard 5x5 (the owner's DEFAULT_ROTO_CATS, in its order).
 */
export function roomStatColumns(scoring: unknown): RoomStatColumns {
  const s = (scoring && typeof scoring === "object" ? scoring : {}) as { format?: unknown; categories?: unknown };
  const ctx = scoringContext(s);
  const own = isPointsFormat(s.format) ? [] : strings(s.categories);
  const side = (pitcher: boolean): StatColumn[] => {
    const mine = own.filter((k) => isPitcherStat(k, ctx) === pitcher);
    if (mine.length) return mine.map((key) => ({ key, label: statShort(key, ctx), lowerIsBetter: isLowerBetter(key, ctx), ctx }));
    return DEFAULT_ROTO_CATS.filter((k) => isPitcherStat(k) === pitcher)
      .map((key) => ({ key, label: statShort(key), lowerIsBetter: isLowerBetter(key), ctx: null }));
  };
  return { hitting: side(false), pitching: side(true) };
}

/**
 * The phone's list: at bats and innings lead every list whatever the league scores, so you can see how
 * much a player plays. A league that scores one keeps its own column, moved to the front, so it never reads twice.
 */
export function withPlayingTime(cols: RoomStatColumns): RoomStatColumns {
  const lead = (own: StatColumn[], key: string): StatColumn[] => [
    own.find((c) => c.key === key) ?? { key, label: statShort(key), lowerIsBetter: isLowerBetter(key), ctx: null },
    ...own.filter((c) => c.key !== key),
  ];
  return { hitting: lead(cols.hitting, "AB"), pitching: lead(cols.pitching, "IP") };
}

/** The columns a side reads. */
export const columnsFor = (cols: RoomStatColumns, side: StatSide): StatColumn[] => (side === "hitting" ? cols.hitting : cols.pitching);

/**
 * A column's value on one line, or null when the line cannot say: no line, a stat the source does not carry (a box
 * score stat missing from the line reads as no value, never as 0), or a rate with no denominator.
 */
export function statValue(col: StatColumn, line: StatLine | undefined): number | null {
  if (!line) return null;
  // A box score stat (or a key the catalog does not know) reads straight from the line, so only a line that states it has it.
  const def = STAT_BY_KEY.get(col.key);
  if (!col.ctx?.custom.has(col.key) && (!def || def.source === "feed") && !(col.key in line)) return null;
  // A derived stat or a league's formula is blank when the line leaves out a stat it reads. The book's lines come from value lines, which leave out what they
  // do not state (valueLedgerLine), so a stat missing here is one the source does not have.
  const unknown = categoryInputs(col.key, col.ctx).filter((k) => !(k in line));
  return knownCategoryValue(col.key, line, unknown, col.ctx);
}

/** A value as the table prints it: counts whole (a projection's 88.4 runs reads 88), rates the catalog's way
 *  (.274, 3.32), a custom category to its own precision; "-" when there is none. */
export function fmtStatCell(col: StatColumn, v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "-";
  const custom = col.ctx?.custom.get(col.key);
  if (custom) return custom.def.precision != null ? v.toFixed(custom.def.precision) : fmtStat(col.key, v);
  const format = STAT_BY_KEY.get(col.key)?.format ?? "count";
  return format === "count" ? String(Math.round(v)) : fmtStat(col.key, v);
}

/** Does the player belong in the All / Hitters / Pitchers view? A two-way player is in both. */
export function passesKind(p: Pick<PoolPlayer, "position" | "positions">, kind: PlayerKind): boolean {
  if (kind === "all") return true;
  const ps = positionsOf(p);
  return kind === "pitchers" ? isPitcherPos(ps) : isHitterPos(ps) || ps.length === 0;
}

/** The side a position chip names: a pitcher seat (SP, RP, P) pitches, any other position hits; "ALL" names none. */
function chipSide(pos: string): StatSide | null {
  if (!pos || pos === "ALL") return null;
  return isPitcherPos([pos]) ? "pitching" : "hitting";
}

/**
 * The side a row's stats read: the view's side. In All, the position chip's side when one is on (SP shows pitchers
 * only, so a two-way record under SP reads as a pitcher), else a pitcher-only player's pitching (everyone else hits).
 */
export function rowSide(p: Pick<PoolPlayer, "position" | "positions">, kind: PlayerKind, pos = "ALL"): StatSide {
  if (kind === "hitters") return "hitting";
  if (kind === "pitchers") return "pitching";
  return chipSide(pos) ?? (isPitcherOnlyPos(positionsOf(p)) ? "pitching" : "hitting");
}

/** All, split: the list as a Hitters section and a Pitchers section, each in list order, every row on the side it
 *  reads. A two-way player's two records (Ohtani the hitter, Ohtani the pitcher) each land in their own section. */
export function splitSections<T extends Pick<PoolPlayer, "position" | "positions">>(rows: readonly T[], pos = "ALL"): { hitters: T[]; pitchers: T[] } {
  const out = { hitters: [] as T[], pitchers: [] as T[] };
  for (const p of rows) (rowSide(p, "all", pos) === "pitching" ? out.pitchers : out.hitters).push(p);
  return out;
}

/** Players left in each tier among these rows (drafted rows shown by Show Drafted do not count). */
export function leftByTier(rows: readonly { tier?: number | null; taken?: boolean }[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const p of rows) if (!p.taken && p.tier != null) m.set(p.tier, (m.get(p.tier) ?? 0) + 1);
  return m;
}

/** The position chips the view offers: hitters' positions, pitchers', or every one. "ALL" stays first. */
export function kindChips(chips: readonly string[], kind: PlayerKind): string[] {
  if (kind === "all") return [...chips];
  return chips.filter((c) => c === "ALL" || (kind === "pitchers" ? isPitcherPos([c]) : !isPitcherPos([c])));
}

/** How many columns a table lays out: its side's, or in All's one list the longer side's (the shorter side leaves
 *  its extra columns blank). */
export function columnCount(cols: RoomStatColumns, kind: PlayerKind): number {
  if (kind === "hitters") return cols.hitting.length;
  if (kind === "pitchers") return cols.pitching.length;
  return Math.max(cols.hitting.length, cols.pitching.length);
}

export interface ColumnHead {
  /** The table's category; in All's one list the hitter category ("" past the hitting side's end). */
  label: string;
  /** All's one list: the pitcher category under the hitter one ("" past the pitching side's end); null in a table
   *  of one side. */
  under: string | null;
  /** The sort keys (statSortKey) of `label` and of `under`; null where there is no category. */
  key: string | null;
  underKey: string | null;
}

/** The header over each column: the side's categories; in All's one list both, hitter over pitcher ("R" over "W"). */
export function columnHeaders(cols: RoomStatColumns, kind: PlayerKind): ColumnHead[] {
  if (kind !== "all") {
    const side: StatSide = kind === "pitchers" ? "pitching" : "hitting";
    return columnsFor(cols, side).map((c) => ({ label: c.label, under: null, key: statSortKey(side, c), underKey: null }));
  }
  return Array.from({ length: columnCount(cols, kind) }, (_, i) => {
    const h = cols.hitting[i], p = cols.pitching[i];
    return { label: h?.label ?? "", under: p?.label ?? "", key: h ? statSortKey("hitting", h) : null, underKey: p ? statSortKey("pitching", p) : null };
  });
}

export interface StatCell {
  /** The printed value, "-" when there is none; "" past the end of a short side (All's one list only). */
  text: string;
  /** The column's sort key on this row's side (statSortKey); null past the end of a short side. */
  sortKey: string | null;
}

/** The side's line a row shows. */
const lineOf = (book: LedgerBook, id: string, side: StatSide) => (side === "hitting" ? book.get(id)?.hitter : book.get(id)?.pitcher);

/** One row's cells, in column order: plain values under headers that name them (in All's one list a hitter row
 *  sits under the top labels and a pitcher row under the bottom ones). */
export function rowCells(cols: RoomStatColumns, book: LedgerBook, p: Pick<PoolPlayer, "id" | "position" | "positions">, kind: PlayerKind, pos = "ALL"): StatCell[] {
  const side = rowSide(p, kind, pos);
  const own = columnsFor(cols, side);
  const line = lineOf(book, p.id, side);
  return Array.from({ length: columnCount(cols, kind) }, (_, i) => {
    const c = own[i];
    if (!c) return { text: "", sortKey: null };
    return { text: fmtStatCell(c, statValue(c, line)), sortKey: statSortKey(side, c) };
  });
}

// The header sort.

/** The table's order: "rank" (the room's own order: the board rank, or the odds or value horizon the room sorts
 *  by) or one stat column on one side (statSortKey); `dir` 1 is ascending, -1 descending. */
export interface StatSort { key: string; dir: 1 | -1 }
export const RANK_SORT: StatSort = { key: "rank", dir: 1 };

/** A stat column's sort key: its side and category ("hitting:HR"), so a hitter column never sorts the pitchers. */
export const statSortKey = (side: StatSide, col: Pick<StatColumn, "key">): string => `${side}:${col.key}`;

/** The sort keys of the league room's Pick Impact and odds columns (draft room overhaul wave 3). Every row has them,
 *  hitters and pitchers alike, so either sort reads in both of All split's tables. */
export const IMPACT_SORT = "impact";
export const ODDS_SORT = "odds";
/** The $ column: Frank's dollars for this league's shape. Hitters and pitchers both have one. */
export const DOLLAR_SORT = "dollars";
/** The ADP column: the market's average draft position, where the draft's pool carries one. */
export const ADP_SORT = "adp";
const ROW_SORTS: ReadonlySet<string> = new Set([IMPACT_SORT, ODDS_SORT, DOLLAR_SORT, ADP_SORT]);

/** An ADP as the room prints it: one decimal ("27.5"), "-" when the player has none. */
export function fmtAdp(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? "-" : v.toFixed(1);
}

/** The market's ADP by player for a room's pool (PoolPlayer.marketAdp), or null when no player carries one (a draft
 *  whose pool sends none). */
export function marketAdpBook(pool: readonly Pick<PoolPlayer, "id" | "marketAdp">[]): Map<string, number> | null {
  const out = new Map<string, number>();
  for (const p of pool) if (p.marketAdp != null && Number.isFinite(p.marketAdp)) out.set(p.id, p.marketAdp);
  return out.size ? out : null;
}

/** The Mock Draft Machine's ADP column: the board's own ADP, which
 *  the mock's pool carries in `adp` (marketAdp is a hosted league's). Null when no player has one.
 */
export function boardAdpBook(pool: readonly Pick<PoolPlayer, "id" | "adp">[]): Map<string, number> | null {
  return marketAdpBook(pool.map((p) => ({ id: p.id, marketAdp: p.adp })));
}

function sortColumn(cols: RoomStatColumns, key: string): { side: StatSide; col: StatColumn } | null {
  for (const side of ["hitting", "pitching"] as const) {
    const col = columnsFor(cols, side).find((c) => statSortKey(side, c) === key);
    if (col) return { side, col };
  }
  return null;
}

/** Is the list in the room's own order, top first (so the tier dividers read)? */
export const isRankOrder = (s: StatSort): boolean => s.key === "rank" && s.dir === 1;

/** The sort after a header click: the sorted column flips; a new stat column starts best first (the most HR, the
 *  lowest ERA; the biggest Impact, the likeliest to be there), Rk from the top. */
export function nextStatSort(cur: StatSort, key: string, cols: RoomStatColumns): StatSort {
  if (cur.key === key) return { key, dir: cur.dir === 1 ? -1 : 1 };
  if (key === "rank") return RANK_SORT;
  // ADP starts from the earliest pick.
  if (key === ADP_SORT) return { key, dir: 1 };
  return { key, dir: sortColumn(cols, key)?.col.lowerIsBetter ? 1 : -1 };
}

/** Rows with a value first, by it (ties keep the room's order), then every row without one in the room's order. */
function sortByValue<T>(rows: readonly T[], valueOf: (p: T) => number | null | undefined, dir: 1 | -1): T[] {
  const valued: { p: T; v: number; i: number }[] = [];
  const rest: T[] = [];
  rows.forEach((p, i) => {
    const v = valueOf(p);
    if (v != null && Number.isFinite(v)) valued.push({ p, v, i }); else rest.push(p);
  });
  valued.sort((a, b) => (a.v - b.v) * dir || a.i - b.i);
  return [...valued.map((x) => x.p), ...rest];
}

/** The list in a manager's Rank By order (room/rankBy.ts): the players that ranking has, by it, then the rest in the room's order. */
export function orderByRanks<T extends { id: string }>(rows: readonly T[], ranks: ReadonlyMap<string, number>): T[] {
  return sortByValue(rows, (p) => ranks.get(p.id), 1);
}

/**
 * The list in the header sort's order. Rk keeps the room's order (descending reverses it). A stat column orders the
 * rows that show it by their value (ties keep the room's order); every row without one (a pitcher under a hitting
 * column, a player with no line) follows in the room's order. A sort on a column the league does not show reads as Rk.
 * Impact, the odds and the $ column (IMPACT_SORT, ODDS_SORT, DOLLAR_SORT) order every row by `values` (the room's Pick
 * Impact gain, the chance he is still there, Frank's dollars), the rows it has no number for after.
 */
export function sortStatRows<T extends Pick<PoolPlayer, "id" | "position" | "positions">>(rows: readonly T[], cols: RoomStatColumns, book: LedgerBook, kind: PlayerKind, sort: StatSort, pos = "ALL", values?: ReadonlyMap<string, number> | null): T[] {
  if (sort.key === "rank") return sort.dir === 1 ? [...rows] : [...rows].reverse();
  if (ROW_SORTS.has(sort.key)) return sortByValue(rows, (p) => values?.get(p.id), sort.dir);
  const on = sortColumn(cols, sort.key);
  if (!on) return [...rows];
  return sortByValue(rows, (p) => (rowSide(p, kind, pos) === on.side ? statValue(on.col, lineOf(book, p.id, on.side)) : null), sort.dir);
}

/** The sort as one table shows it: the sorted column when the table has it, else Rk (its rows are in the room's
 *  order: the Pitchers table while the Hitters table sorts by HR). Impact, the odds and the $ column are in every table. */
export function tableSort(cols: RoomStatColumns, kind: PlayerKind, sort: StatSort): StatSort {
  if (sort.key === "rank" || ROW_SORTS.has(sort.key)) return sort;
  const on = sortColumn(cols, sort.key);
  if (!on) return RANK_SORT;
  if (kind === "all" || (kind === "hitters") === (on.side === "hitting")) return sort;
  return RANK_SORT;
}

// The phone's stat line: with Show Stats on, the
// list is one side at a time (Hitters | Pitchers), each row carries its line under a navy labels row, and a tap on a
// label sorts by it, best first; a second tap goes back to the room's order.

/**
 * The phone's columns: at bats or innings first (withPlayingTime), then the league's categories in the site's one order
 * (categoryOrder.ts orderCats), whatever order the commissioner saved them in.
 */
export function phoneStatColumns(cols: RoomStatColumns): RoomStatColumns {
  const lead = withPlayingTime(cols);
  const ordered = (own: StatColumn[], slot: "H" | "P"): StatColumn[] => {
    const [first, ...rest] = own;
    const keys = orderCats(rest.map((c) => c.key), slot);
    return [first, ...keys.map((k) => rest.find((c) => c.key === k)!)];
  };
  return { hitting: ordered(lead.hitting, "H"), pitching: ordered(lead.pitching, "P") };
}

/** The side a stat sort key names ("pitching:ERA" sorts pitchers); null for the room's own order and the row sorts. */
export function statSortSide(key: string): StatSide | null {
  const side = key.split(":")[0];
  return side === "hitting" || side === "pitching" ? side : null;
}

/** The side of the phone's Hitters | Pitchers switch. All reads as Hitters, the side it opens on. */
export const phoneSide = (kind: PlayerKind): Exclude<PlayerKind, "all"> => (kind === "pitchers" ? "pitchers" : "hitters");

/** The phone's sort: a stat column on the side it shows, else the room's own order (a desktop's $ or ADP sort, or a
 *  hitting sort while Pitchers shows, reads as the rank there). */
export function phoneSort(cols: RoomStatColumns, kind: PlayerKind, sort: StatSort): StatSort {
  const side = statSortSide(sort.key);
  if (!side || (side === "pitching") !== (phoneSide(kind) === "pitchers")) return RANK_SORT;
  return sortColumn(cols, sort.key) ? sort : RANK_SORT;
}

/** A tap on a phone label: the first sorts by it best first (the most HR, the lowest ERA), a second
 *  turns the sort off and the list is back in the room's order. No low-to-high.
 */
export function nextPhoneSort(cur: StatSort, key: string, cols: RoomStatColumns): StatSort {
  if (cur.key === key) return RANK_SORT;
  const on = sortColumn(cols, key);
  return on ? { key, dir: on.col.lowerIsBetter ? 1 : -1 } : RANK_SORT;
}

/** Season stat lines (the public Player Values `actuals` answer, each row's year-to-date line) in ledger keys. */
/** One side's row of the season answer: his year-to-date line and what it earned by each read (shared/baseball/valueViews.ts). */
type SeasonValueRow = { playerId: string; statsYtd?: Record<string, number | null> | null; dollarsGross?: number | null; dollars162?: number | null; dollarsEarned?: number | null };
export interface SeasonValuesLike {
  season?: number;
  hitters?: SeasonValueRow[];
  pitchers?: SeasonValueRow[];
}

/** The season's earned dollars by player for one read (Gross, Rate or Net). A two-way player keeps his better side, as
 *  the projections' dollars do (pickImpact.ts bookFromPlayerValues); a player the read has no figure for is left out. */
export function seasonDollarBook(resp: SeasonValuesLike | null | undefined, view: ValueView): Map<string, number> {
  const out = new Map<string, number>();
  const field = VALUE_VIEW_DOLLAR_FIELD[view];
  for (const r of [...(resp?.hitters ?? []), ...(resp?.pitchers ?? [])]) {
    const d = r?.[field];
    if (!r?.playerId || typeof d !== "number" || !Number.isFinite(d)) continue;
    out.set(r.playerId, Math.max(out.get(r.playerId) ?? -Infinity, d));
  }
  return out;
}

/** Each player's place by dollars, best first; players on the same dollars share the better place. */
export function dollarRanks(byId: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const sorted = Array.from(byId).sort((a, b) => b[1] - a[1]);
  sorted.forEach(([id, d], i) => out.set(id, i > 0 && sorted[i - 1][1] === d ? out.get(sorted[i - 1][0])! : i + 1));
  return out;
}
export function seasonLedgerBook(resp: SeasonValuesLike | null | undefined): Map<string, LedgerLines> {
  const out = new Map<string, LedgerLines>();
  const take = (rows: SeasonValuesLike["hitters"], side: keyof LedgerLines) => {
    for (const r of rows ?? []) {
      if (!r?.playerId || !r.statsYtd) continue;
      const cur = out.get(r.playerId) ?? {};
      cur[side] = valueLedgerLine(r.statsYtd, side === "hitter" ? "H" : "P");
      out.set(r.playerId, cur);
    }
  };
  take(resp?.hitters, "hitter");
  take(resp?.pitchers, "pitcher");
  return out;
}

/** Last 3 Years (GET /api/projections/last-3-years): each player's last three completed seasons combined on the
 *  server (shared/hosted/ledgerLines.ts combinedSeasonLedger), one line per side, already in ledger keys. */
export interface LastSeasonsLike {
  seasons?: number[];
  hitters?: Record<string, StatLine> | null;
  pitchers?: Record<string, StatLine> | null;
}
export function lastSeasonsLedgerBook(resp: LastSeasonsLike | null | undefined): Map<string, LedgerLines> {
  const out = new Map<string, LedgerLines>();
  const take = (rows: Record<string, StatLine> | null | undefined, side: keyof LedgerLines) => {
    for (const [id, line] of Object.entries(rows ?? {})) if (line) out.set(id, { ...out.get(id), [side]: line });
  };
  take(resp?.hitters, "hitter");
  take(resp?.pitchers, "pitcher");
  return out;
}

// The Stats menu: 2027 Projections, 2026 Stats, Last 3 Years.

/** Where the table's numbers come from: Frank's projected lines, last season's real ones, or the last three
 *  completed seasons' real lines combined. */
export type StatSource = "projections" | "season" | "last3";
export interface StatSourceOption { key: StatSource; label: string }

/** What the menu's labels read: the projections' season and basis as their request answered, and last season's
 *  year once the stats answer with it. */
export interface StatSourceFacts {
  projSeason: number | null;
  projBasis?: string | null;
  statsSeason?: number | null;
  /** There are none to pick: the menu leaves them out. */
  noProjections?: boolean;
}

/**Projections name their year ("2027 Projections"; "Rest of Season Projections"
 * in season). Last season is the year before a preseason set (in season, the rest-of-season lines and the stats are
 * the same year) until the stats answer with their own.
 */
export function statSourceOptions(f: StatSourceFacts): StatSourceOption[] {
  const statsYear = f.statsSeason ?? (f.projSeason == null ? null : f.projBasis === "preseason" ? f.projSeason - 1 : f.projSeason);
  const projLabel = f.projBasis === "ros" ? "Rest of Season Projections" : f.projSeason != null ? `${f.projSeason} Projections` : "Frank Projections";
  return [
    ...(f.noProjections ? [] : [{ key: "projections" as const, label: projLabel }]),
    { key: "season", label: statsYear != null ? `${statsYear} Stats` : "Last Season Stats" },
    { key: "last3", label: "Last 3 Years" },
  ];
}

/** The chosen source's name where the room titles its numbers (the player card): its menu label, except Last 3 Years
 *  names the seasons it covers once they answer ("2024 to 2026 Stats"). */
export function statSourceLabel(options: readonly StatSourceOption[], source: StatSource, lastSeasons?: readonly number[] | null): string {
  const s = source === "last3" ? lastSeasons ?? [] : [];
  if (s.length > 1) return `${s[0]} to ${s[s.length - 1]} Stats`;
  if (s.length === 1) return `${s[0]} Stats`;
  return options.find((o) => o.key === source)?.label ?? "";
}

/** The $ column's header: Frank's dollars name the season they are for ("2027 $"); null until the projections say. */
export const dollarColumnLabel = (season: number | null | undefined): string | null => (season != null ? season + " $" : null);

/** GET /api/hosted/drafts/:id/league-dollars: the league card's next-season value by player id, or `season` null where there is none. */
export interface LeagueDollarsLike { season: number | null; dollars: Record<string, number> }

/** The season room's "$" column: the dollars by player id and the season they name. */
export interface RoomDollarBook { season: number | null; byId: ReadonlyMap<string, number> }

/**
 * The season league room's "2027 $" column: the league's own dollars, the league player card's next-season
 * value (server/hosted/draftRoomStats.ts roomLeagueDollars), where that read answers a season; else the values call's
 * dollars for the room's shape and their season, as before. While the league read is still out (`pending`) the column
 * waits, empty, rather than show the values call's figures and then change them. A player the league's map lacks
 * prints "-", as the card does. Pure.
 */
export function roomDollarBook(proj: { season: number | null; dollars: ReadonlyMap<string, number> }, league: LeagueDollarsLike | null | undefined, pending: boolean): RoomDollarBook {
  if (pending) return { season: proj.season, byId: new Map() };
  if (league?.season == null) return { season: proj.season, byId: proj.dollars };
  return { season: league.season, byId: new Map(Object.entries(league.dollars ?? {}).filter(([, d]) => typeof d === "number" && Number.isFinite(d))) };
}

/** A dollar value as the room prints it: "$35.7", "-$1.2", "-" when there is none. */
export function fmtDollars(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "-";
  return v < 0 ? `-$${Math.abs(v).toFixed(1)}` : `$${v.toFixed(1)}`;
}

/**
 * Where the "Your Pick 2.09" lines sit in a list in rank order. `places` is each row's place among the players still on
 * the board (0 is the top), `picks` your next picks with how many picks come before each. A line sits above the first row
 * that would still be there at that pick; never above the list's first row, and the soonest pick wins a row two would share.
 * `before` is for a page past the first: the place of the last row on the board before it (-1 when none of those rows is
 * on the board), so a line can sit over the page's first row when the row before it, on the page before, comes too soon.
 * Null (the default) means the rows start the list. Returns the line's text by row index.
 */
export function yourPickLines(places: readonly number[], picks: readonly { away: number; label: string }[], before: number | null = null): Map<number, string> {
  const out = new Map<number, string>();
  for (const { away, label } of picks) {
    const at = places.findIndex((place) => place >= away);
    const opens = at > 0 || (at === 0 && before != null && before < away);
    if (opens && !out.has(at)) out.set(at, label);
  }
  return out;
}

/** Each player's place among everyone still on the board (0 is the top), from their ids in the board's order. */
export const boardPlaceMap = (availableInOrder: readonly string[]): Map<string, number> => new Map(availableInOrder.map((id, i) => [id, i]));

/**
 * The Your Pick lines for one page (`from` to `to`) of a list in rank order, by row index on the page. Each row's place is
 * on the whole board (`places`, boardPlaceMap), not its place in the list, so a list cut down by a side, a position or a
 * search puts each line where the board does; a drafted row (no place) never holds one. The page's first row can hold a
 * line when the list's row before it, on the page before, comes too soon.
 */
export function pageYourPickLines(places: ReadonlyMap<string, number>, listed: readonly { id: string }[], page: { from: number; to: number }, picks: readonly { away: number; label: string }[]): Map<number, string> {
  const placeOf = (r: { id: string }) => places.get(r.id) ?? -1;
  let before: number | null = null;
  if (page.from > 0) {
    before = -1;
    for (let i = Math.min(page.from, listed.length) - 1; i >= 0; i--) {
      const at = placeOf(listed[i]);
      if (at >= 0) { before = at; break; }
    }
  }
  return yourPickLines(listed.slice(page.from, page.to).map(placeOf), picks, before);
}
