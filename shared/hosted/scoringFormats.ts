/**
 * Scoring format engines (FR-SCR-1, D2: all four formats) — pure functions,
 * shared so the client can render identical numbers to the server.
 *
 * Everything computes from counting-stat components; rate stats (AVG, ERA,
 * WHIP, OBP...) are derived at aggregation time, never averaged from
 * per-day rates.
 */

import { checkFormula, evalFormula, type FormulaNode } from "./scoringFormula";
import { fieldAt } from "./jsonRead";
import { DEFAULT_LOWER_KEYS, KEYS_AFTER_CUSTOM_CATS, SAMPLE_STAT_LINE, STATCAST_KEYS, STAT_BY_KEY, STAT_CATALOG, isKnownStat, isStatAvailable } from "./statCatalog";

export type StatLine = Record<string, number>;

/** Sum stat lines component-wise. */
export function sumStatLines(lines: StatLine[]): StatLine {
  const out: StatLine = {};
  for (const line of lines) {
    for (const [k, v] of Object.entries(line)) out[k] = (out[k] ?? 0) + v;
  }
  return out;
}

// ── Derived (rate) stats ─────────────────────────────────────────────────────

/**
 * A commissioner's formula category (settings.scoring.customCats). The key
 * is what the categories list, weights and tables use; the formula reads
 * built-in stat keys (feed or derived), never another custom category.
 */
export interface CustomCat {
  key: string;
  label: string;
  formula: string;
  lowerIsBetter?: boolean;
  pitcher?: boolean;
  /** Decimal places to show (0-4). */
  precision?: number;
}

/**
 * The league-specific half of scoring: compiled custom categories and the
 * lower-wins override. Build it once per league with scoringContext(); every
 * engine takes it as an optional last argument, and without it behaves
 * exactly as before.
 */
export interface ScoringContext {
  custom: Map<string, { def: CustomCat; node: FormulaNode }>;
  /** settings.scoring.lowerIsBetter: when present, the built-in keys that win low (replaces the default set). */
  lower: Set<string> | null;
}

const safeNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** wOBA linear weights: unintentional walk, hit by pitch, single, double, triple, home run. */
export interface WobaWeights { uBB: number; HBP: number; "1B": number; "2B": number; "3B": number; HR: number }
export interface SeasonConstants { woba: WobaWeights; /** Added to FIP's raw value so it reads on the ERA scale. */ fip: number }

/**
 * The per-season constants wOBA and FIP read. One table: add a season's row when its
 * constants are published; a season without a row reads the default. Every league reads the default today.
 */
export const DEFAULT_SEASON_CONSTANTS: SeasonConstants = {
  woba: { uBB: 0.691, HBP: 0.722, "1B": 0.882, "2B": 1.252, "3B": 1.584, HR: 2.037 },
  fip: 3.10,
};
export const SEASON_CONSTANTS: Readonly<Record<number, SeasonConstants>> = {};
export const seasonConstants = (season?: number | null): SeasonConstants => (season != null ? SEASON_CONSTANTS[season] : undefined) ?? DEFAULT_SEASON_CONSTANTS;

/** a / b, null when b is 0 (the way AVG reads with no at bats). */
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const per9 = (n: number | undefined, t: StatLine) => (safeNum(t.OUTS) > 0 ? (safeNum(n) * 27) / safeNum(t.OUTS) : null);

/** IP arrives as outs (OUTS) to avoid the .1/.2 notation trap. Rates come from summed components. */
export function derivedStat(cat: string, t: StatLine, ctx?: ScoringContext | null): number | null {
  const custom = ctx?.custom.get(cat);
  return finiteOrNull(custom ? evalFormula(custom.node, (k) => builtinStat(k, t)) : builtinStat(cat, t));
}

/** A value that is not a finite number (NaN from a missing component, a stray Infinity) reads as no value. */
const finiteOrNull = (v: number | null | undefined): number | null => (v != null && Number.isFinite(v) ? v : null);

/**
 * The value a category compares on: the derived stat, except a strikeout-to-walk ratio with strikeouts and no walks
 * (K/BB; BB/K for hitters with walks and no strikeouts) is the best value there is. Both ratios win high in the catalog, so the best is +Infinity.
 * derivedStat still reads null there, so tables show no rate; the comparisons (head-to-head, roto, the median) read
 * this. No strikeouts and no walks stays null.
 */
export function categoryValue(cat: string, t: StatLine, ctx?: ScoringContext | null): number | null {
  if (!ctx?.custom.has(cat)) {
    const g = (k: string) => safeNum(t[k]);
    if (cat === "KBB" && g("K_P") > 0 && g("BB_P") <= 0) return Infinity;
    if (cat === "BB_PER_K" && g("BB") > 0 && g("K_B") <= 0) return Infinity;
  }
  return derivedStat(cat, t, ctx);
}

/**
 * Every box score stat a line can carry: the catalog's feed stats (OUTS included) and the Statcast keys. A category
 * reads its value from these; every derived stat is worked out from them (derivedStat).
 */
const BOX_KEYS: readonly string[] = [...STAT_CATALOG.filter((s) => s.source === "feed").map((s) => s.key), ...STATCAST_KEYS];
/** A line with every box score stat set, so a change to any one of them shows in whatever reads it (categoryInputs). */
const PROBE_LINE: StatLine = Object.fromEntries(BOX_KEYS.map((k) => [k, SAMPLE_STAT_LINE[k] ?? 5]));
const inputsCache = new Map<string, readonly string[]>();
const customInputsCache = new WeakMap<ScoringContext, Map<string, readonly string[]>>();

/**
 * The box score stats a category reads (BB/9: BB_P and OUTS; NSVH: SV, HLD and BS; a league's R+RBI: R and RBI; a feed
 * stat itself), found by moving each stat on a full line and seeing whether the category moves. derivedStat stays the
 * one home of every formula; this only asks it. Cached per category (and per league for its own formulas).
 */
export function categoryInputs(cat: string, ctx?: ScoringContext | null): readonly string[] {
  const custom = ctx?.custom.has(cat) ? ctx : null;
  const cache = custom ? (customInputsCache.get(custom) ?? customInputsCache.set(custom, new Map()).get(custom)!) : inputsCache;
  const hit = cache.get(cat);
  if (hit) return hit;
  const base = derivedStat(cat, PROBE_LINE, custom);
  const inputs = BOX_KEYS.filter((k) => {
    const moved = derivedStat(cat, { ...PROBE_LINE, [k]: PROBE_LINE[k] + 7 }, custom);
    return moved == null || base == null ? moved !== base : !sameCategoryValue(moved, base);
  });
  cache.set(cat, inputs);
  return inputs;
}

/**
 * A category off a line that leaves some box score stats out (`unknown`: a season line with no blown saves, a
 * projection with no walks allowed): derivedStat, or null when the category reads one of them, since derivedStat would
 * count the missing stat as 0 (NSVH would read SV + HLD, BB/9 0.00). A ledger line needs none of this: there a stat
 * that is not on the line is a stat that did not happen.
 */
export function knownCategoryValue(cat: string, line: StatLine, unknown: Iterable<string>, ctx?: ScoringContext | null): number | null {
  const missing = unknown instanceof Set ? unknown : new Set(unknown);
  if (missing.size && categoryInputs(cat, ctx).some((k) => missing.has(k))) return null;
  return derivedStat(cat, line, ctx);
}

/** A category value as the comparisons take it: NaN is no value; Infinity (categoryValue's best ratio) stays. */
export const comparableValue = (v: number | null | undefined): number | null => (v == null || Number.isNaN(v) ? null : v);
/** Two category values tie: equal (two best ratios included) or within float noise. */
export const sameCategoryValue = (a: number, b: number): boolean => a === b || Math.abs(a - b) < 1e-9;

function builtinStat(cat: string, t: StatLine): number | null {
  const g = (k: string) => safeNum(t[k]);
  switch (cat) {
    case "AVG": return g("AB") > 0 ? g("H") / g("AB") : null;
    case "OBP": {
      const denom = g("AB") + g("BB") + g("HBP") + g("SF");
      return denom > 0 ? (g("H") + g("BB") + g("HBP")) / denom : null;
    }
    case "SLG": return g("AB") > 0 ? tb(t) / g("AB") : null;
    case "OPS": {
      const obp = builtinStat("OBP", t);
      const slg = builtinStat("SLG", t);
      return obp != null && slg != null ? obp + slg : null;
    }
    // Singles are derived for categories; a stored 1B (imported lines) wins when present.
    case "1B": return t["1B"] != null ? g("1B") : g("H") - g("2B") - g("3B") - g("HR");
    case "TB": return t.TB != null ? g("TB") : tb(t);
    case "XBH": return t.XBH != null ? g("XBH") : g("2B") + g("3B") + g("HR");
    case "ISO": return g("AB") > 0 ? (tb(t) - g("H")) / g("AB") : null;
    case "BABIP": {
      const denom = g("AB") - g("K_B") - g("HR") + g("SF");
      return denom > 0 ? (g("H") - g("HR")) / denom : null;
    }
    case "KPCT": return g("PA") > 0 ? g("K_B") / g("PA") : null;
    case "BBPCT": return g("PA") > 0 ? g("BB") / g("PA") : null;
    case "ERA": return g("OUTS") > 0 ? (g("ER") * 27) / g("OUTS") : null;
    case "WHIP": return g("OUTS") > 0 ? ((g("BB_P") + g("H_P")) * 3) / g("OUTS") : null;
    case "K9": return per9(t.K_P, t);
    case "H9": return per9(t.H_P, t);
    case "BB9": return per9(t.BB_P, t);
    case "HR9": return per9(t.HR_P, t);
    case "KBB": return ratio(g("K_P"), g("BB_P"));
    case "IP": return g("OUTS") / 3;
    // Two combined counting categories. Saves plus holds credits
    // every high-leverage reliever; net steals charges a caught stealing
    // against the bag, so a runner who goes 10 for 15 scores 5, not 10.
    case "SVHD": return g("SV") + g("HLD");
    case "NSB": return g("SB") - g("CS_B");
    case "NSV": return t.NSV != null ? g("NSV") : g("SV") - g("BS");
    case "NSVH": return g("SV") + g("HLD") - g("BS");
    case "NW": return g("W") - g("L");
    case "WQS": return g("W") + g("QS");
    // Oct 5 2026: more stats from the same components; every game already in the ledger has them.
    case "RPROD": return g("R") + g("RBI") - g("HR");
    case "TOB": return g("H") + g("BB") + g("HBP");
    case "SB_PCT": return ratio(g("SB"), g("SB") + g("CS_B"));
    case "BB_PER_K": return ratio(g("BB"), g("K_B"));
    case "AB_PER_HR": return ratio(g("AB"), g("HR"));
    case "RC": return ratio((g("H") + g("BB")) * tb(t), g("AB") + g("BB"));
    case "WOBA": {
      const w = seasonConstants().woba;
      const singles = builtinStat("1B", t) ?? 0;
      const num = w.uBB * (g("BB") - g("IBB")) + w.HBP * g("HBP") + w["1B"] * singles + w["2B"] * g("2B") + w["3B"] * g("3B") + w.HR * g("HR");
      return ratio(num, g("AB") + g("BB") - g("IBB") + g("SF") + g("HBP"));
    }
    case "FPCT": return ratio(g("PO") + g("A"), g("PO") + g("A") + g("E"));
    case "WIN_PCT": return ratio(g("W"), g("W") + g("L"));
    case "SV_PCT": return ratio(g("SV"), g("SVO"));
    case "PC_PER_IP": return ratio(g("PC") * 3, g("OUTS"));
    case "K_MINUS_BB": return g("K_P") - g("BB_P");
    case "KPCT_P": return ratio(g("K_P"), g("TBF"));
    case "BBPCT_P": return ratio(g("BB_P"), g("TBF"));
    case "KBBPCT_P": return ratio(g("K_P") - g("BB_P"), g("TBF"));
    case "OOBP": return ratio(g("H_P") + g("BB_P") + g("HBP_P"), g("TBF"));
    case "FIP": {
      const raw = ratio((13 * g("HR_P") + 3 * (g("BB_P") + g("HBP_P")) - 2 * g("K_P")) * 3, g("OUTS"));
      return raw == null ? null : raw + seasonConstants().fip;
    }
    // 2027 games and later: rates over the extended box score fields.
    case "GOAO_B": return ratio(g("GO_B"), g("AO_B"));
    case "GOAO_P": return ratio(g("GO_P"), g("AO_P"));
    case "IRS_PCT": return ratio(g("IRS"), g("IR"));
    case "STR_PCT": return ratio(g("STR"), g("PC"));
    case "OAVG": return ratio(g("H_P"), g("AB_P"));
    // A hit is one base, a double one more, a triple two more, a home run three more.
    case "TB_P": return g("H_P") + g("2B_P") + 2 * g("3B_P") + 3 * g("HR_P");
    // A catcher's runners thrown out over the steals tried against him.
    case "CS_PCT_C": return ratio(g("CS_C"), g("CS_C") + g("SB_C"));
    default: return safeNum(t[cat]);
  }
}

function tb(t: StatLine): number {
  const h = safeNum(t.H), d2 = safeNum(t["2B"]), d3 = safeNum(t["3B"]), hr = safeNum(t.HR);
  return h + d2 + 2 * d3 + 3 * hr;
}

/** Categories where a LOWER value wins by default (the catalog's list). */
export const INVERTED_CATS: ReadonlySet<string> = DEFAULT_LOWER_KEYS;

/** Does a lower value win this category in this league? */
export function isLowerBetter(cat: string, ctx?: ScoringContext | null): boolean {
  const custom = ctx?.custom.get(cat);
  if (custom) return custom.def.lowerIsBetter === true;
  if (ctx?.lower) return ctx.lower.has(cat);
  return INVERTED_CATS.has(cat);
}

/**
 * A pool's best value in a category by the league's own direction (the lowest ERA, the most HR), or null when
 * nobody has a finite value. The past-season standings bold it.
 */
export function bestCategoryValue(cat: string, values: readonly (number | null | undefined)[], ctx?: ScoringContext | null): number | null {
  const vals = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (!vals.length) return null;
  return isLowerBetter(cat, ctx) ? Math.min(...vals) : Math.max(...vals);
}

/** Whether `value` takes the mark from `best`: there is none yet, or it is strictly better by the category's direction
 *  (`lowerIsBetter` from isLowerBetter). A tie keeps the standing mark, so the earlier holder keeps it. The record
 *  book's test, beside bestCategoryValue, which picks a pool's best value without a holder. */
export function beatsCategoryValue(value: number, best: number | null | undefined, lowerIsBetter: boolean): boolean {
  return best == null || (lowerIsBetter ? value < best : value > best);
}

/**
 * Scale each category across a pool to 0..1, 1 = the pool's best by the league's own direction (the hot and
 * streams lists). A missing value, or a category where the whole pool reads the same, scales to 0.
 */
export function poolCategoryScale<T>(cats: readonly string[], pool: readonly T[], valueOf: (row: T, cat: string) => number | null | undefined, ctx?: ScoringContext | null): (cat: string, v: number | null | undefined) => number {
  const lo: Record<string, number> = {}, hi: Record<string, number> = {};
  for (const c of cats) {
    const vals = pool.map((r) => valueOf(r, c)).filter((v): v is number => v != null && Number.isFinite(v));
    lo[c] = vals.length ? Math.min(...vals) : 0; hi[c] = vals.length ? Math.max(...vals) : 0;
  }
  return (c, v) => {
    if (v == null || !Number.isFinite(v) || hi[c] === lo[c]) return 0;
    const x = (v - lo[c]) / (hi[c] - lo[c]);
    return isLowerBetter(c, ctx) ? 1 - x : x;
  };
}

/**
 * settings.scoring.lowerIsBetter after a built-in category is added. Once saved, the list replaces the default
 * set, so a category added later must carry its default direction into it or a low-wins stat (L, BS, ER) would
 * start winning high. Null stays null (the defaults already apply).
 */
export function lowerAfterAdd(override: readonly string[] | null | undefined, cat: string): string[] | null {
  if (!override) return null;
  return INVERTED_CATS.has(cat) && !override.includes(cat) ? [...override, cat] : [...override];
}

/**
 * SC11: the saved Lower Wins list after a save changes the categories, lowerAfterAdd for every category
 * the save added. The server runs it (updateLeagueSettings) so a client that never ran the stat picker (the
 * Commissioner Assistant, the app) cannot leave an added Losses winning high. Null stays null.
 */
export function lowerAfterCategories(override: readonly string[] | null | undefined, before: readonly string[] | null | undefined, after: readonly string[] | null | undefined): string[] | null {
  const had = new Set((before ?? []).map(String));
  let out = override ? [...override] : null;
  for (const c of after ?? []) if (!had.has(String(c))) out = lowerAfterAdd(out, String(c));
  return out;
}

// ── League scoring context ───────────────────────────────────────────────────

/**
 * A custom stat's key as stored. "+" is allowed; the 12-character limit stays for keys
 * made before Build a Stat capped new short names at four characters (BUILT_KEY_RE in statRecipe.ts) and for imports.
 */
export const CUSTOM_KEY_RE = /^[A-Z][A-Z0-9_+]{0,11}$/;
export const MAX_CUSTOM_CATS = 12;
/** Most scoring categories a league may pick (the settings check and the picker). */
export const MAX_CATEGORIES = 20;
/** The most stats a points league may give a point value. */
export const MAX_WEIGHT_ENTRIES = 40;

/** Built-in keys a formula may read: catalog stats plus Statcast raw keys. */
export const formulaKeyAllowed = (k: string) => isKnownStat(k);

/** Check a settings.scoring.customCats list. Returns a sentence-case problem or null. */
export function validateCustomCats(list: unknown): string | null {
  if (list == null) return null;
  if (!Array.isArray(list)) return "scoring.customCats must be a list";
  if (list.length > MAX_CUSTOM_CATS) return `at most ${MAX_CUSTOM_CATS} stats of your own`;
  const seen = new Set<string>();
  for (const item of list as unknown[]) {
    if (!item || typeof item !== "object") return "each stat you build must be an object";
    const c = item as Record<string, unknown>;
    const key = String(c.key ?? "");
    if (!CUSTOM_KEY_RE.test(key)) return `stat key ${key || "(blank)"} must be 1-12 capital letters, digits, underscores or plus signs, starting with a letter`;
    if (isKnownStat(key)) return `stat key ${key} is already a built-in stat`;
    if (seen.has(key)) return `duplicate stat key ${key}`;
    seen.add(key);
    if (typeof c.label !== "string" || !c.label.trim() || c.label.length > 40) return `your stat ${key} needs a label of 1-40 characters`;
    if (typeof c.formula !== "string") return `your stat ${key} needs a formula`;
    const chk = checkFormula(c.formula, formulaKeyAllowed);
    if (!chk.ok) return `your stat ${key}: ${chk.error}`;
    if (c.lowerIsBetter != null && typeof c.lowerIsBetter !== "boolean") return `your stat ${key}: lowerIsBetter must be true or false`;
    if (c.pitcher != null && typeof c.pitcher !== "boolean") return `your stat ${key}: pitcher must be true or false`;
    if (c.precision != null && !(Number.isInteger(c.precision) && (c.precision as number) >= 0 && (c.precision as number) <= 4)) return `your stat ${key}: precision must be 0-4`;
  }
  return null;
}

/**
 * A scoring section's stats that a league playing `season` may not score yet: a category, a points weight
 * or a custom formula that reads a stat whose fromSeason is later (the 2027 box score fields and game
 * feats). Returns a sentence-case problem or null. Keys the catalog does not know are left to the other checks.
 * `saved` is the league's scoring section before this change: a category, weight or custom category it
 * already holds is not refused again (an imported league can carry one, e.g. Yahoo's No-Hitters), so only
 * what the change adds is checked.
 */
type ScoringKeys = { categories?: unknown; weights?: unknown; customCats?: unknown } | null | undefined;
export function scoringSeasonProblem(scoring: ScoringKeys, season: number | null | undefined, saved?: ScoringKeys): string | null {
  if (!scoring || season == null) return null;
  const savedCats = new Set(Array.isArray(saved?.categories) ? saved.categories : []);
  const savedWeights = new Set(saved?.weights && typeof saved.weights === "object" ? Object.keys(saved.weights) : []);
  const savedCustom = new Set((Array.isArray(saved?.customCats) ? saved.customCats : []).map((c: unknown) => `${fieldAt(c, "key")}=${fieldAt(c, "formula")}`));
  const early = (k: string) => STAT_BY_KEY.has(k) && !isStatAvailable(k, season);
  const why = (k: string) => `${STAT_BY_KEY.get(k)!.name} counts from the ${STAT_BY_KEY.get(k)!.fromSeason} season; this league plays ${season}`;
  for (const k of Array.isArray(scoring.categories) ? scoring.categories : []) if (typeof k === "string" && !savedCats.has(k) && early(k)) return why(k);
  for (const k of scoring.weights && typeof scoring.weights === "object" ? Object.keys(scoring.weights) : []) if (!savedWeights.has(k) && early(k)) return why(k);
  for (const c of Array.isArray(scoring.customCats) ? scoring.customCats : []) {
    if (savedCustom.has(`${fieldAt(c, "key")}=${fieldAt(c, "formula")}`)) continue;
    const chk = checkFormula(String(fieldAt(c, "formula") ?? ""), formulaKeyAllowed);
    const k = chk.ok ? chk.keys.find((x) => early(x.toUpperCase())) : undefined;
    if (k) return `your stat ${fieldAt(c, "key")}: ${why(k.toUpperCase())}`;
  }
  return null;
}

/**
 * A category or point value the change adds for a key nothing scores: neither a catalog stat nor one of the league's own
 * stats (customCats). Every engine reads such a key as 0 for every team, so a typo ("K" for K_P, "SO") would tie the
 * category or score nothing with no word to the commissioner. `saved` as in scoringSeasonProblem: what the league
 * already holds is never refused again. Returns a sentence-case problem or null.
 */
export function unknownScoringKeyProblem(scoring: ScoringKeys, saved?: ScoringKeys): string | null {
  if (!scoring) return null;
  const savedCats = new Set(Array.isArray(saved?.categories) ? saved.categories : []);
  const savedWeights = new Set(saved?.weights && typeof saved.weights === "object" ? Object.keys(saved.weights) : []);
  const own = new Set((Array.isArray(scoring.customCats) ? scoring.customCats : []).map((c: unknown) => String(fieldAt(c, "key") ?? "")));
  const scorable = (k: string) => isKnownStat(k) || own.has(k);
  const why = (k: string) => `${k} is not a stat this league can score. Pick it from the stat list, or build it as a stat of your own.`;
  for (const k of Array.isArray(scoring.categories) ? scoring.categories : []) if (typeof k === "string" && !savedCats.has(k) && !scorable(k)) return why(k);
  for (const k of scoring.weights && typeof scoring.weights === "object" ? Object.keys(scoring.weights) : []) if (!savedWeights.has(k) && !scorable(k)) return why(k);
  return null;
}

/** Check settings.scoring.lowerIsBetter. */
export function validateLowerIsBetter(list: unknown): string | null {
  if (list == null) return null;
  if (!Array.isArray(list) || list.length > 80) return "scoring.lowerIsBetter must be a list of stat keys";
  if (list.some((k) => typeof k !== "string" || !k || k.length > 12)) return "scoring.lowerIsBetter must be a list of stat keys";
  return null;
}

const ctxCache = new WeakMap<object, ScoringContext>();

/**
 * The league's scoring context from settings.scoring (or the whole settings
 * object). Bad custom categories are skipped, never thrown: the settings
 * writer validates, and an engine must still score a league whose row
 * predates a rule.
 */
export function scoringContext(scoringOrSettings: unknown): ScoringContext {
  const scoring: unknown = fieldAt(scoringOrSettings, "scoring") ?? scoringOrSettings ?? {};
  if (scoring && typeof scoring === "object" && ctxCache.has(scoring)) return ctxCache.get(scoring)!;
  const custom = new Map<string, { def: CustomCat; node: FormulaNode }>();
  const cats = fieldAt(scoring, "customCats");
  for (const c of Array.isArray(cats) ? (cats as unknown[]) : []) {
    const key = fieldAt(c, "key");
    // A built-in key wins over a custom category with the same key, except the keys the catalog took after
    // custom categories shipped: a league that saved one first keeps its own formula, so its numbers do not
    // change under it. The settings writer refuses new collisions.
    if (!c || typeof key !== "string" || (isKnownStat(key) && !KEYS_AFTER_CUSTOM_CATS.has(key))) continue;
    const chk = checkFormula(String(fieldAt(c, "formula") ?? ""), formulaKeyAllowed);
    if (chk.ok) custom.set(key, { def: c as CustomCat, node: chk.node });
  }
  const lowerKeys = fieldAt(scoring, "lowerIsBetter");
  const lower = Array.isArray(lowerKeys) ? new Set<string>((lowerKeys as unknown[]).map(String)) : null;
  const ctx: ScoringContext = { custom, lower };
  if (scoring && typeof scoring === "object") ctxCache.set(scoring, ctx);
  return ctx;
}

// ── Points scoring ───────────────────────────────────────────────────────────

/**
 * The points a league's per-game floor added to a line (Minimum Fantasy Points per Game: rules.ts perGameAdd). A read
 * works it out game by game, since a sum of stats cannot see a single game, and every points read adds it here. A
 * leading underscore never reads as a stat: no catalog key or custom category starts with one.
 */
export const GAME_FLOOR_KEY = "_floor";

/**
 * Points: each weighted stat's total times its weight. A stat the ledger
 * stores reads straight from the totals; a derived counting stat (TB, XBH,
 * NSVH...) or a custom category is computed from them. Singles are never in
 * the ledger (the box score has no 1B), so a 1B weight reads H - 2B - 3B - HR
 * unless the line carries a stored 1B (withSingles, imported lines). Singles score at the league's 1B weight; they used to read 0 here.
 */
export function pointsScore(totals: StatLine, weights: Record<string, number>, ctx?: ScoringContext | null): number {
  return roundPoints(pointsScoreRaw(totals, weights, ctx));
}

/** Points rounded to cents: the one rounding step for any shown or stored points value. */
export function roundPoints(points: number): number {
  return Math.round(points * 100) / 100;
}

/**
 * Unrounded points (pointsScore before its final round). Use it wherever
 * points are multiplied or summed, then round the result once with
 * roundPoints, so shown rows add up to the shown total. A custom category is
 * read before a stored stat of the same key, matching derivedStat (P6).
 */
export function pointsScoreRaw(totals: StatLine, weights: Record<string, number>, ctx?: ScoringContext | null): number {
  let score = 0;
  for (const [stat, w] of Object.entries(weights)) {
    let v: number;
    if (ctx?.custom.has(stat)) v = derivedStat(stat, totals, ctx) ?? 0;
    else if (stat === "IP") v = (totals.OUTS ?? 0) / 3;
    else if (stat === "1B") v = Math.max(0, derivedStat("1B", totals, ctx) ?? 0);
    else if (stat in totals) v = totals[stat] ?? 0;
    else v = derivedStat(stat, totals, ctx) ?? 0;
    score += v * w;
  }
  const lift = totals[GAME_FLOOR_KEY];
  return lift ? score + lift : score;
}

/** Sane default points weights (editable per league; FR-SCR-1). */
export const DEFAULT_POINTS_WEIGHTS: Record<string, number> = {
  // batting
  H: 1, "2B": 1, "3B": 2, HR: 3, R: 1, RBI: 1, BB: 1, SB: 2, HBP: 1, K_B: -0.5,
  // pitching (IP expands to OUTS/3)
  IP: 3, K_P: 1, W: 5, SV: 5, HLD: 2, ER: -2, H_P: -0.5, BB_P: -0.5,
};
/**
 * Fantrax's default points table, which the public Best Ball 40 rooms score by (Best Ball 40 plan F5, Oct 15 2026).
 * IP expands to OUTS/3 as in every points league.
 */
export const FANTRAX_POINTS_WEIGHTS: Readonly<Record<string, number>> = Object.freeze({
  // batting
  H: 1, HR: 3, R: 1, RBI: 1, SB: 3, BB: 1,
  // pitching
  IP: 1.5, K_P: 1.5, QS: 3, W: 3, SV: 6, ER: -1.5, H_P: -0.5, BB_P: -0.5,
});
/** The stats a points league scores: every weight but the ones set to 0. */
export function scoredWeightKeys(weights: Readonly<Record<string, number>> | null | undefined): string[] {
  const w = weights ?? {};
  return Object.keys(w).filter((k) => w[k] !== 0);
}
/** A points league lists as many stats as it may (MAX_WEIGHT_ENTRIES); a stat worth 0 still takes a place. */
export function weightsFull(weights: Readonly<Record<string, number>> | null | undefined): boolean {
  return Object.keys(weights ?? {}).length >= MAX_WEIGHT_ENTRIES;
}
/** The points editor's status: "18 stats score points. 20 of 40 listed.", and what to do once full. */
export function weightsStatusLine(weights: Readonly<Record<string, number>> | null | undefined): string {
  const scored = scoredWeightKeys(weights).length;
  const listed = Object.keys(weights ?? {}).length;
  const line = `${scored} ${scored === 1 ? "stat scores" : "stats score"} points. ${listed} of ${MAX_WEIGHT_ENTRIES} listed.`;
  return weightsFull(weights) ? `${line} Remove a stat worth 0 to add another.` : line;
}

// ── Roto standings ───────────────────────────────────────────────────────────

export interface RotoInput { franchiseId: string; totals: StatLine; /** Categories this team reads null in (e.g. rate stats under the innings minimum). */ void?: readonly string[] }
export interface RotoCategoryLine {
  franchiseId: string; value: number | null; points: number;
  /** The value is categoryValue's best ratio (+Infinity: K/BB with no walks), which JSON carries as null (NF-3). */
  best?: true;
}

/** The value a roto line ranks on, on either side of JSON: its best ratio (`best`) reads as +Infinity again. */
export const rotoLineValue = (l: Pick<RotoCategoryLine, "value" | "best">): number | null => (l.best ? Infinity : l.value);
export interface RotoStandings {
  categories: Record<string, RotoCategoryLine[]>;
  totals: { franchiseId: string; points: number }[];
}

/**
 * Classic roto points: N teams, best value in a category earns N points,
 * worst earns 1; ties split the points evenly. Null values (no AB/IP yet)
 * rank at the bottom of the category.
 */
export function rotoStandings(teams: RotoInput[], categories: string[], ctx?: ScoringContext | null): RotoStandings {
  return rotoFromValues(teams.map((t) => ({
    franchiseId: t.franchiseId,
    values: Object.fromEntries(categories.map((cat) => [cat, t.void?.includes(cat) ? null : categoryValue(cat, t.totals, ctx)])),
  })), categories, ctx);
}

/** A team's value in each category, already worked out (a host's season totals, or categoryValue over a stat line). */
export interface RotoValues { franchiseId: string; values: Readonly<Record<string, number | null | undefined>> }

/**
 * The roto points rotoStandings pays, from each team's category values as given: the synced league look
 * ranks a host's own season totals (AVG, ERA) here, where no counting line exists to work them out from. Same rules:
 * best earns N, worst 1, ties split, a missing value ranks last.
 */
export function rotoFromValues(teams: readonly RotoValues[], categories: readonly string[], ctx?: ScoringContext | null): RotoStandings {
  const n = teams.length;
  const catLines: Record<string, RotoCategoryLine[]> = {};
  const totals = new Map<string, number>(teams.map((t) => [t.franchiseId, 0]));

  for (const cat of categories) {
    const inverted = isLowerBetter(cat, ctx);
    const values = teams.map((t) => ({
      franchiseId: t.franchiseId,
      value: t.values[cat] ?? null,
    }));
    // Rank: nulls worst; otherwise numeric, direction per category.
    const sorted = [...values].sort((a, b) => {
      if (a.value == null && b.value == null) return 0;
      if (a.value == null) return 1;
      if (b.value == null) return -1;
      if (sameCategoryValue(a.value, b.value)) return 0;
      return (inverted ? a.value < b.value : a.value > b.value) ? -1 : 1;
    });
    // Assign points with tie-splitting.
    const lines: RotoCategoryLine[] = [];
    let i = 0;
    while (i < sorted.length) {
      let j = i;
      // Equal values tie, and so do empty ones: before first pitch, or with no innings, nobody wins the category.
      while (
        j + 1 < sorted.length &&
        ((sorted[j + 1].value == null && sorted[i].value == null) ||
          (sorted[j + 1].value != null && sorted[i].value != null &&
            sameCategoryValue(sorted[j + 1].value as number, sorted[i].value as number)))
      ) j++;
      // Ranks i..j share the average of points for those positions.
      const pointsSum = Array.from({ length: j - i + 1 }, (_, k) => n - (i + k)).reduce((a, b) => a + b, 0);
      const each = pointsSum / (j - i + 1);
      for (let k = i; k <= j; k++) {
        lines.push({ franchiseId: sorted[k].franchiseId, value: sorted[k].value, points: each, ...(sorted[k].value === Infinity ? { best: true as const } : {}) });
        totals.set(sorted[k].franchiseId, (totals.get(sorted[k].franchiseId) ?? 0) + each);
      }
      i = j + 1;
    }
    catLines[cat] = lines;
  }
  return {
    categories: catLines,
    totals: rankRotoTotals(Array.from(totals.entries()).map(([franchiseId, points]) => ({ franchiseId, points: Math.round(points * 10) / 10 })), catLines),
  };
}

/**
 * SC6: roto totals best first, with a set tie-breaker. Teams tied on standings points rank by how many
 * categories each scores more points in than the other teams in the tie (summed over every rival in the tie), then
 * keep the order they came in: the season read lists teams by draft position. So the champion, the payouts and next
 * year's draft order never hang on the order the database returns rows in.
 */
export function rankRotoTotals<T extends { franchiseId: string; points: number }>(totals: readonly T[], categories: RotoLines): T[] {
  const key = (t: T) => Math.round(Number(t.points) * 100);
  const cats = Object.keys(categories);
  const index = new Map(totals.map((t, i) => [t.franchiseId, i]));
  const tied = new Map<number, T[]>();
  for (const t of totals) tied.set(key(t), [...(tied.get(key(t)) ?? []), t]);
  const edge = new Map<string, number>();
  for (const group of Array.from(tied.values())) {
    if (group.length < 2) continue;
    for (const t of group) {
      let n = 0;
      for (const r of group) if (r !== t) for (const c of cats) if (rotoPointsIn(categories, c, t.franchiseId) > rotoPointsIn(categories, c, r.franchiseId)) n++;
      edge.set(t.franchiseId, n);
    }
  }
  return [...totals].sort((a, b) => key(b) - key(a) || (edge.get(b.franchiseId) ?? 0) - (edge.get(a.franchiseId) ?? 0) || index.get(a.franchiseId)! - index.get(b.franchiseId)!);
}

// Reading a roto board (L23, Oct 11 2026: moved out of CategoryStandings.tsx, results unchanged). These take the
// standings as rotoStandings returns them (or as JSON carries them to the client).
type RotoLines = Readonly<Record<string, readonly RotoCategoryLine[] | undefined>>;

/** The points the first team in the roto field earns per category: one per team in the standings. */
export function rotoTeamCount(standings: { categories?: RotoLines | null; totals?: readonly unknown[] | null }): number {
  const fromCats = Object.values(standings.categories ?? {}).reduce((m, lines) => Math.max(m, lines?.length ?? 0), 0);
  return standings.totals?.length || fromCats;
}

/** The roto points a category pays one team, 0 when the team has no line in it. */
export function rotoPointsIn(categories: RotoLines, cat: string, franchiseId: string): number {
  return Number((categories[cat] ?? []).find((l) => l.franchiseId === franchiseId)?.points ?? 0);
}

/** A team's roto points summed over a set of categories (a Hitting or Pitching table's Pts column). */
export function rotoPointsOver(categories: RotoLines, franchiseId: string, cats: readonly string[]): number {
  return cats.reduce((sum, c) => sum + rotoPointsIn(categories, c, franchiseId), 0);
}

/**
 * Each team's rank in each category, 1 = the most roto points (ties keep the order the standings list them), with
 * its value. A team with no line in a category is absent from that category's map.
 */
export function rotoCategoryRanks(categories: RotoLines, cats: readonly string[]): Map<string, Map<string, { value: number | null; rank: number }>> {
  const out = new Map<string, Map<string, { value: number | null; rank: number }>>();
  for (const c of cats) {
    const ordered = [...(categories[c] ?? [])].sort((a, b) => b.points - a.points);
    const m = new Map<string, { value: number | null; rank: number }>();
    ordered.forEach((l, i) => m.set(l.franchiseId, { value: l.value, rank: i + 1 }));
    out.set(c, m);
  }
  return out;
}

/**
 * The same ranks with ties shared: teams paid the same points in a category hold the same place, and the next team's place
 * counts every team ahead of it (1, 2, 2, 4).
 */
export function rotoSharedRanks(categories: RotoLines, cats: readonly string[]): Map<string, Map<string, { value: number | null; rank: number }>> {
  return new Map(cats.map((c) => {
    const lines = categories[c] ?? [];
    return [c, new Map(lines.map((l) => [l.franchiseId, { value: l.value, rank: 1 + lines.filter((o) => o.points > l.points).length }]))];
  }));
}

/**
 * Whether a rank in a category is worth marking on a roto board: the top three, or the bottom three once the field is
 * big enough (more than six teams) that the two groups cannot meet. Null for the middle.
 */
export function rotoRankBand(rank: number, teams: number): "top" | "bottom" | null {
  if (rank <= 3) return "top";
  return rank >= teams - 2 && teams > 6 ? "bottom" : null;
}

// ── Head-to-head ─────────────────────────────────────────────────────────────

export interface H2HCategoryResult {
  wins: number; losses: number; ties: number;
  perCategory: { cat: string; a: number | null; b: number | null; winner: "a" | "b" | "tie"; /** A 0-0 category the league does not count (Count 0-0 Results): it reads as a tie and is left out of `ties`. */ notCounted?: true }[];
}

/** A 0-0 result: both sides read 0 or have no value. A rate at 0 on both sides (ERA 0.00 against 0.00) reads the same as saves at 0, the plain meaning of 0-0. */
export const isZeroZero = (a: number | null | undefined, b: number | null | undefined): boolean => (a ?? 0) === 0 && (b ?? 0) === 0;

/**
 * Who takes one category, given each side's value: a side with no value (no at-bats for AVG, voided under the innings
 * minimum) loses it to a side with one; equal values tie; otherwise the higher value wins, or the lower for a
 * lower-is-better category (ERA, WHIP, a league's own lowest-wins keys).
 */
export function categoryWinner(cat: string, rawA: number | null, rawB: number | null, ctx?: ScoringContext | null): "a" | "b" | "tie" {
  const a = comparableValue(rawA), b = comparableValue(rawB);
  if (a == null && b == null) return "tie";
  if (a == null) return "b";
  if (b == null) return "a";
  if (sameCategoryValue(a, b)) return "tie";
  return (isLowerBetter(cat, ctx) ? a < b : a > b) ? "a" : "b";
}

/**
 * `voids`: categories a side reads null in for the week, e.g. rate stats under the innings minimum, so it
 * loses them. `opts.skipZeroZero` (Count 0-0 Results): a 0-0 category still reads as a tie, marked notCounted, and is
 * left out of `ties`, so no record counts it.
 */
export function h2hCategories(aTotals: StatLine, bTotals: StatLine, categories: string[], ctx?: ScoringContext | null, voids?: { a?: readonly string[]; b?: readonly string[] }, opts?: { skipZeroZero?: boolean }): H2HCategoryResult {
  const perCategory: H2HCategoryResult["perCategory"] = categories.map((cat) => {
    const a = voids?.a?.includes(cat) ? null : categoryValue(cat, aTotals, ctx);
    const b = voids?.b?.includes(cat) ? null : categoryValue(cat, bTotals, ctx);
    const winner = categoryWinner(cat, a, b, ctx);
    return opts?.skipZeroZero && winner === "tie" && isZeroZero(a, b) ? { cat, a, b, winner, notCounted: true as const } : { cat, a, b, winner };
  });
  return {
    wins: perCategory.filter((c) => c.winner === "a").length,
    losses: perCategory.filter((c) => c.winner === "b").length,
    ties: perCategory.filter((c) => c.winner === "tie" && !c.notCounted).length,
    perCategory,
  };
}

export function h2hPoints(aTotals: StatLine, bTotals: StatLine, weights: Record<string, number>, ctx?: ScoringContext | null) {
  const a = pointsScore(aTotals, weights, ctx);
  const b = pointsScore(bTotals, weights, ctx);
  return { a, b, winner: Math.abs(a - b) < 1e-9 ? "tie" as const : a > b ? "a" as const : "b" as const };
}

/** Default 5x5 categories. */
export const DEFAULT_ROTO_CATS = ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"];

// ── Catalog helpers that know the league's custom categories ─────────────────

/** Is this a pitching stat? Custom categories say so themselves; "K" is the legacy short name for K_P. */
export function isPitcherStat(key: string, ctx?: ScoringContext | null): boolean {
  const custom = ctx?.custom.get(key);
  if (custom) return custom.def.pitcher === true;
  const k = String(key);
  const def = STAT_BY_KEY.get(k) ?? STAT_BY_KEY.get(k.toUpperCase());
  if (def) return def.pitcher;
  return k.toUpperCase() === "K" || k.toUpperCase() === "K/9";
}

/** The short header for a key: the custom category's label, the catalog's short name, or the key. */
export function statShort(key: string, ctx?: ScoringContext | null): string {
  const custom = ctx?.custom.get(key);
  if (custom) return custom.def.label;
  return STAT_BY_KEY.get(key)?.short ?? key;
}

/** What a key stands for in words ("Quality Starts"): the catalog's name, a custom category's own label, or the key. */
export function statName(key: string, ctx?: ScoringContext | null): string {
  return ctx?.custom.get(key)?.def.label ?? STAT_BY_KEY.get(key)?.name ?? key;
}

/** The head-to-head formats: they play weekly matchups. Season points ("points") and rotisserie ("roto_5x5") have
 *  none. The one list of them; a league's settings go through isH2HLeague.
 */
export function isH2HFormat(format: string | null | undefined): boolean {
  return format === "h2h_categories" || format === "h2h_points";
}

/** Head-to-head formats play weekly matchups; season points ("points") and rotisserie ("roto_5x5") have none, so
 *  they get no Matchups tab, no schedule and no matchup rows. A league with no format saved reads
 *  as head-to-head categories, the hosted default.
 */
export function isH2HLeague(settings: unknown): boolean {
  return isH2HFormat(String(fieldAt(settings, "scoring", "format") ?? "h2h_categories"));
}

const POINTS_FORMATS: ReadonlySet<string> = new Set(["points", "h2h_points"]);
/** Points formats score every stat by its weight: head-to-head points and season points. */
export const isPointsFormat = (format: unknown): boolean => typeof format === "string" && POINTS_FORMATS.has(format);

export type HostedFormat = "h2h_categories" | "h2h_points" | "roto_5x5" | "points";
