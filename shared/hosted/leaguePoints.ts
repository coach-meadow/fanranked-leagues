/**"when you're doing strictly a
 * points league, can't you just approximate the points that the players are going to earn in the future based on your
 * projections and use that (because you have the rules for how the points are allocated in the leagues)? I feel like
 * that's the way forward, not necessarily shoehorning in a dollar value when it doesn't make sense"). Roto and category
 * leagues stay in dollars on the edge rule (shared/hosted/leagueFrank.ts). the
 * trade calculator's Seven-Year Window with a synced points league loaded and the Trade Finder read these points
 * (server/hosted/leagueTradeWindows.ts tradeWindowsPriced). The league's money screens show the same points as dollars at the
 * league's own rate, in place of the edge rule.
 *
 * The rule, pure, for each stored season of each player (server/projections/sevenYearStore.ts loadSevenYearLines; the
 * set is written by server/scripts/projections/frankSevenYear.ts):
 *  1. The scored line: what the stored line carries (hitters pa, ab, hr, runs, rbi, sb and hits = avg x ab; pitchers
 *     ip, so, wins, saves and er = era x ip / 9), plus every other stat the league weights at the player's own rate
 *     per PA or per inning on his next-season value line (server/projections/lab/valueLines.ts), times the season's PA
 *     or innings. A stat his value line lacks takes the average rate of the league pool's hitters, starters or
 *     relievers. Singles are hits less doubles, triples and homers, never under 0.
 *  2. The saves guard: a later season's saves per inning never pass his year-one rate (guardedSaves).
 *  3. Conditional points = the league's weights times the scored line; expected points = conditional x pActive (the
 *     stored later lines are conditional on him playing).
 *  4. Replacement level: the last player in the league's pool when the whole set is ranked by year-one expected
 *     points, hitters and pitchers apart, held for all seven seasons.
 *  5. Points above replacement = pActive x max(0, conditional - replacement); a point is a point, so hitters and
 *     pitchers compare directly.
 *  6. A season with no stored line (a rank-only row) is his stored standard dollars at one league-wide rate per side,
 *     and says it is an estimate.
 *  7. The band: the stored p25 and p75 dollars scaled by the season's points per stored dollar.
 * In dollars, for the money screens (pointsSeasonDollars, seasonsInPointsDollars):
 *  8. The league's rate, dollars per point above replacement, one for hitters and pitchers alike: its spendable auction
 *     dollars (teams x budget, less $1 for every pool spot, the valuation's own convention: valuation.ts dollarize) over
 *     its pool's year-one points above replacement (the top pool per side by year-one expected points, step 4's ranking).
 *  9. A season above replacement: rate x points above replacement, plus $1 x pActive for the roster spot's floor (so the
 *     pool's year-one dollars add up to the league's budget); an estimated season (step 6) has no $1. The band moves
 *     with it, never under $0.
 * 10. At or under replacement: $0 from the points, then the part under replacement the edge rule already shows. No new negative comes from the points: a prospect's thin stored line scores far
 *     under replacement on playing time, not quality.
 * The weights come in already mapped to value-line fields per side (server/hosted/playerValues.ts
 * valuationPointsWeights, the one map); this file never reads a league's own scoring keys.
 */
import { seasonsInLeague, storedBelow, type FrankSeasonLike } from "./leagueFrank";
import { tenths } from "./money";
import { finite } from "./jsonRead";

export type PointsSide = "hitter" | "pitcher";

/** A league's points per stat, per side, on value-line fields (playerValues.valuationPointsWeights). */
export interface SideWeights {
  hitters: Record<string, number>;
  pitchers: Record<string, number>;
}

/** One stored season with its stat line, as sevenYearStore.loadSevenYearLines reads it (SevenYearLineRow). */
export interface PointsStoredSeason extends FrankSeasonLike {
  /** 1 = year one, the set's first season. */
  yearsOut: number;
  playerType: PointsSide;
  stats: Record<string, unknown>;
}

/** A next-season value line (valueLines.getValueLines "preseason"): only its stats are read. */
export interface PointsValueLine {
  playerId: string;
  stats: Record<string, unknown>;
}

/** Stat per PA (hitters) or per inning (pitchers); a stat with no rate is absent. */
export type FillRates = Partial<Record<string, number>>;

/** Where a player's filled stats came from: his own value line, the pool's average, both, or none needed. */
export type PointsFill = "own" | "average" | "mixed" | "none";

/**
 * Everything the rule needs beyond a player's own rows, built once per league from the whole set (pointsContext).
 * Plain data; the loader caches it (server/hosted/leaguePoints.ts).
 */
export interface LeaguePointsContext {
  weights: SideWeights;
  pool: { hitters: number; pitchers: number };
  /** Year-one expected points of the last player in each side's pool (step 4). */
  replacement: { hitters: number; pitchers: number };
  /** Each player's own rates from his value line, by side and player id. */
  ownRates: { hitters: Map<string, FillRates>; pitchers: Map<string, FillRates> };
  /** The pool's average rates: hitters per PA, starters and relievers per inning (STARTER_IP splits them). */
  averageRates: { hitters: FillRates; starters: FillRates; relievers: FillRates };
  /** Points above replacement per stored standard dollar, by side, for seasons with no stored line (step 6). */
  noLineRate: { hitters: number; pitchers: number };
  /** Dollars per point above replacement (step 8); 0 where the context was built without a budget, which converts nothing. */
  dollarsPerPoint: number;
  /**
   * What the league weights that no season can score: `league` is the league's own keys with no field at all (the
   * loader passes playerValues.unvaluedCategories), `hitters` / `pitchers` the weighted fields with no rate anywhere.
   */
  unscored: { league: string[]; hitters: string[]; pitchers: string[] };
}

/** One season in points. */
export interface PointsSeason {
  season: number;
  pActive: number | null;
  /** Points if he plays; null for an estimated season (no stored line). */
  conditional: number | null;
  /** conditional x pActive; null for an estimated season. */
  expected: number | null;
  aboveReplacement: number;
  low: number;
  high: number;
  /** No stored line: aboveReplacement is his stored dollars at the league-wide rate (step 6). */
  estimated: boolean;
  /** A pitcher's saves as stored and after the guard (step 2). */
  saves?: { stored: number; guarded: number };
}

/** A player's seasons in points and their sums (to the tenth). */
export interface PlayerPoints {
  side: PointsSide;
  seasons: PointsSeason[];
  expected: number;
  aboveReplacement: number;
  /** At least one season is an estimate (no stored line). */
  estimated: boolean;
  fill: PointsFill;
}

/**
 * Innings that split a starter from a reliever for the average fill. Rostered pitchers' year-one stored innings in a
 * 30-team points league fall in two groups with a trough at 80 to 89 innings (19 arms, against 59 at 70
 * to 79 and 53 at 100 to 109), and almost no pitcher at 90 or more is projected for saves (7 of 279).
 */
export const STARTER_IP = 90;

/** What a stored line carries for each side, scored as stored. hits = avg x ab and er = era x ip / 9 come from it too. */
const CARRIED: Record<PointsSide, readonly string[]> = { hitter: ["pa", "ab", "hits", "hr", "runs", "rbi", "sb"], pitcher: ["ip", "so", "wins", "saves", "er"] };
/** The stats a stored line lacks, filled at a rate per PA or per inning. */
const FILLED: Record<PointsSide, readonly string[]> = { hitter: ["doubles", "triples", "bb", "hbp", "so", "cs"], pitcher: ["qs", "holds", "losses", "bb", "h", "hbp", "hra"] };
/** Hitter stats built from the others, and the filled stats each needs. */
const HIT_DERIVED: Record<string, readonly string[]> = { singles: ["doubles", "triples"], tb: ["doubles", "triples"] };

const num = (v: unknown): number => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? n : 0; };
const has = (v: unknown): boolean => v != null && v !== "" && Number.isFinite(Number(v));
const sideKey = (side: PointsSide) => (side === "hitter" ? "hitters" : "pitchers");
const volumeKey = (side: PointsSide) => (side === "hitter" ? "pa" : "ip");

/** Whether a stored season carries a stat line (a rank-only row carries only age and playing time). */
export function hasStoredLine(row: Pick<PointsStoredSeason, "playerType" | "stats">): boolean {
  const s = row.stats ?? {};
  return row.playerType === "hitter" ? has(s.hr) || has(s.avg) : has(s.so) || has(s.era);
}

/** The chance he plays that season, as the rule reads it: the stored pActive clamped to 0..1, 1 where the row has none. */
export const playingChance = (row: Pick<FrankSeasonLike, "pActive">): number => (finite(row.pActive) ? Math.max(0, Math.min(1, row.pActive)) : 1);

/**
 * The saves guard. Frank's later-season lines inflate saves: A later season's
 * saves per inning never pass his own year-one stored rate: min(stored, year-one saves / year-one innings x innings).
 * Year one is untouched, and a pitcher with no year-one innings keeps his stored saves (no rate to hold him to). A
 * guard, standing until the stored set is rebuilt at the source; neither the research script nor the set changes.
 */
export function guardedSaves(stored: number, ip: number, yearOne: { saves: number; ip: number } | null): number {
  if (!yearOne || !(yearOne.ip > 0)) return stored;
  return Math.min(stored, (yearOne.saves / yearOne.ip) * ip);
}

/** Points for a scored line: each weighted field it carries times its weight. */
export function linePoints(line: Readonly<Record<string, number>>, weights: Readonly<Record<string, number>>): number {
  let pts = 0;
  for (const [k, w] of Object.entries(weights)) if (finite(line[k]) && finite(w)) pts += line[k] * w;
  return pts;
}

/**
 * The low and high of a season: the stored p25 and p75 scaled by points above replacement per stored dollar, the low
 * never above the value and the high never below it (a stored range can sit off its own dollars); the value itself
 * without stored dollars or a range.
 */
export function pointsBand(aboveReplacement: number, row: Pick<FrankSeasonLike, "dollars" | "p25" | "p75">): { low: number; high: number } {
  if (finite(row.dollars) && row.dollars > 0 && finite(row.p25) && finite(row.p75)) {
    const per = aboveReplacement / row.dollars;
    return { low: Math.min(row.p25 * per, aboveReplacement), high: Math.max(row.p75 * per, aboveReplacement) };
  }
  return { low: aboveReplacement, high: aboveReplacement };
}

/** The filled stats a side's weights need: the weighted ones, and for hitters the parts singles and total bases are built from. */
function neededFills(side: PointsSide, weights: Readonly<Record<string, number>>): string[] {
  const want = new Set<string>();
  const weighted = (k: string) => finite(weights[k]) && weights[k] !== 0;
  for (const f of FILLED[side]) if (weighted(f)) want.add(f);
  if (side === "hitter") for (const [d, parts] of Object.entries(HIT_DERIVED)) if (weighted(d)) parts.forEach((p) => want.add(p));
  return FILLED[side].filter((f) => want.has(f));
}

/** A value line's rates per PA or inning for the filled stats it carries; null without playing time. */
function ratesOf(side: PointsSide, line: PointsValueLine): FillRates | null {
  const vol = num(line.stats[volumeKey(side)]);
  if (!(vol > 0)) return null;
  const out: FillRates = {};
  for (const f of FILLED[side]) if (has(line.stats[f])) out[f] = num(line.stats[f]) / vol;
  return out;
}

/** The average rate of each filled stat over lines that carry it: the stat's sum over their playing time. */
function averageOf(side: PointsSide, lines: readonly PointsValueLine[]): FillRates {
  const out: FillRates = {};
  for (const f of FILLED[side]) {
    let stat = 0, vol = 0;
    for (const l of lines) if (has(l.stats[f])) { stat += num(l.stats[f]); vol += num(l.stats[volumeKey(side)]); }
    if (vol > 0) out[f] = stat / vol;
  }
  return out;
}

/** Which average a season fills from: hitters', or starters' or relievers' by the season's innings. */
const averageFor = (side: PointsSide, volume: number, avg: LeaguePointsContext["averageRates"]): FillRates => (side === "hitter" ? avg.hitters : volume >= STARTER_IP ? avg.starters : avg.relievers);

/**
 * One season's scored line (step 1), or null where the row has no stored line. `own` is the player's own rates (null
 * without a usable value line); a stat they lack takes `average`. `saves`, for a pitcher, replaces the stored saves (the
 * guarded figure). `sources` collects where each filled stat came from.
 */
export function scoredLine(
  row: Pick<PointsStoredSeason, "playerType" | "stats">,
  fills: readonly string[],
  own: FillRates | null | undefined,
  average: FillRates,
  opts: { saves?: number; sources?: Set<"own" | "average">; hPlusBbFromWhip?: boolean } = {},
): Record<string, number> | null {
  if (!hasStoredLine(row)) return null;
  const s = row.stats ?? {};
  const side = row.playerType;
  const line: Record<string, number> = {};
  if (side === "hitter") {
    const pa = num(s.pa), ab = num(s.ab);
    Object.assign(line, { pa, ab, hits: num(s.avg) * ab, hr: num(s.hr), runs: num(s.runs), rbi: num(s.rbi), sb: num(s.sb) });
  } else {
    const ip = num(s.ip);
    Object.assign(line, { ip, so: num(s.so), wins: num(s.wins), saves: opts.saves ?? num(s.saves), er: (num(s.era) * ip) / 9 });
  }
  const vol = line[volumeKey(side)];
  for (const f of fills) {
    const r = own?.[f] ?? average[f];
    if (!finite(r)) continue;
    opts.sources?.add(finite(own?.[f]) ? "own" : "average");
    line[f] = r * vol;
  }
  if (side === "hitter") {
    const d = line.doubles ?? 0, t = line.triples ?? 0;
    line.singles = Math.max(0, line.hits - d - t - line.hr);
    line.tb = line.singles + 2 * d + 3 * t + 4 * line.hr;
  } else if (opts.hPlusBbFromWhip && !finite(line.h) && !finite(line.bb)) {
    // Hits and walks weighted alike with no rate for either: the stored WHIP gives their sum, split evenly (the points are the same either way).
    const sum = num(s.whip) * line.ip;
    line.h = sum / 2;
    line.bb = sum / 2;
  }
  return line;
}

/** The year-one stored saves and innings the guard holds later seasons to; null without a year-one line. */
function yearOneSaves(rows: readonly PointsStoredSeason[]): { saves: number; ip: number } | null {
  const y1 = rows.find((r) => r.yearsOut === 1);
  return y1 && y1.playerType === "pitcher" && hasStoredLine(y1) ? { saves: num(y1.stats.saves), ip: num(y1.stats.ip) } : null;
}

/** What scoring one player's seasons reads from the context, apart from replacement and the no-line rate. */
interface ScoreInputs {
  weights: SideWeights;
  ownRates: LeaguePointsContext["ownRates"];
  averageRates: LeaguePointsContext["averageRates"];
}

/** The fill set and the WHIP fallback for a side, decided once per context. */
function sidePlan(side: PointsSide, weights: SideWeights, averageRates: LeaguePointsContext["averageRates"]): { fills: string[]; whip: boolean; unscored: string[] } {
  const w = weights[sideKey(side)];
  const fills = neededFills(side, w);
  const avgs = side === "hitter" ? [averageRates.hitters] : [averageRates.starters, averageRates.relievers];
  const noRate = fills.filter((f) => avgs.every((a) => !finite(a[f])));
  let whip = false;
  let unscored = noRate;
  if (side === "pitcher" && noRate.includes("h") && noRate.includes("bb") && num(w.h) === num(w.bb)) {
    whip = true;
    unscored = noRate.filter((f) => f !== "h" && f !== "bb");
  }
  // A weighted field the rule has no way to make at all (none of carried, filled or derived).
  const known = new Set([...CARRIED[side], ...FILLED[side], ...(side === "hitter" ? Object.keys(HIT_DERIVED) : [])]);
  for (const [k, v] of Object.entries(w)) if (finite(v) && v !== 0 && !known.has(k)) unscored.push(k);
  return { fills, whip, unscored };
}

/** Each season's conditional points (null without a stored line), with the guarded saves for a pitcher. */
function conditionalSeasons(playerId: string, rows: readonly PointsStoredSeason[], inp: ScoreInputs, sources: Set<"own" | "average">) {
  const side = rows[0]?.playerType ?? "hitter";
  const plan = sidePlan(side, inp.weights, inp.averageRates);
  const own = inp.ownRates[sideKey(side)].get(playerId) ?? null;
  const y1 = side === "pitcher" ? yearOneSaves(rows) : null;
  return rows.map((row) => {
    const stored = num(row.stats?.saves);
    const later = row.yearsOut > 1;
    const saves = side === "pitcher" && hasStoredLine(row) ? (later ? guardedSaves(stored, num(row.stats.ip), y1) : stored) : undefined;
    const line = scoredLine(row, plan.fills, own, averageFor(side, num(row.stats?.[volumeKey(side)]), inp.averageRates), { saves, sources, hPlusBbFromWhip: plan.whip });
    return { row, conditional: line ? linePoints(line, inp.weights[sideKey(side)]) : null, saves: saves == null ? undefined : { stored, guarded: saves } };
  });
}

/** The last player's value in a pool of `size` from values best first; 0 when there are none. */
function lastInPool(values: number[], size: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => b - a);
  return sorted[Math.min(sorted.length, Math.max(1, size)) - 1];
}

/** A player's year one: id, expected points, conditional points, the chance he plays. */
type YearOne = [id: string, expected: number, conditional: number, chance: number];

/** Year-one expected points for every player with a year-one stored line, by side. */
function yearOneExpected(seasons: ReadonlyMap<string, readonly PointsStoredSeason[]>, inp: ScoreInputs, only?: (id: string, side: PointsSide) => boolean): { hitter: YearOne[]; pitcher: YearOne[] } {
  const out: { hitter: YearOne[]; pitcher: YearOne[] } = { hitter: [], pitcher: [] };
  for (const [id, rows] of Array.from(seasons)) {
    const y1 = rows.find((r) => r.yearsOut === 1);
    if (!y1 || !hasStoredLine(y1) || (only && !only(id, y1.playerType))) continue;
    const c = conditionalSeasons(id, [y1], inp, new Set())[0]?.conditional;
    if (c != null) out[y1.playerType].push([id, c * playingChance(y1), c, playingChance(y1)]);
  }
  return out;
}

/** A pool's year-one points above replacement added up: its top `size` by year-one expected points (step 8). */
function poolPointsAbove(list: readonly YearOne[], size: number, replacement: number): number {
  return [...list].sort((a, b) => b[1] - a[1]).slice(0, Math.max(1, size)).reduce((sum, [, , c, chance]) => sum + chance * Math.max(0, c - replacement), 0);
}

/**
 * The league's spendable auction dollars (step 8): teams x budget, less $1 for every pool spot, the valuation's own
 * convention (server/projections/engine/valuation.ts dollarize: a side's budget less its pool, a $1 floor a slot).
 */
export function leagueSpendable(teams: number, budget: number, pool: { hitters: number; pitchers: number }): number {
  return teams * budget - (pool.hitters + pool.pitchers);
}

export interface PointsContextInput {
  weights: SideWeights;
  /** Each side's pool, teams x roster depth rounded (server/projections/engine/valuation.ts poolSizes). */
  pool: { hitters: number; pitchers: number };
  /** The whole stored set, by player (every player, so replacement ranks the whole set). */
  seasons: ReadonlyMap<string, readonly PointsStoredSeason[]>;
  /** The next-season value lines (year one's season). */
  valueLines: { hitters: readonly PointsValueLine[]; pitchers: readonly PointsValueLine[] };
  /** The league's own weighted keys with no field (playerValues.unvaluedCategories). */
  unvalued?: readonly string[];
  /** The league's spendable auction dollars (leagueSpendable). Absent: no rate, and nothing converts to dollars. */
  spendable?: number;
}

/**
 * The league's context, built from the whole set in three passes:
 *  1. The average-fill pool: players with a usable value line, ranked by year-one expected points on their own rates
 *     alone; the top `pool` per side give the average rates (pitchers split at STARTER_IP on the value line's innings).
 *     A pool built this way needs no average to rank, so the averages never feed themselves.
 *  2. Replacement level (step 4): every player with a year-one line ranked by year-one expected points with the full
 *     fill; the pool's last player per side.
 *  3. The no-line rate (step 6): over every season in the set that has a stored line and stored dollars, all seven
 *     pooled, the sum of points above replacement over the sum of stored dollars (each floored at $0), per side.
 * Then the league's rate (step 8): `spendable` over the pool's year-one points above replacement, 0 where either is not
 * positive.
 */
export function pointsContext(input: PointsContextInput): LeaguePointsContext {
  const ownRates = { hitters: new Map<string, FillRates>(), pitchers: new Map<string, FillRates>() };
  const lineById = { hitters: new Map<string, PointsValueLine>(), pitchers: new Map<string, PointsValueLine>() };
  for (const side of ["hitter", "pitcher"] as const) {
    for (const l of input.valueLines[sideKey(side)]) {
      const r = ratesOf(side, l);
      if (!r) continue;
      ownRates[sideKey(side)].set(String(l.playerId), r);
      lineById[sideKey(side)].set(String(l.playerId), l);
    }
  }
  // Pass 1: rank on own rates alone (no average yet), so only players with a usable value line take part.
  const none = { hitters: {}, starters: {}, relievers: {} };
  const firstPass = yearOneExpected(input.seasons, { weights: input.weights, ownRates, averageRates: none }, (id, side) => ownRates[sideKey(side)].has(id));
  const topLines = (side: PointsSide, size: number) => firstPass[side].sort((a, b) => b[1] - a[1]).slice(0, Math.max(1, size)).map(([id]) => lineById[sideKey(side)].get(id)!);
  const hitPool = topLines("hitter", input.pool.hitters);
  const pitchPool = topLines("pitcher", input.pool.pitchers);
  const averageRates = {
    hitters: averageOf("hitter", hitPool),
    starters: averageOf("pitcher", pitchPool.filter((l) => num(l.stats.ip) >= STARTER_IP)),
    relievers: averageOf("pitcher", pitchPool.filter((l) => num(l.stats.ip) < STARTER_IP)),
  };
  const inp: ScoreInputs = { weights: input.weights, ownRates, averageRates };
  // Pass 2: replacement on the seasons' own footing.
  const second = yearOneExpected(input.seasons, inp);
  const replacement = { hitters: lastInPool(second.hitter.map(([, v]) => v), input.pool.hitters), pitchers: lastInPool(second.pitcher.map(([, v]) => v), input.pool.pitchers) };
  // Pass 3: points above replacement per stored dollar, from every season that has both.
  const sums = { hitter: { par: 0, dollars: 0 }, pitcher: { par: 0, dollars: 0 } };
  for (const [id, rows] of Array.from(input.seasons)) {
    if (!rows.length) continue;
    const side = rows[0].playerType;
    const rep = side === "hitter" ? replacement.hitters : replacement.pitchers;
    for (const c of conditionalSeasons(id, rows, inp, new Set())) {
      if (c.conditional == null || !finite(c.row.dollars)) continue;
      sums[side].par += playingChance(c.row) * Math.max(0, c.conditional - rep);
      sums[side].dollars += Math.max(0, c.row.dollars);
    }
  }
  const rate = (s: { par: number; dollars: number }) => (s.dollars > 0 ? s.par / s.dollars : 0);
  // Step 8: the league's dollars per point above replacement, from the pool replacement level is cut from.
  const poolPoints = poolPointsAbove(second.hitter, input.pool.hitters, replacement.hitters) + poolPointsAbove(second.pitcher, input.pool.pitchers, replacement.pitchers);
  const spendable = finite(input.spendable) ? input.spendable : 0;
  return {
    weights: input.weights,
    pool: { ...input.pool },
    replacement,
    ownRates,
    averageRates,
    noLineRate: { hitters: rate(sums.hitter), pitchers: rate(sums.pitcher) },
    dollarsPerPoint: spendable > 0 && poolPoints > 0 ? spendable / poolPoints : 0,
    unscored: { league: [...(input.unvalued ?? [])], hitters: sidePlan("hitter", input.weights, averageRates).unscored, pitchers: sidePlan("pitcher", input.weights, averageRates).unscored },
  };
}

/**
 * One player's stored seasons in points (steps 1 to 7), in the rows' order, to the tenth; null without rows. A season
 * with no stored line is an estimate from its stored dollars (step 6).
 */
export function playerPoints(playerId: string, rows: readonly PointsStoredSeason[], ctx: LeaguePointsContext): PlayerPoints | null {
  if (!rows.length) return null;
  const side = rows[0].playerType;
  const rep = side === "hitter" ? ctx.replacement.hitters : ctx.replacement.pitchers;
  const perDollar = side === "hitter" ? ctx.noLineRate.hitters : ctx.noLineRate.pitchers;
  const sources = new Set<"own" | "average">();
  let expected = 0, above = 0, estimated = false;
  const seasons = conditionalSeasons(playerId, rows, ctx, sources).map(({ row, conditional, saves }): PointsSeason => {
    const chance = playingChance(row);
    const est = conditional == null;
    const par = est ? perDollar * Math.max(0, finite(row.dollars) ? row.dollars : 0) : chance * Math.max(0, conditional - rep);
    const exp = est ? null : conditional * chance;
    const band = pointsBand(par, row);
    expected += exp ?? 0;
    above += par;
    estimated ||= est;
    return {
      season: row.season, pActive: finite(row.pActive) ? row.pActive : null,
      conditional: est ? null : tenths(conditional), expected: exp == null ? null : tenths(exp),
      aboveReplacement: tenths(par), low: tenths(band.low), high: tenths(band.high), estimated: est,
      ...(saves ? { saves: { stored: tenths(saves.stored), guarded: tenths(saves.guarded) } } : {}),
    };
  });
  const fill: PointsFill = sources.size === 2 ? "mixed" : sources.has("own") ? "own" : sources.has("average") ? "average" : "none";
  return { side, seasons, expected: tenths(expected), aboveReplacement: tenths(above), estimated, fill };
}

/**
 * One points season in dollars at the league's rate (steps 9 and 10), to the tenth. Above replacement: rate x points
 * above replacement, plus $1 x pActive unless the season is an estimate; the low and high the value moved by the rate
 * times the band's distance from the points, never under $0. At or under replacement: `below` (0 or less: the part under
 * replacement the edge rule shows that season), for the value and the band alike.
 */
export function pointsSeasonDollars(s: Pick<PointsSeason, "pActive" | "aboveReplacement" | "low" | "high" | "estimated">, dollarsPerPoint: number, below = 0): { dollars: number; p25: number; p75: number } {
  if (!(s.aboveReplacement > 0)) {
    const b = below ? tenths(below) : 0;
    return { dollars: b, p25: b, p75: b };
  }
  const value = dollarsPerPoint * s.aboveReplacement + (s.estimated ? 0 : playingChance(s));
  const at = (points: number) => tenths(Math.max(0, value + dollarsPerPoint * (points - s.aboveReplacement)));
  return { dollars: tenths(value), p25: at(s.low), p75: at(s.high) };
}

/**
 * A player's Frank seasons in a points league's dollars: each row whose season his points carry takes that season's
 * dollars and band (pointsSeasonDollars), the part under replacement as the edge rule adds it (`below` in
 * `pricedSeason`, Frank's stored part, storedBelow, after it, none before it); every other field is kept. A row whose
 * season his points lack, every row where he has no points, and every row where the rate is not positive keep the edge
 * rule's result (seasonsInLeague with `edge` and `below`).
 */
export function seasonsInPointsDollars<T extends FrankSeasonLike>(rows: readonly T[], points: Pick<PlayerPoints, "seasons"> | null, dollarsPerPoint: number, edge: number | null, pricedSeason: number, below = 0): T[] {
  const edged = seasonsInLeague(rows, edge, pricedSeason, below);
  if (!points || !(dollarsPerPoint > 0)) return edged;
  const bySeason = new Map(points.seasons.map((s) => [s.season, s] as const));
  return rows.map((r, i) => {
    const s = bySeason.get(r.season);
    if (!s) return edged[i];
    const under = r.season === pricedSeason ? below : r.season > pricedSeason ? storedBelow(r) : 0;
    return { ...r, ...pointsSeasonDollars(s, dollarsPerPoint, under) };
  });
}
