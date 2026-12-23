/**
 * The scoring stat picker's list.
 *
 * One pure function decides which stats the picker shows, split Hitting and
 * Pitching, for both the setup wizard and League Settings, for categories and
 * points alike. React only renders what it returns.
 *
 *   default view   the standard set, anything already picked, the league's custom stats
 *   Show All       every stat the league's season can score, by catalog group
 *   a search       every stat whose key, short name or name matches, whatever the toggle
 */
import { HITTING_GROUPS, PITCHING_GROUPS, STAT_CATALOG, STAT_BY_KEY, isStatAvailable } from "./statCatalog";
import { INVERTED_CATS, MAX_CATEGORIES, isLowerBetter, isPitcherStat, lowerAfterAdd, scoringContext, type CustomCat } from "./scoringFormats";

export interface PickerStat {
  key: string;
  /** What the chip prints first: the catalog short name, or the custom stat's key. */
  short: string;
  /** The Title Case long name (a custom stat's label). */
  name: string;
  pitcher: boolean;
  custom: boolean;
}

/** One heading's worth of chips. A null name is the default view's single unlabeled list. */
export interface PickerGroup { name: string | null; stats: PickerStat[] }
export interface PickerSides { hitting: PickerGroup[]; pitching: PickerGroup[]; count: number }

export interface PickerInput {
  /** The league's season: stats with a later fromSeason stay hidden unless already picked. */
  season: number | null | undefined;
  showAll: boolean;
  query: string;
  /** The standard set this format starts from (ALL_CATEGORIES, or the default points weights). */
  standard: readonly string[];
  /** Keys the league already scores. Always shown (when they match the search), so they can be unpicked. */
  picked: readonly string[];
  customCats: readonly CustomCat[];
  /** Points: weight components too (H_P, BB_P, IBB_P...), not just the stats offered as categories. */
  components?: boolean;
}

/** The custom stats' heading in the grouped views. */
export const YOUR_STATS = "Your Stats";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

function builtIn(key: string): PickerStat | null {
  const def = STAT_BY_KEY.get(key);
  if (!def) return null;
  return { key, short: def.short, name: def.name, pitcher: def.pitcher, custom: false };
}

/** A picked key the catalog does not know (an old import's "K"): shown as itself so it can still be unpicked. */
function stray(key: string, ctx: ReturnType<typeof scoringContext>): PickerStat {
  return { key, short: key, name: key, pitcher: isPitcherStat(key, ctx), custom: false };
}

export function matchesQuery(stat: PickerStat, query: string): boolean {
  const q = norm(query);
  if (!q) return true;
  return [stat.key, stat.short, stat.name].some((t) => norm(t).includes(q));
}

/** The picker's list for one render. */
export function pickerSides(input: PickerInput): PickerSides {
  const ctx = scoringContext({ customCats: input.customCats });
  const picked = new Set(input.picked);
  const query = norm(input.query);
  // OUTS is how innings are stored; points score it as IP, so the picker never offers it.
  const offered = STAT_CATALOG.filter((s) => s.key !== "OUTS" && (input.components || s.category !== false));
  const available = offered.filter((s) => isStatAvailable(s.key, input.season) || picked.has(s.key));
  const custom: PickerStat[] = input.customCats.map((c) => ({ key: c.key, short: c.key, name: c.label, pitcher: c.pitcher === true, custom: true }));
  const customKeys = new Set(custom.map((c) => c.key));

  if (!input.showAll && !query) {
    // Standard order first, then picks from outside it in the order they were made, then the custom stats.
    const keys = Array.from(new Set([...input.standard, ...input.picked])).filter((k) => !customKeys.has(k) && (picked.has(k) || isStatAvailable(k, input.season)));
    const all = [...keys.map((k) => builtIn(k) ?? stray(k, ctx)), ...custom];
    const side = (pitcher: boolean): PickerGroup[] => { const stats = all.filter((s) => s.pitcher === pitcher); return stats.length ? [{ name: null, stats }] : []; };
    return { hitting: side(false), pitching: side(true), count: all.length };
  }

  // Show All or a search: every available stat, by catalog group, the custom stats first.
  const strays = input.picked.filter((k) => !STAT_BY_KEY.has(k) && !customKeys.has(k)).map((k) => stray(k, ctx));
  const pool: PickerStat[] = [...available.map((s) => builtIn(s.key)!), ...strays].filter((s) => matchesQuery(s, query));
  const mine = custom.filter((s) => matchesQuery(s, query));
  const groupOf = (s: PickerStat) => STAT_BY_KEY.get(s.key)?.group ?? null;
  const side = (pitcher: boolean, order: readonly string[]): PickerGroup[] => {
    const out: PickerGroup[] = [];
    const own = mine.filter((s) => s.pitcher === pitcher);
    if (own.length) out.push({ name: YOUR_STATS, stats: own });
    const stats = pool.filter((s) => s.pitcher === pitcher);
    for (const g of order) { const inG = stats.filter((s) => groupOf(s) === g); if (inG.length) out.push({ name: g, stats: inG }); }
    const loose = stats.filter((s) => { const g = groupOf(s); return g == null || !order.includes(g); });
    if (loose.length) out.push({ name: "Other", stats: loose });
    return out;
  };
  return { hitting: side(false, HITTING_GROUPS), pitching: side(true, PITCHING_GROUPS), count: pool.length + mine.length };
}

/**
 * The scoring lists after the custom stats change: a removed custom stat leaves the categories and the
 * weights too, so nothing scores a key that no longer exists.
 */
export function afterCustomCatsChange(prev: readonly CustomCat[], next: readonly CustomCat[], categories: readonly string[], weights: Readonly<Record<string, number>>): { categories: string[]; weights: Record<string, number> } {
  const gone = prev.map((c) => c.key).filter((k) => !next.some((c) => c.key === k));
  const w = { ...weights };
  for (const k of gone) delete w[k];
  return { categories: categories.filter((c) => !gone.includes(c)), weights: w };
}

/** A categories league has no room for another category: it is at MAX_CATEGORIES. */
export const categoriesFull = (categories: readonly string[]) => categories.length >= MAX_CATEGORIES;

/**
 * The scoring lists after a stat is built: a categories league picks it (while there is room), a points league
 * scores it at 1 point. A key already in the list keeps what it has.
 */
export function afterCustomCatAdded(points: boolean, key: string, categories: readonly string[], weights: Readonly<Record<string, number>>): { categories: string[] } | { weights: Record<string, number> } {
  if (points) return { weights: { ...weights, [key]: weights[key] ?? 1 } };
  return { categories: categories.includes(key) || categoriesFull(categories) ? [...categories] : [...categories, key] };
}

/**
 * The scoring lists after the custom stats list changes, in one step: a removed stat leaves them, a new one is
 * picked (or scores 1 point). One result, so a caller that merges state shallowly never applies half of it.
 */
export function afterCustomCatsEdit(points: boolean, prev: readonly CustomCat[], next: readonly CustomCat[], categories: readonly string[], weights: Readonly<Record<string, number>>): { categories: string[] } | { weights: Record<string, number> } {
  const after = afterCustomCatsChange(prev, next, categories, weights);
  let cats = after.categories, w = after.weights;
  for (const c of next) {
    if (prev.some((x) => x.key === c.key)) continue;
    const added = afterCustomCatAdded(points, c.key, cats, w);
    if ("weights" in added) w = added.weights; else cats = added.categories;
  }
  return points ? { weights: w } : { categories: cats };
}

/**
 * One category pick: the new list, plus the league's saved Lower Wins list when it has one and the pick is a built-in
 * (a saved list replaces the defaults, so a newly added built-in keeps its default direction in it). Null when the
 * pick is already on or the league is at MAX_CATEGORIES. One result, so a caller applies it as one update.
 */
export function afterCategoryAdd(categories: readonly string[], key: string, lowerOverride: readonly string[] | null, customCats: readonly CustomCat[]): { categories: string[]; lowerIsBetter?: string[] } | null {
  if (categories.includes(key) || categoriesFull(categories)) return null;
  const next = [...categories, key];
  const lower = customCats.some((c) => c.key === key) ? null : lowerAfterAdd(lowerOverride, key);
  return lower ? { categories: next, lowerIsBetter: lower } : { categories: next };
}

/** One picked category in the Your Categories summary. */
export interface SummaryRow extends PickerStat {
  /** A lower number wins it in this league. */
  lower: boolean;
  /** This stat's usual direction (a custom stat's own setting). */
  usualLower: boolean;
  /** The league flipped a built-in away from its usual direction. */
  changed: boolean;
}
export interface CategorySummary { hitting: SummaryRow[]; pitching: SummaryRow[]; changed: number }

/**
 * The Your Categories summary under the picker: every picked category by side, in pick order,
 * with the direction it wins. A custom stat's direction is its own (set in Build a Stat), never "changed".
 */
export function categorySummary(categories: readonly string[], customCats: readonly CustomCat[], lowerOverride: readonly string[] | null): CategorySummary {
  const ctx = scoringContext({ customCats: [...customCats], lowerIsBetter: lowerOverride ? [...lowerOverride] : undefined });
  const rows: SummaryRow[] = Array.from(new Set(categories)).map((key) => {
    const own = customCats.find((c) => c.key === key);
    if (own) { const lower = own.lowerIsBetter === true; return { key, short: own.key, name: own.label, pitcher: own.pitcher === true, custom: true, lower, usualLower: lower, changed: false }; }
    const base = builtIn(key) ?? stray(key, ctx);
    const lower = isLowerBetter(key, ctx);
    const usualLower = INVERTED_CATS.has(key);
    return { ...base, lower, usualLower, changed: lower !== usualLower };
  });
  return { hitting: rows.filter((r) => !r.pitcher), pitching: rows.filter((r) => r.pitcher), changed: rows.filter((r) => r.changed).length };
}

/**
 * The league's Lower Wins list after setting one built-in category to win low or high. Entries for categories
 * not scored right now are kept, so a change never forgets them. Null (the usual directions) when every scored
 * built-in is back at its usual direction and nothing else is saved.
 */
export function lowerAfterSet(categories: readonly string[], customCats: readonly CustomCat[], lowerOverride: readonly string[] | null, key: string, lower: boolean): string[] | null {
  const ctx = scoringContext({ customCats: [...customCats], lowerIsBetter: lowerOverride ? [...lowerOverride] : undefined });
  const builtIns = categories.filter((c) => !ctx.custom.has(c));
  const current = new Set(builtIns.filter((k) => isLowerBetter(k, ctx)));
  if (lower) current.add(key); else current.delete(key);
  const kept = (lowerOverride ?? []).filter((k) => !builtIns.includes(k));
  const usual = builtIns.every((k) => current.has(k) === INVERTED_CATS.has(k));
  if (usual && kept.length === 0) return null;
  return [...kept, ...builtIns.filter((k) => current.has(k))];
}
