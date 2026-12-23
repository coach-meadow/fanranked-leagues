/**
 * Build a Stat: the recipe behind the step-by-step stat
 * builder in the setup wizard and League Settings. A recipe is what the
 * commissioner clicks together; the league stores only the formula string it
 * writes (settings.scoring.customCats[].formula), so the scoring engine and the
 * formula grammar (scoringFormula.ts) never change.
 *
 *   sum     rows of + or - , a multiplier and a stat:  SV + 0.5 * HLD
 *   divide  a sum over a sum:                         (H_P + BB_P + HBP_P) / IP
 *   type    the formula typed by hand, for anything else
 *
 * Pure: the builder sheet renders what these return.
 */
import { HITTING_GROUPS, PITCHING_GROUPS, SAMPLE_STAT_LINE, STAT_BY_KEY, STAT_CATALOG, isKnownStat, isStatAvailable, type StatDef } from "./statCatalog";
import { CUSTOM_KEY_RE, derivedStat, formulaKeyAllowed, validateCustomCats, type CustomCat } from "./scoringFormats";
import { checkFormula, evalFormula, parseFormula, type FormulaNode } from "./scoringFormula";

export type RecipeShape = "sum" | "divide" | "type";
export interface RecipeTerm { sign: 1 | -1; coef: number; key: string }
/** Every shape's fields stay on the recipe, so switching shapes and back keeps what was built. */
export interface Recipe { shape: RecipeShape; top: RecipeTerm[]; bottom: RecipeTerm[]; text: string }

// ── Recipe to formula ────────────────────────────────────────────────────────

const num = (n: number) => String(Math.round(n * 10000) / 10000);

function termsText(terms: readonly RecipeTerm[]): string {
  return terms.map((t, i) => {
    // A negative multiplier reads as the opposite sign: "- 2 * K", never "+ -2 * K".
    const sign = t.coef < 0 ? -t.sign : t.sign;
    const coef = Math.abs(t.coef);
    const body = coef === 1 ? t.key : `${num(coef)} * ${t.key}`;
    if (i === 0) return sign < 0 ? `-${body}` : body;
    return `${sign < 0 ? " - " : " + "}${body}`;
  }).join("");
}

const wrap = (terms: readonly RecipeTerm[]) => (terms.length > 1 || terms[0]?.sign < 0 ? `(${termsText(terms)})` : termsText(terms));

/** The formula string a recipe stands for. */
export function recipeFormula(r: Recipe): string {
  if (r.shape === "type") return r.text.trim();
  if (r.shape === "divide") return `${wrap(r.top)} / ${wrap(r.bottom)}`;
  return termsText(r.top);
}

// ── Formula to recipe (Edit) ─────────────────────────────────────────────────

/** A plain sum of (multiplier ×) stat terms, or null when the tree is anything else. */
function asSum(node: FormulaNode, sign: 1 | -1): RecipeTerm[] | null {
  if (node.t === "key") return [{ sign, coef: 1, key: node.k }];
  if (node.t === "neg") return asSum(node.a, (sign * -1) as 1 | -1);
  if (node.t !== "op") return null;
  if (node.op === "*") {
    if (node.a.t === "num" && node.b.t === "key") return [{ sign, coef: node.a.v, key: node.b.k }];
    if (node.a.t === "key" && node.b.t === "num") return [{ sign, coef: node.b.v, key: node.a.k }];
    return null;
  }
  if (node.op === "+" || node.op === "-") {
    const a = asSum(node.a, sign);
    const b = asSum(node.b, node.op === "+" ? sign : ((sign * -1) as 1 | -1));
    return a && b ? [...a, ...b] : null;
  }
  return null;
}

/**
 * The recipe for a saved formula, so Edit opens on the rows that wrote it. A formula that is not a plain sum
 * or a sum over a sum (or does not parse) opens as Type It with its text.
 */
export function formulaRecipe(formula: string, pitcher: boolean): Recipe {
  const blank = blankRecipe(pitcher);
  let node: FormulaNode;
  try { node = parseFormula(formula); } catch { return { ...blank, shape: "type", text: formula }; }
  const sum = asSum(node, 1);
  if (sum) return { ...blank, shape: "sum", top: sum, text: formula };
  if (node.t === "op" && node.op === "/") {
    const top = asSum(node.a, 1), bottom = asSum(node.b, 1);
    if (top && bottom) return { ...blank, shape: "divide", top, bottom, text: formula };
  }
  return { ...blank, shape: "type", text: formula };
}

/** A fresh recipe for a side: one row of the side's headline stat, over its usual base. */
export function blankRecipe(pitcher: boolean): Recipe {
  return { shape: "sum", top: [{ sign: 1, coef: 1, key: pitcher ? "W" : "R" }], bottom: [{ sign: 1, coef: 1, key: pitcher ? "IP" : "PA" }], text: "" };
}

// ── Built-in twins ───────────────────────────────────────────────────────────

/** Add-and-subtract recipes the catalog already scores as a built-in stat. */
const signature = (terms: readonly RecipeTerm[]) => terms.map((t) => `${t.sign < 0 ? "-" : "+"}${t.key}`).sort().join(" ");
const twin = (key: string, ...terms: [1 | -1, string][]): [string, string] => [signature(terms.map(([sign, k]) => ({ sign, coef: 1, key: k }))), key];
const TWINS: Record<string, string> = Object.fromEntries([
  twin("WQS", [1, "W"], [1, "QS"]), twin("SVHD", [1, "SV"], [1, "HLD"]), twin("NSB", [1, "SB"], [-1, "CS_B"]),
  twin("NW", [1, "W"], [-1, "L"]), twin("NSV", [1, "SV"], [-1, "BS"]), twin("NSVH", [1, "SV"], [1, "HLD"], [-1, "BS"]),
]);

/** The built-in stat an add-and-subtract recipe equals (W + QS is WQS), or null. */
export function builtinTwin(r: Recipe): StatDef | null {
  if (r.shape !== "sum" || r.top.some((t) => t.coef !== 1)) return null;
  const key = TWINS[signature(r.top)];
  return key ? STAT_BY_KEY.get(key) ?? null : null;
}

// ── Words and the sample week ────────────────────────────────────────────────

const statName = (key: string) => STAT_BY_KEY.get(key)?.name ?? key;

function termsWords(terms: readonly RecipeTerm[]): string {
  return terms.map((t, i) => {
    const sign = t.coef < 0 ? -t.sign : t.sign;
    const coef = Math.abs(t.coef);
    const body = `${coef === 1 ? "" : `${num(coef)} × `}${statName(t.key)}`;
    if (i === 0) return sign < 0 ? `− ${body}` : body;
    return `${sign < 0 ? " − " : " + "}${body}`;
  }).join("");
}

/** The recipe in words: "Saves + 0.5 × Holds", "Hits Allowed + Walks Allowed, divided by Innings Pitched". */
export function recipeWords(r: Recipe): string {
  if (r.shape === "type") return r.text.trim() ? "A formula you typed" : "Type a formula";
  if (r.shape === "divide") return `${termsWords(r.top)}, divided by ${termsWords(r.bottom)}`;
  return termsWords(r.top);
}

export interface TermValue { term: RecipeTerm; /** The stat's sample-week total. */ stat: number; /** What the row adds: sign × multiplier × stat. */ value: number }
export type SampleCheck =
  | { ok: true; formula: string; value: number | null; top: TermValue[]; bottom: TermValue[]; /** Divide: each side's sum. */ topTotal: number; bottomTotal: number }
  | { ok: false; formula: string; error: string };

/** The stat's value over the fixed sample week, with each row's part of it, or the formula's plain error. */
export function sampleCheck(r: Recipe): SampleCheck {
  const formula = recipeFormula(r);
  const chk = checkFormula(formula, formulaKeyAllowed);
  if (!chk.ok) return { ok: false, formula, error: chk.error };
  const stat = (k: string) => derivedStat(k, SAMPLE_STAT_LINE) ?? 0;
  const rows = (terms: readonly RecipeTerm[]) => (r.shape === "type" ? [] : terms.map((term) => ({ term, stat: stat(term.key), value: term.sign * term.coef * stat(term.key) })));
  const top = rows(r.top), bottom = r.shape === "divide" ? rows(r.bottom) : [];
  const total = (list: TermValue[]) => list.reduce((n, t) => n + t.value, 0);
  return { ok: true, formula, value: evalFormula(chk.node, (k) => derivedStat(k, SAMPLE_STAT_LINE)), top, bottom, topTotal: total(top), bottomTotal: total(bottom) };
}

// ── Stats a side can build from ──────────────────────────────────────────────

/** A side's stats for the row selects, by catalog group, limited to what the league's season can score. */
export function recipeStats(pitcher: boolean, season: number | null | undefined): { group: string; stats: StatDef[] }[] {
  const order: readonly string[] = pitcher ? PITCHING_GROUPS : HITTING_GROUPS;
  const stats = STAT_CATALOG.filter((s) => s.pitcher === pitcher && isStatAvailable(s.key, season));
  return order.map((group) => ({ group, stats: stats.filter((s) => s.group === group) })).filter((g) => g.stats.length > 0);
}

// ── Starters ─────────────────────────────────────────────────────────────────

export interface RecipeTemplate { label: string; name: string; pitcher: boolean; recipe: Recipe; lowerIsBetter?: boolean; precision: number }

const T = (pitcher: boolean, label: string, name: string, formula: string, precision: number, lowerIsBetter = false): RecipeTemplate =>
  ({ label, name, pitcher, recipe: formulaRecipe(formula, pitcher), precision, ...(lowerIsBetter ? { lowerIsBetter } : {}) });

export const RECIPE_TEMPLATES: RecipeTemplate[] = [
  T(true, "Wins + Quality Starts", "Wins Plus Quality Starts", "W + QS", 0),
  T(true, "Strikeouts Minus Walks", "Strikeouts Minus Walks", "K_P - BB_P", 0),
  T(true, "Saves + Half Holds", "Saves Plus Half Holds", "SV + 0.5 * HLD", 1),
  T(true, "Strikeouts per Batter", "Strikeouts per Batter", "K_P / TBF", 3),
  T(true, "Baserunners per Inning", "Baserunners per Inning", "(H_P + BB_P + HBP_P) / IP", 2, true),
  T(false, "Runs Produced", "Runs Produced", "R + RBI - HR", 0),
  T(false, "Bases Earned", "Bases Earned", "TB + BB + HBP + SB", 0),
  T(false, "Steals Minus Caught", "Steals Minus Caught", "SB - CS_B", 0),
  T(false, "Extra-Base Hit Share", "Extra-Base Hit Share", "XBH / H", 3),
  T(false, "Strikeouts per PA", "Strikeouts per PA", "K_B / PA", 3, true),
];

// ── Name It ──────────────────────────────────────────────────────────────────

/** Most characters a new short name may have, plus signs included. */
export const BUILT_KEY_MAX = 4;
/** A short name made in Build a Stat: a letter, then capital letters, digits or "+", four characters in all. */
export const BUILT_KEY_RE = /^[A-Z][A-Z0-9+]{0,3}$/;

/** What the Short Name box keeps of what was typed: capitals, digits and "+", the first four of them. */
export const cleanStatKey = (typed: string): string => typed.toUpperCase().replace(/[^A-Z0-9+]/g, "").slice(0, BUILT_KEY_MAX);

/**
 * A short name from the full one: the initials ("Runs Produced" is RP, "Wins Plus Quality Starts" is W+QS), or the
 * first letters of a one-word name, four characters at most, with a number in the last place when a built-in stat
 * or another of the league's stats has it.
 */
export function suggestStatKey(label: string, taken: readonly string[] = []): string {
  const words = label.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
  let key = words.length > 1
    ? words.map((w, i) => (w === "PLUS" && i > 0 && i < words.length - 1 ? "+" : /^[0-9]/.test(w) ? w : w[0])).join("")
    : (words[0] ?? "");
  key = cleanStatKey(key.replace(/^[0-9_+]+/, ""));
  if (!key) return "";
  const clash = (k: string) => isKnownStat(k) || taken.includes(k);
  if (!clash(key)) return key;
  // Room for the number in the last place, without a plus sign right before it.
  const base = key.slice(0, BUILT_KEY_MAX - 1).replace(/\++$/, "");
  for (let n = 2; n < 10; n++) if (base && !clash(`${base}${n}`)) return `${base}${n}`;
  return key;
}

/**
 * Why a built stat cannot be saved yet, in a sentence, or null. `others` is the league's other custom stats.
 * `existing`: a stat made before the four-character cap keeps its saved short name.
 */
export function statProblem(cat: CustomCat, others: readonly CustomCat[], existing = false): string | null {
  if (!cat.label.trim()) return "Give the stat a name.";
  if (existing ? !CUSTOM_KEY_RE.test(cat.key) : !BUILT_KEY_RE.test(cat.key)) return "The short name is up to 4 characters: capital letters, digits or plus signs, starting with a letter, like W+QS.";
  if (!cat.formula.trim()) return "Build the recipe first.";
  return validateCustomCats([...others, cat]);
}
