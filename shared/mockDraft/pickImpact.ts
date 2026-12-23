/**
 * Mock Draft Machine room: Pick Impact and the Category Meter. Pure and RNG-free.
 *
 * For every candidate the room asks one question: what does drafting him do
 * to my projected standings right now? The answer is numbers, never prose:
 * per category, my rank among the room's teams before and after the pick,
 * the stat he adds (counting stats) or my new total (rate stats); then roto
 * points before and after and my projected finish.
 *
 * Projected standings are full-season rosters: each team's drafted players
 * at their Frank projection lines, plus a replacement-level line in every
 * starting seat it has not filled yet (`replacementFill`). Without the fill a
 * first-round room ranks every team 8th in pitching at 0, and any arm jumps
 * to 1st in four categories; with it, a pick's gain is his margin over the
 * player the seat would otherwise hold. Category math is `standings.ts` (the
 * recap's): counting stats sum, AVG is hits / at-bats or PA-weighted, ERA and
 * WHIP are IP-weighted; roto points N for the best, 1 for the worst, ties
 * split.
 *
 * Scoring seam: this module is the standard 5x5 roto room (`ROTO_5X5`).
 * Every other P1 format (custom roto categories, H2H Categories, H2H Points,
 * Total Points) reads `formatImpact.ts`, which shares the roster lines
 * (`roomLines`) and the row shape and scores through the
 * baseball scoring owner. The room calls `roomImpactBaseline` /
 * `roomImpactTable` there, which pick the path.
 */
import { categoryTotal, projectedFinish, ROTO_5X5, type CategoryDef, type StatLineLike } from "./standings";
import { ordinal } from "../hosted/keeperCost";
import { fmtFixed } from "../hosted/numberFormats";
import { remainingPickCount } from "./engine";
import { expectedAfter, expectedRank, expectedRoom, spreadOf, type ExpectedRoom, type OpenSeats } from "./expectedRanks";
import { rosterOfTeam } from "./needs";
import type { DraftState, PoolPlayer } from "./types";

/** One player's projection lines. A two-way player (Ohtani) carries both and
 *  counts on both sides, wherever the pool lists him. */
export interface PlayerLines {
  hitter?: StatLineLike;
  pitcher?: StatLineLike;
}

/** Projection lines by pool player id. */
export type ProjectionBook = ReadonlyMap<string, PlayerLines>;

export interface SideLines { hitters: StatLineLike[]; pitchers: StatLineLike[] }

/** What the room ranks on: roto points, expected weekly category wins (H2H
 *  Categories) or projected fantasy points (H2H Points, Total Points). */
export type ImpactMetric = "roto" | "catWins" | "points";

export interface CategoryImpact {
  key: string;
  label: string;
  side: CategoryDef["side"];
  /** True for ERA and WHIP style stats (rank ascending). */
  lowerIsBetter: boolean;
  /** Counting stats sum; rate stats are weighted averages. */
  rate: boolean;
  digits: number;
  /** 1 = best in the room. */
  rankBefore: number;
  rankAfter: number;
  /** Positive = ranks gained (5th to 3rd = +2). */
  rankChange: number;
  /** The user's drafted players only (no replacement lines), so the meter
   *  reads what he has actually drafted. Ranks and points
   *  still count the replacement lines in open seats.
   */
  valueBefore: number | null;
  valueAfter: number | null;
  /** Counting stats: what the candidate adds. Null for rate stats and for a
   *  side the candidate has no line on. */
  added: number | null;
  /** The candidate's own projection in this category (his rate for a rate stat); absent on a side he has no line on,
   *  and on the before rows, which have no candidate. */
  own?: number | null;
  /** The candidate has a projection line on this category's side. */
  touched: boolean;
  /** The user has drafted a player on this category's side. Until they have,
   *  the room shows no stat or rank for the category; the
   *  numbers above still count the replacement lines so Pick Impact stays
   *  fair.
   */
  drafted: boolean;
  /** `drafted` after the pick: also true when the candidate is the first. */
  draftedAfter: boolean;
}

export interface ImpactSummary {
  metric: ImpactMetric;
  /** Empty in points formats. */
  cats: CategoryImpact[];
  pointsBefore: number;
  pointsAfter: number;
  pointsGain: number;
  /** Projected finish among the room's teams, 1 = first. */
  finishBefore: number;
  finishAfter: number;
  /** Positive = places gained. */
  finishChange: number;
  teams: number;
}

export interface PickImpactRow extends ImpactSummary {
  playerId: string;
}

/** Everything a candidate evaluation needs, computed once per displayed pick. */
export interface ImpactBaseline {
  categories: CategoryDef[];
  teams: number;
  /** Index of the user's team in the per-team arrays. */
  me: number;
  /** The user's drafted lines (replacement lines not included). */
  mine: SideLines;
  /** Replacement lines still standing in the user's open starting seats. */
  mineOpen: { hitters: number; pitchers: number };
  /** Players the user has drafted on each side (with or without a line). */
  mineSeated: { hitters: number; pitchers: number };
  fill: ReplacementFill | null;
  /** totals[c][t]: category c, team t (the user's own entry included). */
  totals: Array<Array<number | null>>;
  /** Every team's expected standing while seats are still to be drafted (expectedRanks.ts). */
  room: ExpectedRoom;
  before: ImpactSummary;
}

const EPS = 1e-9;

/** Replacement level for open starting seats: the average line of the
 *  `teams` players just past the starter cut on each side, ranked by Frank
 *  dollars. Null lines (thin books) leave seats empty. */
export interface ReplacementFill {
  hitter: StatLineLike | null;
  pitcher: StatLineLike | null;
  hitterSeats: number;
  pitcherSeats: number;
  /** The starters on each side (the players ahead of the replacement band), whose lines say how far one seat can move
   *  a category (seatSpread). Absent = no doubt is counted and every rank is the plain one. */
  hitterPool?: StatLineLike[];
  pitcherPool?: StatLineLike[];
}

function averageLine(lines: StatLineLike[]): StatLineLike | null {
  if (!lines.length) return null;
  const sum: Record<string, number> = {};
  for (const l of lines) {
    for (const [k, v] of Object.entries(l)) if (typeof v === "number" && Number.isFinite(v)) sum[k] = (sum[k] ?? 0) + v;
  }
  const out: StatLineLike = {};
  for (const [k, v] of Object.entries(sum)) out[k] = v / lines.length;
  return out;
}

export function replacementFill(
  book: ProjectionBook,
  dollars: ReadonlyMap<string, number>,
  config: Pick<DraftState["config"], "teams" | "slots">,
): ReplacementFill {
  const { config: seats } = projectionRequestFor(config);
  const band = (side: keyof PlayerLines, starters: number) => {
    const ranked = Array.from(book.entries())
      .filter(([, l]) => l[side])
      .sort((a, b) => (dollars.get(b[0]) ?? -Infinity) - (dollars.get(a[0]) ?? -Infinity));
    const cut = Math.min(config.teams * starters, Math.max(0, ranked.length - config.teams));
    return { line: averageLine(ranked.slice(cut, cut + config.teams).map(([, l]) => l[side]!)), pool: ranked.slice(0, cut).map(([, l]) => l[side]!) };
  };
  const hitters = band("hitter", seats.rosterHitters);
  const pitchers = band("pitcher", seats.rosterPitchers);
  return {
    hitter: hitters.line,
    pitcher: pitchers.line,
    hitterSeats: seats.rosterHitters,
    pitcherSeats: seats.rosterPitchers,
    hitterPool: hitters.pool,
    pitcherPool: pitchers.pool,
  };
}

const spreadCache = new WeakMap<ReplacementFill, Map<string, number>>();

/**
 * How far one starting seat moves a team's total in a category: the spread, across the starters on that side, of
 * `withOne(line)`, a team's total with that starter in one seat and the replacement line in the rest. It depends on the
 * league shape and the projections only, so it is worked out once per fill and category `key`.
 */
export function seatSpread(fill: ReplacementFill, side: CategoryDef["side"], key: string, withOne: (line: StatLineLike) => number | null): number {
  let byKey = spreadCache.get(fill);
  if (!byKey) spreadCache.set(fill, (byKey = new Map()));
  const hit = byKey.get(key);
  if (hit != null) return hit;
  const pool = side === "hitting" ? fill.hitterPool : fill.pitcherPool;
  const values = (pool ?? []).map(withOne).filter((v): v is number => v != null && Number.isFinite(v));
  const spread = spreadOf(values);
  byKey.set(key, spread);
  return spread;
}

/** A side's replacement lines for every starting seat but one (seatSpread's "the rest"). */
export function restOfSide(fill: ReplacementFill, side: CategoryDef["side"]): StatLineLike[] {
  const line = side === "hitting" ? fill.hitter : fill.pitcher;
  const seats = side === "hitting" ? fill.hitterSeats : fill.pitcherSeats;
  return line && seats > 1 ? new Array<StatLineLike>(seats - 1).fill(line) : [];
}

const PITCHER_POS = new Set(["SP", "RP", "P"]);

/** Drafted lines plus a replacement line in each open starting seat. A
 *  player without a projection still holds his seat (by position). */
function rosterLines(players: PoolPlayer[], book: ProjectionBook, fill: ReplacementFill | null): {
  lines: SideLines;
  open: { hitters: number; pitchers: number };
  seated: { hitters: number; pitchers: number };
} {
  const lines: SideLines = { hitters: [], pitchers: [] };
  let hitSeats = 0;
  let armSeats = 0;
  for (const p of players) {
    if (p.position === "PICK") continue;
    const l = book.get(p.id);
    if (l?.hitter) lines.hitters.push(l.hitter);
    if (l?.pitcher) lines.pitchers.push(l.pitcher);
    if (l?.hitter || (!l && !PITCHER_POS.has(p.position))) hitSeats++;
    if (l?.pitcher || (!l && PITCHER_POS.has(p.position))) armSeats++;
  }
  const open = {
    hitters: fill?.hitter ? Math.max(0, fill.hitterSeats - hitSeats) : 0,
    pitchers: fill?.pitcher ? Math.max(0, fill.pitcherSeats - armSeats) : 0,
  };
  return { lines, open, seated: { hitters: hitSeats, pitchers: armSeats } };
}

function withFill(lines: StatLineLike[], line: StatLineLike | null | undefined, n: number): StatLineLike[] {
  if (!line || n <= 0) return lines;
  return [...lines, ...new Array<StatLineLike>(n).fill(line)];
}

const sideOf = (lines: SideLines, cat: CategoryDef) => (cat.side === "hitting" ? lines.hitters : lines.pitchers);

/** Competition rank of `values[i]`: 1 + the teams strictly better. A null
 *  total is worse than any number. */
export function rankIn(values: ReadonlyArray<number | null>, i: number, lowerIsBetter = false): number {
  const key = (v: number | null) => (v == null ? (lowerIsBetter ? Infinity : -Infinity) : v);
  const mine = key(values[i]);
  let better = 0;
  for (let t = 0; t < values.length; t++) {
    if (t === i) continue;
    const k = key(values[t]);
    if (lowerIsBetter ? k < mine - EPS : k > mine + EPS) better++;
  }
  return better + 1;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Roto points and projected finish of team `me` from every team's expected standing (expectedRanks.ts): a category
 *  is worth 1 plus the teams you are expected to finish ahead of. With nothing left to draft these are the roto points
 *  of standings.ts. */
function standingsOf(total: readonly number[], categories: number, me: number) {
  const points = total.map((t) => round1(categories + t));
  return { points: points[me], finish: projectedFinish(points, me) };
}

/** Every team's roto points as the baseline counts them, by team index (the recap's Projected Standings). */
export function baselinePoints(base: ImpactBaseline): number[] {
  return base.room.total.map((t) => round1(base.categories.length + t));
}

/** A category rank for display: the expected place while seats that move it are still to be drafted, the plain rank
 *  (ties share the better place) once none are. */
function shownRank(unsure: boolean, ahead: number, values: ReadonlyArray<number | null>, me: number, lowerIsBetter: boolean): number {
  return unsure ? expectedRank(ahead, values.length) : rankIn(values, me, lowerIsBetter);
}

/** Every team's roster lines with open starting seats filled, plus the
 *  user's own drafted lines and open seats. The user's team is
 *  `config.userTeams[0]` and reads its roster through `userRoster` (traded
 *  picks included); every other team reads `teamRoster`. Both count the
 *  keepers a team owns before their picks come up. */
export function roomLines(state: DraftState, book: ProjectionBook, fill: ReplacementFill | null): {
  me: number;
  filled: SideLines[];
  mine: SideLines;
  mineOpen: { hitters: number; pitchers: number };
  mineSeated: { hitters: number; pitchers: number };
  /** Each team's open starting seats it still has picks to draft (expectedRanks.ts): a seat no pick is left for
   *  stays a replacement line, with nothing in doubt, so a finished draft has none. */
  toDraft: OpenSeats[];
} {
  const me = state.config.userTeams[0] ?? 0;
  const rosters = [];
  const toDraft: OpenSeats[] = [];
  for (let t = 0; t < state.config.teams; t++) {
    const r = rosterLines(rosterOfTeam(state, t), book, fill);
    rosters.push(r);
    const seats = r.open.hitters + r.open.pitchers;
    const share = seats > 0 && !state.complete ? Math.min(1, remainingPickCount(state, t) / seats) : 0;
    toDraft.push({ hitters: r.open.hitters * share, pitchers: r.open.pitchers * share });
  }
  const filled = rosters.map((r): SideLines => ({
    hitters: withFill(r.lines.hitters, fill?.hitter, r.open.hitters),
    pitchers: withFill(r.lines.pitchers, fill?.pitcher, r.open.pitchers),
  }));
  return { me, filled, mine: rosters[me].lines, mineOpen: rosters[me].open, mineSeated: rosters[me].seated, toDraft };
}

/** The user's seats still to draft once he takes a player with `lines`: one fewer on each side the player has a line
 *  on (roomLines.toDraft). */
export function toDraftAfter(mine: OpenSeats, lines: PlayerLines): OpenSeats {
  return { hitters: lines.hitter ? Math.max(0, mine.hitters - 1) : mine.hitters, pitchers: lines.pitcher ? Math.max(0, mine.pitchers - 1) : mine.pitchers };
}

/** Whether the user has drafted anyone on `side` (CategoryImpact.drafted). */
export function draftedOnSide(seated: { hitters: number; pitchers: number }, side: CategoryDef["side"]): boolean {
  return (side === "hitting" ? seated.hitters : seated.pitchers) > 0;
}

/** The user's filled lines with `lines` added: on each side he has a line,
 *  he takes an open starting seat (one replacement line fewer) if there is
 *  one; a side he has no line on stays as it was. */
function mineWith(
  base: { mine: SideLines; mineOpen: { hitters: number; pitchers: number }; fill: ReplacementFill | null },
  lines: PlayerLines,
): SideLines {
  const { mine, mineOpen, fill } = base;
  return {
    hitters: lines.hitter ? [...withFill(mine.hitters, fill?.hitter, mineOpen.hitters - 1), lines.hitter] : withFill(mine.hitters, fill?.hitter, mineOpen.hitters),
    pitchers: lines.pitcher ? [...withFill(mine.pitchers, fill?.pitcher, mineOpen.pitchers - 1), lines.pitcher] : withFill(mine.pitchers, fill?.pitcher, mineOpen.pitchers),
  };
}

/**
 * Per-team category totals for the room as it stands. The user's team is
 * `config.userTeams[0]` and reads its roster through `userRoster` (traded
 * picks included); every other team reads `teamRoster` (roomLines).
 */
export function impactBaseline(
  state: DraftState,
  book: ProjectionBook,
  categories: CategoryDef[] = ROTO_5X5,
  fill: ReplacementFill | null = null,
): ImpactBaseline {
  const teams = state.config.teams;
  const { me, filled, mine, mineOpen, mineSeated, toDraft } = roomLines(state, book, fill);
  const totals = categories.map((cat) => filled.map((r) => categoryTotal(sideOf(r, cat), cat)));
  const rest = fill ? { hitting: restOfSide(fill, "hitting"), pitching: restOfSide(fill, "pitching") } : null;
  const room = expectedRoom(categories.map((cat, c) => ({
    values: totals[c], lowerIsBetter: !!cat.lowerIsBetter, side: cat.side,
    spread: fill && rest ? seatSpread(fill, cat.side, cat.key, (l) => categoryTotal([...rest[cat.side], l], cat)) : 0,
  })), toDraft, me);
  const { points, finish } = standingsOf(room.total, categories.length, me);
  const cats: CategoryImpact[] = categories.map((cat, c) => {
    const rank = shownRank(room.unsure[c], room.ahead[c][me], totals[c], me, !!cat.lowerIsBetter);
    const drafted = draftedOnSide(mineSeated, cat.side);
    const value = categoryTotal(sideOf(mine, cat), cat);
    return {
      key: cat.key, label: cat.label, side: cat.side, lowerIsBetter: !!cat.lowerIsBetter, rate: isRate(cat), digits: cat.digits,
      rankBefore: rank, rankAfter: rank, rankChange: 0,
      valueBefore: value, valueAfter: value, added: null, touched: false, drafted, draftedAfter: drafted,
    };
  });
  return {
    categories, teams, me, mine, mineOpen, mineSeated, fill, totals, room,
    before: { metric: "roto", cats, pointsBefore: points, pointsAfter: points, pointsGain: 0, finishBefore: finish, finishAfter: finish, finishChange: 0, teams },
  };
}

function isRate(cat: CategoryDef): boolean {
  return cat.key === "avg" || cat.key === "era" || cat.key === "whip" || !!cat.lowerIsBetter;
}

/** What drafting `playerId` does to the user's projected standings. Null when
 *  he has no projection line. */
export function pickImpact(base: ImpactBaseline, book: ProjectionBook, playerId: string): PickImpactRow | null {
  const lines = book.get(playerId);
  if (!lines || (!lines.hitter && !lines.pitcher)) return null;
  const { categories, me, teams } = base;
  const totalsAfter = base.totals.map((row) => row.slice());
  const mineAfter = mineWith(base, lines);
  categories.forEach((cat, c) => {
    if (cat.side === "hitting" ? lines.hitter : lines.pitcher) totalsAfter[c][me] = categoryTotal(sideOf(mineAfter, cat), cat);
  });
  const after = expectedAfter(
    base.room,
    categories.map((cat, c) => ((cat.side === "hitting" ? lines.hitter : lines.pitcher) ? totalsAfter[c][me] : undefined)),
    toDraftAfter(base.room.open[me], lines),
  );
  const cats: CategoryImpact[] = categories.map((cat, c) => {
    const own = cat.side === "hitting" ? lines.hitter : lines.pitcher;
    const prev = base.before.cats[c];
    if (!own) return { ...prev };
    const rankAfter = shownRank(after.unsure[c], after.mine[c], totalsAfter[c], me, !!cat.lowerIsBetter);
    return {
      ...prev,
      rankAfter,
      rankChange: prev.rankBefore - rankAfter,
      valueAfter: categoryTotal([...sideOf(base.mine, cat), own], cat),
      added: prev.rate ? null : categoryTotal([own], cat),
      own: categoryTotal([own], cat),
      touched: true,
      draftedAfter: true,
    };
  });
  const { points, finish } = standingsOf(after.total, categories.length, me);
  const b = base.before;
  return {
    playerId,
    metric: "roto",
    cats,
    pointsBefore: b.pointsBefore,
    pointsAfter: points,
    pointsGain: Math.round((points - b.pointsBefore) * 10) / 10,
    finishBefore: b.finishBefore,
    finishAfter: finish,
    finishChange: b.finishBefore - finish,
    teams,
  };
}

/** Impact rows for many ids, keyed by id (ids without a line are absent). */
export function pickImpactTable(base: ImpactBaseline, book: ProjectionBook, ids: readonly string[]): Map<string, PickImpactRow> {
  const out = new Map<string, PickImpactRow>();
  for (const id of ids) {
    const row = pickImpact(base, book, id);
    if (row) out.set(id, row);
  }
  return out;
}

/**
 * The Pick Impact rows: the user's queue plus the top
 * `topN` available players by roto points gained, de-duplicated, sorted by
 * points gained (ties: the earlier board order of `availableIds`, so the
 * better-priced player leads). Queue players without a line trail.
 */
export function impactCandidates(
  table: ReadonlyMap<string, PickImpactRow>,
  availableIds: readonly string[],
  queueIds: readonly string[],
  topN = 3,
): string[] {
  const order = new Map(availableIds.map((id, i) => [id, i]));
  const byGain = (a: string, b: string) =>
    (table.get(b)?.pointsGain ?? -Infinity) - (table.get(a)?.pointsGain ?? -Infinity)
    || (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity);
  const top = availableIds.filter((id) => table.has(id)).sort(byGain).slice(0, topN);
  const ids = Array.from(new Set([...queueIds.filter((id) => order.has(id)), ...top]));
  return ids.sort(byGain);
}

/**
 * The categories a pick lifts you most in (the league room's Best Options, "Biggest jumps: HR 5th → 3rd"): those he
 * adds to, on a side you have already drafted on, that gain
 * at least one place, most places first; the scoring's own category order breaks ties. At most `n`.
 */
export function biggestJumps(row: Pick<ImpactSummary, "cats">, n = 2): CategoryImpact[] {
  return row.cats
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.drafted && c.touched && c.rankChange > 0)
    .sort((a, b) => b.c.rankChange - a.c.rankChange || a.i - b.i)
    .slice(0, n)
    .map(({ c }) => c);
}

/** A category value as the room prints it: ".275", "3.08", "92", "1,312".
 *  Three-digit rates (AVG, OBP, SLG) drop the leading zero; a count of 1,000 or
 *  more prints with its comma.
 */
export function formatCategoryValue(v: number | null, cat: Pick<CategoryImpact, "key" | "digits">): string {
  if (v == null) return "-";
  if (cat.key === "avg" || cat.digits === 3) return v.toFixed(3).replace(/^0(?=\.)/, "");
  return fmtFixed(v, cat.digits);
}

/** "1st", "2nd", "3rd": the one owner is shared/hosted/keeperCost.ts. */
export { ordinal };

/** "+6", "+0.5", "-1": roto points as the room prints a gain. */
export function formatGain(n: number): string {
  const v = Math.round(n * 10) / 10;
  const s = Number.isInteger(v) ? String(Math.abs(v)) : Math.abs(v).toFixed(1);
  return `${v < 0 ? "-" : "+"}${s}`;
}

/** Column and tile labels for the room's metric. */
export function impactLabels(metric: ImpactMetric): { gain: string; short: string; finish: string; finishLong: string } {
  if (metric === "catWins") return { gain: "Cat Wins", short: "Wins", finish: "Finish", finishLong: "Projected Finish" };
  if (metric === "points") return { gain: "Proj Pts", short: "Pts", finish: "Pts Rank", finishLong: "Projected Pts Rank" };
  return { gain: "Roto Pts", short: "Pts", finish: "Finish", finishLong: "Projected Finish" };
}

/** A team total for the metric: "64.5" roto points, "5.4" category wins, "8,412" fantasy points. */
export function formatMetric(v: number, metric: ImpactMetric): string {
  if (metric === "points") return Math.round(v).toLocaleString("en-US");
  if (metric === "catWins") return v.toFixed(1);
  return String(v);
}

/** Rank band for the cell color: top third, middle third, bottom third. */
export function rankBand(rank: number, teams: number): "top" | "mid" | "low" {
  if (rank <= Math.ceil(teams / 3)) return "top";
  if (rank <= Math.ceil((2 * teams) / 3)) return "mid";
  return "low";
}

/** Position on the meter's rank track, 0..100, right = better (1st). */
export function rankTrackPct(rank: number, teams: number): number {
  if (teams <= 1) return 100;
  return ((teams - rank + 0.5) / teams) * 100;
}

/** The public player-values response (POST /api/projections/player-values)
 *  narrowed to what the room reads. */
export interface PlayerValuesLike {
  hitters?: Array<{ playerId: string; dollars?: number | null; stats?: StatLineLike | null }>;
  pitchers?: Array<{ playerId: string; dollars?: number | null; stats?: StatLineLike | null }>;
}

/** Projection lines and Frank dollars by player id. A two-way player keeps
 *  both lines; his dollar figure is the larger side's. */
export function bookFromPlayerValues(resp: PlayerValuesLike | null | undefined): { book: Map<string, PlayerLines>; dollars: Map<string, number> } {
  const book = new Map<string, PlayerLines>();
  const dollars = new Map<string, number>();
  const take = (rows: PlayerValuesLike["hitters"], side: keyof PlayerLines) => {
    for (const r of rows ?? []) {
      if (!r?.playerId || !r.stats) continue;
      const cur = book.get(r.playerId) ?? {};
      cur[side] = r.stats;
      book.set(r.playerId, cur);
      if (typeof r.dollars === "number" && Number.isFinite(r.dollars)) {
        dollars.set(r.playerId, Math.max(dollars.get(r.playerId) ?? -Infinity, r.dollars));
      }
    }
  };
  take(resp?.hitters, "hitter");
  take(resp?.pitchers, "pitcher");
  return { book, dollars };
}

const PITCHER_SLOTS = new Set(["SP", "RP", "P"]);

/** The player-values request for a mock room: the room's team count and its
 *  starting hitter and pitcher seats (bench excluded), so Frank's dollars are
 *  priced for this league shape. Full-season ("preseason") lines off-season,
 *  rest-of-season lines in season (the endpoint decides).
 *
 *  Always every player Frank projects (`allPlayers`), not just the endpoint's default cut of the league's pool
 *  times 1.25 (at most 400 a side): a deep draft runs past that cut, and a player under it showed a blank line in
 *  the room. Everyone inside
 *  the cut keeps the same dollars; the ones past it are priced against the same pool.
 *
 *  `per600` asks for the projections owner's Per 600 PA view instead: the same players' lines at a
 *  full season of playing time and the dollars priced on them, for every player Frank projects, so a part-time bat
 *  outside the league's pool still has his line. Only a preseason set has that view; in season the endpoint answers
 *  with the rest-of-season lines as they are.
 */
export function projectionRequestFor(config: Pick<DraftState["config"], "teams" | "slots">, opts: { per600?: boolean } = {}): {
  basis: "preseason";
  config: { teams: number; rosterHitters: number; rosterPitchers: number };
  per600?: true;
  allPlayers: true;
} {
  let hitters = 0;
  let pitchers = 0;
  for (const [key, n] of Object.entries(config.slots ?? {})) {
    if (key === "BN" || !n) continue;
    if (PITCHER_SLOTS.has(key)) pitchers += n;
    else hitters += n;
  }
  return {
    basis: "preseason",
    config: { teams: config.teams, rosterHitters: hitters || 14, rosterPitchers: pitchers || 9 },
    allPlayers: true,
    ...(opts.per600 ? { per600: true as const } : {}),
  };
}
