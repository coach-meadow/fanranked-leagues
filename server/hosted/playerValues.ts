/**
 * Player Values dollars for a hosted league (dynasty build plan 3.1): the
 * same valuation engine the site's Player Values page runs, configured
 * from the league's own scoring (categories or point weights), roster shape
 * and team count, over the season's actual stats. Every salary the app
 * shows sits beside this number so a manager sees surplus at a glance.
 * Cached ten minutes per league.
 */
import { valuate, poolSizes, DEFAULT_VALUATION_CONFIG, HITTER_CATEGORIES, PITCHER_CATEGORIES, type CategoryDef, type ValuationConfig, type StatLine, paceToFullSeason, scaleCounts, seasonShare, PACE_SHOW_IP, missedTimeFloor, replacementFilled } from "./frankPricing";
import { seasonWithValueLines, getValueLines, getRangeValueLines, givenLeagueValues, type GivenLeagueValues } from "./frankValues";
import { DEFAULT_ROTO_CATS, DEFAULT_POINTS_WEIGHTS, isPointsFormat } from "@shared/hosted/scoringFormats";
import { lineCounts, type LineRole } from "@shared/hosted/ledgerLines";
import { formulaRecipe } from "@shared/hosted/statRecipe";
import { resolveAuctionBudget } from "@shared/hosted/tradeHistoryPricing";
import { createBoundedCache } from "../cache";
import type { SeasonValueReads } from "@shared/baseball/seasonValueRead";
import { leagueEdge, belowReplacement } from "@shared/hosted/leagueFrank";
import type { LeaguePointsRead } from "./leaguePoints";

/**
 * A league's category key to the valuation engine's category (server/projections/engine/valuation.ts). A category
 * missing here prices at nothing, so configFor reports it (unvaluedCategories). Dec 9 2026: a Fantrax keeper league
 * scoring NSVH, BB/9 and BAA priced its pitchers on IP, K, ERA and WHIP alone, and only four relievers rose above the
 * minimum salary; those three and the other derived pitching keys the hosted scoring has (NSV, NW, W+QS, K-BB, H/9,
 * HR/9, K/BB), XBH and K% now price. Dec 29 2026: so does every other stat a line carries. A league's own sum category (R + RBI) prices through leagueSumCategories.
 */
const VAL_KEY: Record<string, string> = {
  "1B": "singles", R: "runs", H: "hits", BB: "bb", HR: "hr", RBI: "rbi", SB: "sb", AVG: "avg", OBP: "obp", SLG: "slg", OPS: "ops", "2B": "doubles", "3B": "triples", HBP: "hbp", TB: "tb", K_B: "so",
  W: "wins", K_P: "so", K: "so", ERA: "era", WHIP: "whip", K9: "k9", HLD: "holds", SV: "saves", SVHD: "svhld", QS: "qs", IP: "ip", L: "losses", ER: "er",
  NSB: "nsb", CS_B: "cs", XBH: "xbh", KPCT: "kpct", WOBA: "woba",
  NSV: "nsv", NSVH: "nsvh", NW: "nw", WQS: "wqs", K_MINUS_BB: "kmbb", BB9: "bb9", H9: "h9", HR9: "hr9", KBB: "kbb", OAVG: "oavg",
};
/** The other stats the lines carry (shared/baseball/scoredStats.ts), by the hosted key each category names. */
for (const d of [...HITTER_CATEGORIES, ...PITCHER_CATEGORIES]) if (d.scoring) VAL_KEY[d.scoring] = d.key;
const HIT_ONLY = new Set(["1B", "R", "H", "BB", "HR", "RBI", "SB", "NSB", "CS_B", "AVG", "OBP", "SLG", "OPS", "2B", "3B", "HBP", "TB", "K_B", "XBH", "KPCT", "WOBA", ...HITTER_CATEGORIES.flatMap((d) => (d.scoring ? [d.scoring] : []))]);

/** Every plain count a side's value line carries: the ledger key and its one field (shared/hosted/ledgerLines.ts). */
function countFields(role: LineRole): Record<string, [string, number][]> {
  return Object.fromEntries(Object.entries(lineCounts(role)).map(([key, field]) => [key, [[field, 1]]]));
}

/**
 * A league's points weights as the valuation engine's per-side weights on
 * value-line fields. The ledger splits hitter and pitcher stats (K_B / K_P,
 * BB / BB_P, H / H_P) where a value line reuses one field name (so, bb) on
 * both sides, so each ledger key maps to the fields of its own side only.
 * Derived keys spread over their parts (XBH = 2B + 3B + HR, NW = W - L), so
 * the price follows the same points the season engine and the card score. BB_P, H_P and XBH used to add nothing here.
 */
const PTS_HIT: Record<string, [string, number][]> = {
  ...countFields("H"),
  "1B": [["singles", 1]], NSB: [["sb", 1], ["cs", -1]], TB: [["tb", 1]], XBH: [["doubles", 1], ["triples", 1], ["hr", 1]],
  RPROD: [["runs", 1], ["rbi", 1], ["hr", -1]], TOB: [["hits", 1], ["bb", 1], ["hbp", 1]],
};
const PTS_PITCH: Record<string, [string, number][]> = {
  ...countFields("P"),
  IP: [["ip", 1]], SVHD: [["saves", 1], ["holds", 1]], NW: [["wins", 1], ["losses", -1]], WQS: [["wins", 1], ["qs", 1]], NSV: [["saves", 1], ["bs", -1]],
  NSVH: [["saves", 1], ["holds", 1], ["bs", -1]], K_MINUS_BB: [["so", 1], ["bb", -1]], TB_P: [["h", 1], ["d2a", 1], ["d3a", 2], ["hra", 3]],
};
export function valuationPointsWeights(weights: Record<string, number>): { hitters: Record<string, number>; pitchers: Record<string, number> } {
  const side = (map: Record<string, [string, number][]>) => {
    const out: Record<string, number> = {};
    for (const [k, w] of Object.entries(weights ?? {})) {
      const parts = map[k];
      if (!parts || !Number.isFinite(Number(w))) continue;
      for (const [field, m] of parts) out[field] = (out[field] ?? 0) + Number(w) * m;
    }
    return out;
  };
  return { hitters: side(PTS_HIT), pitchers: side(PTS_PITCH) };
}

/**
 * Two dollar views per player:
 *  - `rank` and `dollars` come from ONE valuation of his ACCUMULATED line under
 *    the league's scoring: what he has actually put up, no fill for the games
 *    he missed, so a 100-AB hot streak ranks where 100 AB belong. Rate
 *    categories (AVG, OBP, ERA...) count at FULL weight. The engine
 *    already weights each rate edge by playing time ((rate - pool rate) x AB or
 *    IP), which is what keeps a thin line with pretty rates from outranking a
 *    regular's totals. The old 0.4 / 0.5 discounts were for projecting noisy
 *    head-to-head weeks, not for a season already played.
 *  - `dollars` = $ EARNED is that value in auction dollars. It goes below zero
 *    only for bad play, never for missed time. The floor is his
 *    $/162 price when that is negative, times the share of the season he
 *    played; a player who was worth something per game floors at $0. So a
 *    66-game Aaron Judge is $0, not -$3.70 for the games he missed, while a
 *    full season of bad ratios (Shane Baz) stays negative. Nobody goes below
 *    one roster slot's share of the budget. Rank ignores the floor.
 *  - `rate` = $/162: his line paced to a full season (650 PA, 180 IP for a
 *    starter, 65 IP for a reliever) and priced like a full-time player, same
 *    rate-category weight, same floor. Only regulars (300 PA or 40 IP) form
 *    that pricing pool, so paced platoon bats cannot crowd them out; the rest
 *    are priced against it. Shown with a real sample behind it, 200 PA or
 *    40 IP. Quality independent of volume.
 *
 * The engine's candidate pool stays the engine's (top 1.25x roster); players
 * outside it are priced on the pool's scale (priceOutsiders). Tried and
 * rejected: widening the pool itself (priced a replacement line at -$15),
 * pacing every line to 650 PA (platoon bats crowded regulars below
 * replacement), and replacement backfill of missed time (ranked a 100-AB
 * .320 line 87th among hitters; rank must follow accumulation).
 */
/**
 * The three reads of a season: `dollars` is Gross, `rate` is Rate and
 * `net` is Net, his own line plus replacement production for the playing time he missed (hitters by plate
 * appearances), priced by the same pass as `dollars`. Net is a third read beside the others: rank still follows
 * accumulation. `floored`: the playing-time floor lifted his dollars (the raw value was below it).
 */
export interface PlayerValue { dollars: number; rate: number | null; net: number | null; rank: number; rateRank: number | null; netRank?: number | null; overallRank?: number | null; overallRateRank?: number | null; overallNetRank?: number | null; kind: "H" | "P"; floored?: boolean }

/** $/162 shows from here: a paced line needs a real sample or it reads as a star. Pitchers: PACE_SHOW_IP, shared with the public page. */
const RATE_SHOW_PA = 200;
/** Only regulars form the $/162 pricing pool (its mean, spread and replacement cut): 300 PA or 40 IP, scaled down early in the season. */
const POOL_PA = 300, POOL_IP = 40;
/** Weight on rate-category z-scores next to counting categories: full, in every format (see the note above). */
const RATE_WEIGHT_EARNED = 1;
/** The one pass over accumulated totals: rank, dollars and the Team page's z-scores (categoryZ) all come from it. */
const EARNED_OPTS = { priceOutsiders: true, allowNegative: true, dollarTenths: true, rateWeight: RATE_WEIGHT_EARNED };

const TTL = 10 * 60 * 1000;
const cache = createBoundedCache<{ at: number; map: Map<string, PlayerValue> }>({ name: "hosted-player-values", maxEntries: 500 });

/**
 * Pricing depth.
 * Every league prices 23 players a team, the roster the $260 auction was built
 * on (14 hitters and 9 pitchers), split between hitters and pitchers by the
 * league's own starting lineup. SCV's 12 hitters and 9 pitchers price 13.1 and
 * 9.9 a team: replacement is about the 131st hitter and the 99th pitcher in a
 * 10-team league. The best 2026 season (Pete Crow-Armstrong) then prices at
 * $41 to $55 across every real league shape, against $28 to $36 before.
 *
 * History: Sep 18 2026 ("how are people at 121 worth 0 when there is 10x30
 * players on an active roster") the pool counted the whole bench, 30 a team in
 * SCV. That spread $2,600 over 300 players, so a $50 season read $34. Players
 * past the pool still price on the same line (a dollar at the cut, sliding
 * gently below it), so the 121st to 200th hitters sit near $1 to -$1, not $0.
 * Pricing the starting lineup alone was tried: SCV $48, but a 16-starter
 * 12-team league priced the top at $83. IL and minors slots never count.
 */
export const PRICING_DEPTH = 23;

const START_H = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "UTIL", "DH"];
const START_P = ["SP", "RP", "P"];
function slotsOf(league: any): Record<string, number> {
  const s = league.settings ?? {};
  return s.roster?.slots ?? s.game?.rosterSlots ?? {};
}

/** A team's real roster depth (starters plus the bench, apportioned by the starting split): where the bench tier ends. */
export function rosterDepth(league: any): { hitters: number; pitchers: number } {
  const slots = slotsOf(league);
  const count = (keys: string[]) => keys.reduce((n, k) => n + Number(slots[k] ?? 0), 0);
  const startH = count(START_H), startP = count(START_P), bench = count(["BN", "BENCH"]);
  const starters = startH + startP;
  const benchH = starters > 0 ? Math.round((bench * startH) / starters) : 0;
  return { hitters: Math.max(3, startH + benchH || 9), pitchers: Math.max(3, startP + (bench - benchH) || 6) };
}

/** The engine's config plus `rosterSlots`: a team's real roster (starters and bench), which sets the most a bad season can cost. */
export type HostedValuationConfig = ValuationConfig & { rosterSlots?: number };

/** The scoring configFor reads off a league: its format, its categories (upper case), its point weights and its own formula categories. */
function leagueScoring(league: any): { points: boolean; cats: string[]; weights: Record<string, number>; custom: any[] } {
  const s = league.settings ?? {};
  const scoring = s.scoring ?? {};
  const game = s.game ?? {};
  const format: string = scoring.format ?? game.format ?? "roto_5x5";
  const custom = scoring.customCats ?? game.customCats;
  return {
    points: isPointsFormat(format),
    cats: (scoring.categories ?? game.categories ?? DEFAULT_ROTO_CATS).map((c: string) => String(c).toUpperCase()),
    weights: scoring.weights ?? game.weights ?? DEFAULT_POINTS_WEIGHTS,
    custom: Array.isArray(custom) ? custom : [],
  };
}

/** The scoring keys a league's own sum category may add up, as value-line fields: the points maps. */
const SUM_HIT = PTS_HIT;
const SUM_PITCH = PTS_PITCH;
/** The engine key of a league's own category, apart from every built-in one. */
const customKey = (cat: string) => `custom:${cat}`;

/**
 * A category league's own formula categories that are a plain sum of counting stats (R_RBI = R + RBI from a Fantrax
 * import, Net Saves 2 = SV - BS + 0.5 x HLD), as engine categories: the weighted sum of the value-line fields each
 * stat reads (SUM_HIT / SUM_PITCH), ranked as the league ranks it (lowerIsBetter). A formula that divides, or adds a
 * stat with no field (a rate, a stat the lines do not carry), is left out and reported (unvaluedCategories).
 */
export function leagueSumCategories(league: any): { hitters: CategoryDef[]; pitchers: CategoryDef[] } {
  const { cats, custom } = leagueScoring(league);
  const out = { hitters: [] as CategoryDef[], pitchers: [] as CategoryDef[] };
  for (const cat of Array.from(new Set(cats))) {
    if (VAL_KEY[cat]) continue;
    const def = custom.find((c: any) => String(c?.key ?? "").toUpperCase() === cat);
    if (!def || typeof def.formula !== "string") continue;
    const pitcher = def.pitcher === true;
    const recipe = formulaRecipe(def.formula, pitcher);
    if (recipe.shape !== "sum" || !recipe.top.length) continue;
    const map = pitcher ? SUM_PITCH : SUM_HIT;
    const weights: Record<string, number> = {};
    if (!recipe.top.every((term) => map[term.key])) continue;
    for (const term of recipe.top) for (const [field, m] of map[term.key]) weights[field] = (weights[field] ?? 0) + term.sign * term.coef * m;
    (pitcher ? out.pitchers : out.hitters).push({ key: customKey(cat), label: String(def.label ?? cat), kind: "counting", weights, ...(def.lowerIsBetter === true ? { negative: true } : {}) });
  }
  return out;
}

/**
 * The league's scoring the valuation cannot price, so its dollars leave them out: a category league's categories with
 * no engine category (VAL_KEY; a stat the value lines do not carry such as a no-hitter; a league's own formula category that is
 * not a plain sum of counting stats, leagueSumCategories), or a
 * points league's weighted stats with no value-line field (PTS_HIT / PTS_PITCH). Empty when every one prices. Each is
 * the league's own key, in its own order.
 */
export function unvaluedCategories(league: any): string[] {
  const { points, cats, weights } = leagueScoring(league);
  if (points) return Object.entries(weights ?? {}).filter(([k, w]) => Number(w) !== 0 && Number.isFinite(Number(w)) && !PTS_HIT[k] && !PTS_PITCH[k]).map(([k]) => k);
  const sums = leagueSumCategories(league);
  const priced = new Set([...sums.hitters, ...sums.pitchers].map((d) => d.key));
  return Array.from(new Set(cats.filter((c) => !VAL_KEY[c] && !priced.has(customKey(c)))));
}

/** Leagues already warned about, by id and the keys, so a league priced every few minutes logs once per process. */
const warnedUnvalued = new Set<string>();
function warnUnvalued(league: any): void {
  const missing = unvaluedCategories(league);
  if (!missing.length) return;
  const key = `${league?.id ?? "?"}|${missing.join(",")}`;
  if (warnedUnvalued.has(key)) return;
  if (warnedUnvalued.size >= 5000) warnedUnvalued.clear();
  warnedUnvalued.add(key);
  console.warn(`[playerValues] league ${league?.id ?? "?"}: no valuation for ${missing.join(", ")}; its dollars leave ${missing.length === 1 ? "it" : "them"} out`);
}

export function configFor(league: any): HostedValuationConfig {
  const s = league.settings ?? {};
  const { points, cats, weights } = leagueScoring(league);
  warnUnvalued(league);
  const slots = slotsOf(league);
  const count = (keys: string[]) => keys.reduce((n, k) => n + Number(slots[k] ?? 0), 0);
  const startH = count(START_H), startP = count(START_P);
  // No lineup on file: the standard 14 and 9.
  const hShare = startH + startP > 0 ? startH / (startH + startP) : 14 / 23;
  const hitterCats = cats.filter((c) => HIT_ONLY.has(c) && VAL_KEY[c]).map((c) => VAL_KEY[c]);
  const pitcherCats = cats.filter((c) => !HIT_ONLY.has(c) && VAL_KEY[c]).map((c) => VAL_KEY[c]);
  // A league's own sum categories (R + RBI) price beside the built-in ones; the key is absent without any, so every
  // other league's config (and the pricing hash built on it) is unchanged.
  const sums = points ? { hitters: [], pitchers: [] } : leagueSumCategories(league);
  return {
    ...DEFAULT_VALUATION_CONFIG,
    teams: Math.max(4, Number(league.teamCount) || 12),
    budget: resolveAuctionBudget(s).budget,
    rosterHitters: PRICING_DEPTH * hShare, rosterPitchers: PRICING_DEPTH * (1 - hShare),
    rosterSlots: (({ hitters, pitchers }) => hitters + pitchers)(rosterDepth(league)),
    mode: points ? "points" : "categories",
    hitterCats: hitterCats.length || sums.hitters.length ? Array.from(new Set(hitterCats)) : DEFAULT_VALUATION_CONFIG.hitterCats,
    pitcherCats: pitcherCats.length || sums.pitchers.length ? Array.from(new Set(pitcherCats)) : DEFAULT_VALUATION_CONFIG.pitcherCats,
    pointsWeights: valuationPointsWeights(weights),
    ...(sums.hitters.length || sums.pitchers.length ? { customCats: sums } : {}),
  };
}

/**
 * Who may form the $/162 pricing pool: the regulars (POOL_PA / POOL_IP), the bar scaled with the longest line early in
 * the season so April still fills a pool. Pacing rewrites pa and ip, so the test reads the ORIGINAL playing time.
 */
function pacePoolEligible(lines: { hitters: StatLine[]; pitchers: StatLine[] }): (l: StatLine) => boolean {
  const maxPa = Math.max(0, ...lines.hitters.map((l) => Number(l.stats.pa || 0)));
  const maxIp = Math.max(0, ...lines.pitchers.map((l) => Number(l.stats.ip || 0)));
  const paMin = Math.min(POOL_PA, 0.45 * maxPa), ipMin = Math.min(POOL_IP, 0.25 * maxIp);
  const played = new Map<string, number>();
  for (const l of lines.hitters) played.set(`H:${l.playerId}`, Number(l.stats.pa || 0));
  for (const l of lines.pitchers) played.set(`P:${l.playerId}`, Number(l.stats.ip || 0));
  return (l: StatLine) => l.stats.ip != null ? (played.get(`P:${l.playerId}`) ?? 0) >= ipMin : (played.get(`H:${l.playerId}`) ?? 0) >= paMin;
}

/** Pure core: earned and per-season value per player from the season lines under a config. */
export function priceLines(lines: { hitters: StatLine[]; pitchers: StatLine[] }, cfg: HostedValuationConfig, opts: { h2h?: boolean } = {}): Map<string, PlayerValue> {
  const out = new Map<string, PlayerValue>();
  // One pass over accumulated totals: rank and dollars both come from here.
  const priceOpts = EARNED_OPTS;
  const earned = valuate(lines.hitters, lines.pitchers, cfg, priceOpts);
  const pace = valuate(paceToFullSeason(lines.hitters, "hitter"), paceToFullSeason(lines.pitchers, "pitcher"), cfg, { ...priceOpts, poolEligible: pacePoolEligible(lines) });
  const paceDollars = new Map<string, number>();
  for (const p of [...pace.hitters, ...pace.pitchers]) paceDollars.set(p.playerId, p.dollars);
  // Net: the same pricing over every line with its missed playing time filled at replacement rates.
  const filled = replacementFilled(lines, earned, cfg, "pa");
  const netPass = valuate(filled.hitters, filled.pitchers, cfg, priceOpts);
  const netDollars = { H: new Map(netPass.hitters.map((p) => [p.playerId, p.dollars])), P: new Map(netPass.pitchers.map((p) => [p.playerId, p.dollars])) };
  // The floor: below zero only for bad play. His $/162 price when negative (never past one roster
  // slot's share of the budget), scaled by the share of the season he played; $0 when he was worth something per game.
  // The slot is a team's budget over its REAL roster, bench included (SCV: $260 / 30 = $8.67), not the pricing depth.
  const slotValue = cfg.budget / Math.max(1, cfg.rosterSlots ?? cfg.rosterHitters + cfg.rosterPitchers);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const side = (type: "hitter" | "pitcher", src: StatLine[], priced: { playerId: string; value: number; dollars: number }[], kind: "H" | "P") => {
    const stats = new Map(src.map((l) => [l.playerId, l.stats as Record<string, any>]));
    const rows = priced.map((p) => {
      const st = stats.get(p.playerId) ?? {};
      const { share, played } = seasonShare(type, st);
      const paced = paceDollars.get(p.playerId);
      const floor = missedTimeFloor(paced, slotValue, share);
      const dollars = r1(Math.max(p.dollars, floor));
      const showRate = type === "hitter" ? played >= RATE_SHOW_PA : played >= PACE_SHOW_IP;
      return { id: p.playerId, value: p.value, earned: dollars, net: netDollars[kind].get(p.playerId) ?? null, floored: p.dollars < floor, rate: showRate && paced != null ? r1(Math.max(paced, -slotValue)) : null };
    });
    const rateRank = new Map<string, number>();
    rows.filter((r) => r.rate != null).sort((a, b) => b.rate! - a.rate!).forEach((r, i) => rateRank.set(r.id, i + 1));
    // Net ranks by its own dollars among his side, as Rate does (the Team and Players tabs' Gross, Rate or Net picker).
    const netRank = new Map<string, number>();
    rows.filter((r) => r.net != null).sort((a, b) => b.net! - a.net!).forEach((r, i) => netRank.set(r.id, i + 1));
    // Rank on the accumulated value itself, so players tied at the dollar floor still order by what they put up.
    rows.sort((a, b) => b.value - a.value || b.earned - a.earned).forEach((r, i) => out.set(r.id, { dollars: r.earned, rate: r.rate, net: r.net, rank: i + 1, rateRank: rateRank.get(r.id) ?? null, netRank: netRank.get(r.id) ?? null, kind, ...(r.floored ? { floored: true } : {}) }));
  };
  side("hitter", lines.hitters, earned.hitters, "H");
  side("pitcher", lines.pitchers, earned.pitchers, "P");
  rankOverall(out);
  return out;
}

/** Values that came already priced (givenLeagueValues), ranked as priceLines ranks its own: within a side, then overall. */
function rankGiven(players: GivenLeagueValues["players"]): Map<string, PlayerValue> {
  const out = new Map<string, PlayerValue>();
  const ranked = { H: 0, P: 0 };
  for (const p of [...players].sort((a, b) => b.dollars - a.dollars)) out.set(p.playerId, { dollars: p.dollars, rate: null, net: null, rank: ++ranked[p.kind], rateRank: null, kind: p.kind });
  rankOverall(out);
  return out;
}

/**
 * The Team page's Z-Scores (Team Page Views, Oct 29 2026): each player's z-score in each of the league's categories
 * against the average rostered player and their total, from the same valuation pass that ranks and prices him
 * (priceLines' earned pass: the league's pool of `teams x roster depth` per side, rate categories weighted by at-bats,
 * plate appearances or innings). Keyed by the league's own category keys; a category the engine does not value (a
 * league's own formula) has none. A points league has no categories to split: `total` is his points above the
 * average rostered player (the mean of the side's top `teams x roster depth`) and `cats` is empty.
 */
export interface CategoryZ { total: number; cats: Record<string, number> }
export interface CategoryZSides { hitters: Map<string, CategoryZ>; pitchers: Map<string, CategoryZ>; pool: { hitters: number; pitchers: number } }

export function categoryZ(lines: { hitters: StatLine[]; pitchers: StatLine[] }, cfg: HostedValuationConfig, categories: readonly string[]): CategoryZSides {
  const earned = valuate(lines.hitters, lines.pitchers, cfg, EARNED_OPTS);
  const pool = poolSizes(cfg);
  const cats = categories.map((c) => String(c).toUpperCase());
  const side = (priced: { playerId: string; value: number; catValues: Record<string, number> }[], hitting: boolean, poolSize: number) => {
    const out = new Map<string, CategoryZ>();
    if (cfg.mode === "points") {
      // valuate returns each side best first: the rostered player is the top `poolSize`.
      const top = priced.slice(0, Math.max(1, poolSize));
      const avg = top.reduce((a, p) => a + p.value, 0) / top.length;
      for (const p of priced) out.set(p.playerId, { total: p.value - avg, cats: {} });
      return out;
    }
    // A league's own sum category reads under its engine key (customKey), on the side it was priced on.
    const own = new Set(((hitting ? cfg.customCats?.hitters : cfg.customCats?.pitchers) ?? []).map((d) => d.key));
    const engineKey = (c: string) => VAL_KEY[c] && HIT_ONLY.has(c) === hitting ? VAL_KEY[c] : own.has(customKey(c)) ? customKey(c) : null;
    const mine = cats.filter((c) => engineKey(c) != null);
    for (const p of priced) {
      const z: Record<string, number> = {};
      for (const c of mine) { const v = p.catValues[engineKey(c)!]; if (v != null && Number.isFinite(v)) z[c] = v; }
      out.set(p.playerId, { total: p.value, cats: z });
    }
    return out;
  };
  return { hitters: side(earned.hitters, true, pool.hitters), pitchers: side(earned.pitchers, false, pool.pitchers), pool };
}

/** How the engine weights a league's rate categories: the playing time each is weighted by (Z-Scores' note). */
export function rateCategoryWeights(categories: readonly string[]): { cat: string; by: "ab" | "pa" | "ip" }[] {
  const defs = new Map([...HITTER_CATEGORIES.map((d) => [`H:${d.key}`, d] as const), ...PITCHER_CATEGORIES.map((d) => [`P:${d.key}`, d] as const)]);
  const out: { cat: string; by: "ab" | "pa" | "ip" }[] = [];
  for (const raw of categories) {
    const c = String(raw).toUpperCase();
    const key = VAL_KEY[c];
    const def = key ? defs.get(`${HIT_ONLY.has(c) ? "H" : "P"}:${key}`) : undefined;
    const by = def?.ptKey;
    if (def?.kind === "rate" && (by === "ab" || by === "pa" || by === "ip")) out.push({ cat: c, by });
  }
  return out;
}

/** A league's lines priced on its own config, head-to-head where its format is (every pool Player Values keeps). */
function priceLeagueLines(lines: { hitters: StatLine[]; pitchers: StatLine[] }, league: any): Map<string, PlayerValue> {
  const fmt = String(league.settings?.scoring?.format ?? league.settings?.game?.format ?? "");
  return priceLines(lines, configFor(league), { h2h: fmt.startsWith("h2h") });
}

/**
 * What a priced pool depends on, as its cache key: the league, everything priceLines reads from it (configFor: scoring,
 * team count, budget, roster) and its format. Two league shapes with one id (a synced league's syncBoardLeague, which
 * the Players board and the player card price on, and the Team tab's syncValueLeague, with the league's cap as the
 * budget and no rosters read; Nov 24 2026) once shared a key on the scoring and team count alone, so a season priced for
 * one was served to the other.
 */
function pricingKey(league: any): string {
  return `${league.id}|${JSON.stringify(configFor(league))}|${String(league.settings?.scoring?.format ?? league.settings?.game?.format ?? "")}`;
}

/**
 * playerId -> value dollars and rank within hitters or pitchers, league-wide.
 * `exactSeason` (the keeper escalator, Oct 6 2026) prices that one finished
 * season and returns an empty map when it has no stats, instead of falling
 * back to an earlier year the way the live board does.
 */
export async function leaguePlayerValues(league: any, exactSeason?: number): Promise<Map<string, PlayerValue>> {
  try {
    return await readPlayerValues(league, exactSeason);
  } catch (err) {
    console.error("[playerValues] valuation failed:", err);
    return new Map();
  }
}

/** leaguePlayerValues, throwing when the lines cannot be read: a failed read is never cached or taken for a season with no stats. */
async function readPlayerValues(league: any, exactSeason?: number): Promise<Map<string, PlayerValue>> {
  const key = `${pricingKey(league)}${exactSeason != null ? `|${exactSeason}` : ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.map;
  const { season, lines } = await seasonWithValueLines(exactSeason ?? league.seasonYear);
  let out = new Map<string, PlayerValue>();
  // seasonWithValueLines also answers with an older year when this one's read failed, so ask for this one: it throws then.
  if (exactSeason != null && season !== exactSeason) await getValueLines(exactSeason, "actuals");
  else out = priceLeagueLines(lines, league);
  cache.set(key, { at: Date.now(), map: out }, TTL);
  return out;
}

/**
 * A run of days priced on a season's dollar scale (pure): each line's counts multiplied by `factor` (the season's days
 * over the run's, scaleCounts), then priced against the season's own pool, the earned pass priceLines prices the
 * season on (every category's mean, spread and rate baseline, the replacement cut and the $/z line, valuate's
 * scaleOnly), so the run never forms a pool of its own. A run played at a player's season pace reads his season's
 * dollars; a hot week reads bigger than the week would on its own scale, where every line is a week's.
 *
 * Floored as the season is:
 * his per-game price (the scaled run paced to a full season, priced on the season's $/162 pool) times the share of the
 * run's playing time he played, so a regular who sat five days of a week is not charged for them, while a full week of
 * bad play stays negative. Ranked within hitters and within pitchers by the value before the floor.
 */
export function priceRunOnSeason(season: { hitters: StatLine[]; pitchers: StatLine[] }, run: { hitters: StatLine[]; pitchers: StatLine[] }, cfg: HostedValuationConfig, factor: number): Map<string, PlayerValue> {
  const scaleOnly = { hitters: run.hitters.map((l) => scaleCounts(l, "hitter", factor)), pitchers: run.pitchers.map((l) => scaleCounts(l, "pitcher", factor)) };
  const priced = valuate(season.hitters, season.pitchers, cfg, { ...EARNED_OPTS, scaleOnly }).scaled ?? { hitters: [], pitchers: [] };
  // The per-game price: the scaled run paced to a full season, on the season's $/162 pool (priceLines' pace pass).
  const paced = valuate(paceToFullSeason(season.hitters, "hitter"), paceToFullSeason(season.pitchers, "pitcher"), cfg, {
    ...EARNED_OPTS, poolEligible: pacePoolEligible(season),
    scaleOnly: { hitters: paceToFullSeason(scaleOnly.hitters, "hitter"), pitchers: paceToFullSeason(scaleOnly.pitchers, "pitcher") },
  }).scaled ?? { hitters: [], pitchers: [] };
  const slotValue = cfg.budget / Math.max(1, cfg.rosterSlots ?? cfg.rosterHitters + cfg.rosterPitchers);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const out = new Map<string, PlayerValue>();
  const side = (rows: { playerId: string; value: number; dollars: number }[], pace: { dollars: number }[], lines: StatLine[], type: "hitter" | "pitcher", kind: "H" | "P") => {
    rows.map((p, i) => {
      const floor = missedTimeFloor(pace[i]?.dollars, slotValue, seasonShare(type, lines[i].stats).share);
      return { p, dollars: r1(Math.max(p.dollars, floor)), floored: p.dollars < floor };
    })
      .sort((a, b) => b.p.value - a.p.value)
      .forEach((x, i) => out.set(x.p.playerId, { dollars: x.dollars, rate: null, net: null, rank: i + 1, rateRank: null, kind, ...(x.floored ? { floored: true } : {}) }));
  };
  side(priced.hitters, paced.hitters, scaleOnly.hitters, "hitter", "H");
  side(priced.pitchers, paced.pitchers, scaleOnly.pitchers, "pitcher", "P");
  rankOverall(out);
  return out;
}

/** The calendar days a run covers (YYYY-MM-DD), its first and last included; at least one. The season's days for a Last
 *  N span (`syncSpanDates("season", ...)`) and the run's own come from here, so the scale factor has one day count. */
export function runDayCount(r: { from: string; to: string }): number {
  const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
  return Math.max(1, day(r.to) - day(r.from) + 1);
}
/**
 * What each player earned over a run of days (`from` to `to`, YYYY-MM-DD, inside `season`) in the league's own scoring,
 * on the season's dollar scale (priceRunOnSeason): every MLB player's line for those days, ungated, multiplied by the
 * days the season's lines cover (`seasonDays`, its first day through today or its last) over the run's, priced against
 * the season pool Player Values prices the season on. Cached ten minutes per league and range; an
 * empty map when the days have no lines.
 */
export async function rangePlayerValues(league: any, season: number, from: string, to: string, seasonDays: number): Promise<Map<string, PlayerValue>> {
  const key = `${pricingKey(league)}|range|${season}|${from}|${to}|${seasonDays}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.map;
  let out = new Map<string, PlayerValue>();
  try {
    const [lines, pool] = await Promise.all([getRangeValueLines(season, from, to, { gate: { pa: 0, ip: 0 } }), seasonWithValueLines(season)]);
    if (lines.hitters.length + lines.pitchers.length > 0) out = priceRunOnSeason(pool.lines, lines, configFor(league), Math.max(1, seasonDays / runDayCount({ from, to })));
  } catch (err) {
    console.error("[playerValues] range valuation failed:", err);
  }
  cache.set(key, { at: Date.now(), map: out }, TTL);
  return out;
}

/**
 * Each player's dollars earned in exactly `season`, in the league's own scoring (Player Values, never a projection); an
 * empty map when that season has no stats. Throws when they cannot be read, so a rollover stops instead of raising nothing. The Front Office's Earned column and the contract rollover's escalator read it.
 */
export async function earnedDollarsFor(league: any, season: number): Promise<Map<string, number>> {
  return new Map(Array.from(await readPlayerValues(league, season), ([id, v]) => [id, Number(v.dollars)] as [string, number]));
}

/**
 * Frank's projection for the season after the one Player Values describe, priced in this league's dollars
 *. The lines are Frank's provisional
 * full-season set for that season (generateV3's `<season>-pre-v1`, the same lines the synced-league pages read
 * once a season ends; valueLines "preseason" basis), priced by priceLines with this league's config, so a
 * projected dollar sits on the same scale as an earned one. Never external projections. An empty map and a null
 * season until Frank has written that season; `seasons` names the earned season and the projected one either way.
 * Cached ten minutes per league.
 */
export async function leagueProjectedValues(league: any): Promise<{ season: number | null; seasons: { earned: number; projected: number }; map: Map<string, PlayerValue> }> {
  const given = await givenLeagueValues(league);
  if (given) return { season: given.season, seasons: { earned: given.season - 1, projected: given.season }, map: rankGiven(given.players) };
  const earnedSeason = await seasonWithValueLines(Number(league.seasonYear)).then((r) => r.season).catch(() => Number(league.seasonYear));
  const season = earnedSeason + 1;
  const key = `proj|${pricingKey(league)}|${season}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return { season: hit.map.size ? season : null, seasons: { earned: earnedSeason, projected: season }, map: hit.map };
  let out = new Map<string, PlayerValue>();
  try {
    const lines = await getValueLines(season, "preseason");
    if (lines.hitters.length + lines.pitchers.length > 0) {
      out = priceLeagueLines(lines, league);
    }
  } catch (err) {
    console.warn("[playerValues] projected valuation unavailable:", (err as Error)?.message ?? err);
  }
  cache.set(key, { at: Date.now(), map: out }, TTL);
  return { season: out.size ? season : null, seasons: { earned: earnedSeason, projected: season }, map: out };
}

/**
 * The league Frank's seven-year dollars are priced in (server/projections/engine/sevenYear.ts: 12 teams, $260, 14
 * hitters and 9 pitchers, 5x5 roto), as a hosted league configFor reads. Two catchers make the 14 hitters.
 */
const STANDARD_VALUE_SETTINGS = {
  scoring: { format: "roto_5x5", categories: [...DEFAULT_ROTO_CATS] },
  roster: { slots: { C: 2, "1B": 1, "2B": 1, "3B": 1, SS: 1, CI: 1, MI: 1, OF: 5, UTIL: 1, P: 9 } },
};
export function standardValueLeague(seasonYear: number | string): any {
  return { id: "standard-12-team", teamCount: 12, seasonYear, settings: STANDARD_VALUE_SETTINGS };
}

/**
 * Whether two configs price every line alike: teams, budget, roster depth and the scoring itself (the categories, or the
 * point weights). The bench (`rosterSlots`) only sets how far below $0 a bad line can go, which Frank's floored dollars
 * never read.
 */
export function sameEconomy(a: HostedValuationConfig, b: HostedValuationConfig): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 1e-6;
  const sameSet = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((c) => y.includes(c));
  const sameWeights = (x: Record<string, number> = {}, y: Record<string, number> = {}) => {
    const keys = Array.from(new Set([...Object.keys(x), ...Object.keys(y)]));
    return keys.every((k) => near(Number(x[k] ?? 0), Number(y[k] ?? 0)));
  };
  if (a.teams !== b.teams || !near(a.budget, b.budget) || !near(a.rosterHitters, b.rosterHitters) || !near(a.rosterPitchers, b.rosterPitchers) || a.mode !== b.mode) return false;
  if (a.mode === "points") return sameWeights(a.pointsWeights?.hitters, b.pointsWeights?.hitters) && sameWeights(a.pointsWeights?.pitchers, b.pointsWeights?.pitchers);
  const sums = (c: HostedValuationConfig) => JSON.stringify([...(c.customCats?.hitters ?? []), ...(c.customCats?.pitchers ?? [])].map((d) => [d.key, d.weights, !!d.negative]).sort());
  return sameSet(a.hitterCats, b.hitterCats) && sameSet(a.pitcherCats, b.pitcherCats) && sums(a) === sums(b);
}

/**
 * How a league's keeper screens price Frank's seasons:
 *  - `standard`: the league prices every line as the standard league does, so Frank's dollars already are its own.
 *  - `league`: each player's edge, his next-season line priced in this league less the same line in the standard league
 *    (leagueProjectedValues for both), for the projected `season`.
 *  - `unavailable`: the league differs from the standard one but Frank's next-season lines are not written yet (or
 *    could not be read), so the screens show Frank's standard dollars and say so.
 * A `league` pricing of a strictly points league also carries its points read (`points`, attached by
 * server/hosted/leagueFrank.ts leagueFrankPricing):
 */
export type FrankLeaguePricing =
  | { kind: "standard" }
  | {
    kind: "league"; season: number; edges: Map<string, number>;
    /** League prices under $0, which show in the priced season. */ below?: Map<string, number>;
    /** A points league's seasons in its own points (server/hosted/leaguePoints.ts), shown as dollars at its rate on the money screens; absent for any other league, or where they could not be read. */ points?: LeaguePointsRead;
  }
  | { kind: "unavailable" };

export async function frankLeaguePricing(league: any): Promise<FrankLeaguePricing> {
  const standard = standardValueLeague(league.seasonYear);
  if (sameEconomy(configFor(league), configFor(standard))) return { kind: "standard" };
  const [mine, base] = await Promise.all([leagueProjectedValues(league), leagueProjectedValues(standard)]);
  if (mine.season == null || base.season == null || mine.season !== base.season) return { kind: "unavailable" };
  const edges = new Map<string, number>();
  const below = new Map<string, number>();
  for (const [id, v] of Array.from(mine.map)) {
    const e = leagueEdge(Number(v.dollars), base.map.has(id) ? Number(base.map.get(id)!.dollars) : null);
    if (e == null) continue;
    if (e !== 0) edges.set(id, e);
    const b = belowReplacement(Number(v.dollars));
    if (b !== 0) below.set(id, b);
  }
  return { kind: "league", season: mine.season, edges, below };
}

/** Which season the off-season Team tab's Rank and $ columns read: one earned (the Player Values season by default,
 *  or a past season by number) or Frank's projection of the season after it. */
export type SeasonValueWhich = { kind: "earned"; season?: number } | { kind: "projected" };

export interface SeasonValues {
  kind: "earned" | "projected";
  /** The season the columns name; null when that season has no lines in this league (none earned, or Frank has not written his set). */
  season: number | null;
  /** Rank among hitters or pitchers league-wide and the league dollars; null without a line. */
  values: Record<string, SeasonValueReads>;
}

/**
 * Each asked-for player's season in all three reads (shared/baseball/valueViews.ts): Gross ranks as the league's values
 * do, Rate by `rateRank`, Net by `netRank` (both from priceLines). Pure.
 */
export function seasonReads(map: Map<string, PlayerValue>, playerIds: readonly string[]): Record<string, SeasonValueReads> {
  const out: Record<string, SeasonValueReads> = {};
  for (const id of playerIds) {
    const v = map.get(id);
    out[id] = v
      ? { rank: v.rank, dollars: Number(v.dollars), rate: v.rate, rateRank: v.rateRank, net: v.net, netRank: v.netRank ?? null, overallRank: v.overallRank ?? null, overallRateRank: v.overallRateRank ?? null, overallNetRank: v.overallNetRank ?? null }
      : { rank: null, dollars: null, rate: null, rateRank: null, net: null, netRank: null, overallRank: null, overallRateRank: null, overallNetRank: null };
  }
  return out;
}

/**
 * Overall: hitters and pitchers together, by each read's dollars,
 * 1 for the most. The league's fixed hitter/pitcher split (the valuation's `hitterSplit`) prices both sides in the same
 * dollars, so they compare. Equal dollars keep the side ranks' order. Sets the fields on the map's own values.
 */
export function rankOverall(map: Map<string, PlayerValue>): void {
  const all = Array.from(map.values());
  const by = (pick: (v: PlayerValue) => number | null | undefined, sideRank: (v: PlayerValue) => number | null | undefined, set: (v: PlayerValue, r: number | null) => void) => {
    for (const v of all) set(v, null);
    all.filter((v) => pick(v) != null).sort((a, b) => pick(b)! - pick(a)! || (sideRank(a) ?? 1e9) - (sideRank(b) ?? 1e9)).forEach((v, i) => set(v, i + 1));
  };
  by((v) => v.dollars, (v) => v.rank, (v, r) => { v.overallRank = r; });
  by((v) => v.rate, (v) => v.rateRank, (v, r) => { v.overallRateRank = r; });
  by((v) => v.net, (v) => v.netRank, (v, r) => { v.overallNetRank = r; });
}

/**
 * The off-season Team tab's Rank and $ columns. A past season
 * reads what each player earned that season in this league (leaguePlayerValues, exact season); the days and spans of
 * the season just played read the Player Values season; a projected view reads Frank's projection of the next season
 * priced the same way (leagueProjectedValues). Only the players asked for.
 */
export async function seasonValuesFor(league: any, playerIds: string[], which: SeasonValueWhich): Promise<SeasonValues> {
  const proj = await leagueProjectedValues(league);
  if (which.kind === "projected") {
    const values: SeasonValues["values"] = {};
    for (const id of playerIds) { const v = proj.map.get(id); values[id] = { rank: v?.rank ?? null, dollars: v ? Number(v.dollars) : null, overallRank: v?.overallRank ?? null }; }
    return { kind: "projected", season: proj.map.size ? proj.seasons.projected : null, values };
  }
  const season = which.season ?? proj.seasons.earned;
  const map = await leaguePlayerValues(league, which.season ?? undefined);
  return { kind: "earned", season: map.size ? season : null, values: seasonReads(map, playerIds) };
}

/** Plain object for a route response, only the players asked for. */
export async function valuesFor(league: any, playerIds: string[]): Promise<Record<string, PlayerValue>> {
  const all = await leaguePlayerValues(league);
  const out: Record<string, PlayerValue> = {};
  for (const id of playerIds) { const v = all.get(id); if (v) out[id] = v; }
  return out;
}
