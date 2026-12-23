/**
 * The rules a finished week keeps. Pure helpers shared by the season engine and the settings
 * writer.
 *
 * When a head-to-head week is finalized, the engine notes the scoring rules it was played under in the league settings
 * (settings.weekRules, engine-written, never a settings section a client sends). Every later re-score of that week (a
 * stat correction, a retro move, an excluded-games edit, a recompute job) and the standings' Head-to-Head Record and
 * median reads use those rules, not today's. The commissioner's Re-Score With Current Rules replaces them with today's.
 *
 * What a week keeps: the whole scoring section (format, categories, points per stat, your stats, lower wins, the median
 * game and how it counts, Head-to-Head Record, 0-0 results, the per-game floor, matchup tie-breakers), the lineup and
 * roster rules (caps, minimums), the roster spots, the playoff tie-breakers, and the dated options' history as it stood
 * (settings.ruleHistory, scoringExtras.ts settingsOn), so a change made during the week still reads day by day.
 * What stays live: the excluded games and dates (a commissioner edit aimed at the weeks it touches), Two-Way Players (a
 * conversion re-keys the ledger), and everything that is a record rather than a rule (penalties, adjustments, seeds).
 *
 * Stored compactly: the distinct rule sets once, and each week the index of its set. A book from another season is
 * ignored and replaced, so a rollover needs no clean-up. A week with no entry reads
 * today's settings, as it always has, until it is next finalized, re-scored or a scoring rule changes.
 */

/** One week's kept rules. */
import { fieldAt, isObj, spreadOf } from "./jsonRead";

export interface WeekRules {
  scoring: Record<string, unknown>;
  rules: Record<string, unknown> | null;
  roster: { slots?: unknown; customSlots?: unknown };
  playoffTiebreakers: unknown;
  ruleHistory: unknown;
}

/** settings.weekRules: one season's kept rules, each distinct set once. */
export interface WeekRulesBook { season: number; sets: WeekRules[]; weeks: Record<string, number> }


/** JSON with sorted keys, so two equal rule sets compare equal however their keys were written. */
function canonical(v: unknown): string {
  const walk = (x: unknown): unknown => Array.isArray(x) ? x.map(walk) : isObj(x) ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => [k, walk(x[k])])) : x;
  return JSON.stringify(walk(v) ?? null);
}

/** The saved rules without Two-Way Players, which always follows the league as it is now. */
function rulesWithoutTwoWay(rules: unknown): Record<string, unknown> | null {
  if (!isObj(rules)) return null;
  if (!isObj(rules.roster) || !("twoWay" in rules.roster)) return { ...rules };
  const { twoWay: _twoWay, ...roster } = rules.roster;
  return { ...rules, roster };
}

/**
 * The rules `settings` would score a week under, ready to keep. `current`: today's rules with no dated history, for the
 * commissioner's Re-Score With Current Rules, so every option reads its value today on every day of the week.
 */
export function captureWeekRules(settings: unknown, opts: { current?: boolean } = {}): WeekRules {
  const saved = fieldAt(settings, "scoring");
  const { excludeGames: _ex, ...scoring } = isObj(saved) ? saved : ({} as Record<string, unknown>);
  return {
    scoring,
    rules: rulesWithoutTwoWay(fieldAt(settings, "rules")),
    roster: { slots: fieldAt(settings, "roster", "slots") ?? null, customSlots: fieldAt(settings, "roster", "customSlots") ?? null },
    playoffTiebreakers: fieldAt(settings, "playoffs", "tiebreakers") ?? null,
    ruleHistory: opts.current ? null : fieldAt(settings, "ruleHistory") ?? null,
  };
}

/** The league's book for `season`, or null when it holds none or another season's. */
function bookOf(settings: unknown, season: number): WeekRulesBook | null {
  const b = fieldAt(settings, "weekRules");
  if (!isObj(b) || Number(b.season) !== Number(season) || !Array.isArray(b.sets) || !isObj(b.weeks)) return null;
  return b as unknown as WeekRulesBook;
}

/** The rules a week of `season` kept, or null for a week with none (not finished, or finished before they were kept). */
export function weekRulesFor(settings: unknown, season: number, week: number): WeekRules | null {
  const b = bookOf(settings, season);
  const i = b?.weeks[String(week)];
  return b && typeof i === "number" && isObj(b.sets[i]) ? b.sets[i] : null;
}

/** `settings` with these weeks' rules kept (replacing what they held), unused sets dropped. Pure. */
export function withWeekRules<T>(settings: T, season: number, entries: readonly { week: number; rules: WeekRules }[]): T {
  if (entries.length === 0) return settings;
  const was = bookOf(settings, season);
  const weeks: Record<string, WeekRules> = {};
  if (was) for (const [w, i] of Object.entries(was.weeks)) if (isObj(was.sets[i])) weeks[w] = was.sets[i];
  for (const e of entries) weeks[String(e.week)] = e.rules;
  const sets: WeekRules[] = [];
  const keys: string[] = [];
  const out: Record<string, number> = {};
  for (const w of Object.keys(weeks).sort((a, b) => Number(a) - Number(b))) {
    const k = canonical(weeks[w]);
    let i = keys.indexOf(k);
    if (i < 0) { i = keys.length; keys.push(k); sets.push(weeks[w]); }
    out[w] = i;
  }
  return { ...spreadOf(settings), weekRules: { season: Number(season), sets, weeks: out } satisfies WeekRulesBook } as T;
}

/** `settings` read under a week's kept rules: the kept parts replace today's, everything else stays as it is now. Pure. */
export function applyWeekRules(settings: unknown, kept: WeekRules): Record<string, unknown> {
  const live: Record<string, unknown> = isObj(settings) ? settings : {};
  const scoring: Record<string, unknown> = { ...kept.scoring };
  const excludeGames = fieldAt(live.scoring, "excludeGames");
  if (excludeGames !== undefined) scoring.excludeGames = excludeGames;
  let rules: Record<string, unknown> | undefined = kept.rules ? { ...kept.rules } : undefined;
  const twoWay = fieldAt(live.rules, "roster", "twoWay");
  if (twoWay !== undefined) rules = { ...rules, roster: { ...(isObj(rules?.roster) ? rules.roster : {}), twoWay } };
  const roster = { ...(isObj(live.roster) ? live.roster : {}), slots: kept.roster?.slots ?? undefined, customSlots: kept.roster?.customSlots ?? undefined };
  const playoffs = { ...(isObj(live.playoffs) ? live.playoffs : {}), tiebreakers: kept.playoffTiebreakers ?? undefined };
  for (const o of [roster, playoffs] as Record<string, unknown>[]) for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return { ...live, scoring, rules, roster, playoffs, ruleHistory: kept.ruleHistory ?? undefined };
}

/** `settings` as a week of `season` is scored and counted: under its kept rules, else today's (the same object). */
export function settingsForWeek(settings: unknown, season: number, week: number): unknown {
  const kept = weekRulesFor(settings, season, week);
  return kept ? applyWeekRules(settings, kept) : settings;
}

/** Whether a save from `before` to `after` changes anything a finished week keeps (the history aside, which only grows). */
export function keptRulesChanged(before: unknown, after: unknown): boolean {
  const strip = (s: unknown) => ({ ...captureWeekRules(s), ruleHistory: null });
  return canonical(strip(before)) !== canonical(strip(after));
}
