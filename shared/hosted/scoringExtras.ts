/**
 * Scoring extras (Fantrax parity, Sep 26 2026). Pure helpers shared by the
 * season engine, the settings validator and the screens:
 *   - the league median game: every team also plays the median of the week,
 *   - excluded games and dates: ledger events the commissioner struck out,
 *   - optimal lineup points: what the best legal lineup would have scored,
 *   - the options a finished day keeps (settingsOn) and the rules a ledger read
 *     works out game by game (scoringRead).
 * Every setting here defaults off, so a league that never opts in scores
 * exactly as it did.
 */
import { fieldAt, spreadOf } from "./jsonRead";
import { fmtTenths } from "./numberFormats";
import { BONUS_STAT_KEYS, STAT_BY_KEY } from "./statCatalog";
import { DEFAULT_POINTS_WEIGHTS, categoryValue, comparableValue, isH2HFormat, isLowerBetter, isPointsFormat, isZeroZero, sameCategoryValue, scoringContext, type ScoringContext, type StatLine } from "./scoringFormats";

// ── Options as they stood ───────────────────────────────────────────────────

/**
 * The scoring options a finished day keeps. A stored week never moved when a setting changed, but a season
 * read sums the ledger live and a re-score reads the settings as they are now, so a new option on its own would reach
 * back over days already played. These options are dated instead: updateLeagueSettings notes the value a change replaced
 * and the day it stopped (settings.ruleHistory, engine-written), and a read of a past day or a finished week sees the
 * value that stood then (settingsOn). `off` is the value a league that never touched the option reads.
 */
const GAMES_MINIMUM = { key: "gamesMinimum", section: "rules", field: "gamesMinimum", off: 0 } as const;
const MIN_GAME_POINTS = { key: "minGamePoints", section: "scoring", field: "minGamePoints", off: null } as const;
const ZERO_ZERO = { key: "zeroZero", section: "scoring", field: "zeroZero", off: "count" } as const;
const MATCHUP_TIEBREAKERS = { key: "matchupTiebreakers", section: "scoring", field: "matchupTiebreakers", off: null } as const;
const PLAYOFF_TIEBREAKERS = { key: "playoffTiebreakers", section: "playoffs", field: "tiebreakers", off: null } as const;
const DATED_OPTIONS = [GAMES_MINIMUM, MIN_GAME_POINTS, ZERO_ZERO, MATCHUP_TIEBREAKERS, PLAYOFF_TIEBREAKERS] as const;

type DatedOption = (typeof DATED_OPTIONS)[number];
/** One value an option held: it stood on every day before `until`, back to the entry before it. */
export interface RuleHistoryEntry { until: string; value: unknown }

/** An option's value; an empty list is no list, the off a league that never set one reads. */
const datedValue = (settings: unknown, o: DatedOption): unknown => {
  const v = fieldAt(settings, o.section, o.field);
  return Array.isArray(v) && !v.length ? o.off : v ?? o.off;
};
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** `after`, with a note for each dated option that changed from `before`. `day` is the ET day of the save. Pure. */
export function withRuleHistory<T>(before: unknown, after: T, day: string): T {
  const had = fieldAt(after, "ruleHistory");
  let history = had;
  for (const o of DATED_OPTIONS) {
    const was = datedValue(before, o);
    if (sameValue(was, datedValue(after, o))) continue;
    const noted = fieldAt(history, o.key);
    const list: RuleHistoryEntry[] = Array.isArray(noted) ? noted : [];
    // A second change the same day: the days before today held the first value, which is already noted.
    if (list.some((e) => e.until === day)) continue;
    history = { ...spreadOf(history), [o.key]: [...list, { until: day, value: was }].sort((a, b) => a.until.localeCompare(b.until)) };
  }
  return history === had ? after : { ...after, ruleHistory: history };
}

/** The settings with each dated option as it stood on `day`. With no history, the same object, so the common case costs nothing. */
export function settingsOn<T>(settings: T, day: string): T {
  const history = fieldAt(settings, "ruleHistory");
  if (!history) return settings;
  let out: unknown = settings;
  for (const o of DATED_OPTIONS) {
    const list = fieldAt(history, o.key);
    const held = Array.isArray(list) ? (list as RuleHistoryEntry[]).find((e) => day < e.until) : undefined;
    if (held) out = { ...spreadOf(out), [o.section]: { ...spreadOf(fieldAt(out, o.section)), [o.field]: held.value } };
  }
  return out as T;
}

/** Whether an option has any value on record other than off, today or in its history: a read has to carry it either way. */
const everSet = (settings: unknown, o: DatedOption): boolean => {
  if (!sameValue(datedValue(settings, o), o.off)) return true;
  const list = fieldAt(settings, "ruleHistory", o.key);
  return Array.isArray(list) && (list as RuleHistoryEntry[]).some((e) => !sameValue(e.value, o.off));
};

// ── League median game ──────────────────────────────────────────────────────

export type MedianMode = "total" | "each";
/** The Median Game Counts As options, one wording for the select, the Rules tab and the assistant (W087 SC7). */
export const MEDIAN_MODE_LABELS: Record<MedianMode, string> = { total: "One game for the matchup", each: "One game per category" };
export type Outcome = "w" | "l" | "t";

/** settings.scoring.medianGame: each week every team also plays the league median. Off by default. */
export function medianGameOn(settings: unknown): boolean {
  const f = String(fieldAt(settings, "scoring", "format") ?? "");
  return fieldAt(settings, "scoring", "medianGame") === true && (f === "h2h_points" || f === "h2h_categories");
}

/**
 * How a category week against the median counts: one win, loss or tie for the week ("total"), or one
 * per category ("each"). Unset, it follows the league's head-to-head record mode.
 */
export function medianModeOf(settings: unknown): MedianMode {
  const m = fieldAt(settings, "scoring", "medianMode");
  if (m === "total" || m === "each") return m;
  return fieldAt(settings, "scoring", "h2hMode") === "most_categories" ? "total" : "each";
}

/**
 * The median of a list: the middle value, or the mean of the two middle values. Null for an empty list. NaN is
 * skipped; Infinity (a category's best ratio, categoryValue) counts as the highest value.
 */
export function medianOf(values: number[]): number | null {
  const v = values.filter((x) => typeof x === "number" && !Number.isNaN(x)).sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * The median a team's category value is measured against (NF-4). medianOf's mean of the two middle values, except where
 * exactly one of them is a best ratio (Infinity): the mean would be Infinity too, and a team with the best ratio would
 * tie it. The median sits between the two, so this is the largest finite number, which the best ratio beats and every
 * finite value loses to (the smallest when the infinite middle is the low one). Two infinite middles stay Infinity.
 */
function medianToBeat(values: number[]): number | null {
  const v = values.filter((x) => typeof x === "number" && !Number.isNaN(x)).sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
  if (v.length % 2 === 0 && v.length) {
    const lo = v[v.length / 2 - 1], hi = v[v.length / 2];
    if (hi === Infinity && Number.isFinite(lo)) return Number.MAX_VALUE;
    if (lo === -Infinity && Number.isFinite(hi)) return -Number.MAX_VALUE;
  }
  return medianOf(v);
}

const outcomeOf = (rawMine: number | null, rawMedian: number | null, lower: boolean): Outcome => {
  const mine = comparableValue(rawMine), median = comparableValue(rawMedian);
  if (mine == null && median == null) return "t";
  if (mine == null) return "l";
  if (median == null) return "w";
  if (sameCategoryValue(mine, median)) return "t";
  return (lower ? mine < median : mine > median) ? "w" : "l";
};

export interface PointsMedianSide { kind: "points"; points: number; median: number; outcome: Outcome; /** A 0-0 game against the median, in a league that does not count those. */ notCounted?: true }

/** Points week: a team beats the median when its points are above the median of every team's points. */
export function pointsVsMedian(points: Map<string, number>, opts?: { skipZeroZero?: boolean }): { median: number; sides: Map<string, PointsMedianSide> } {
  const median = Math.round((medianOf(Array.from(points.values())) ?? 0) * 100) / 100;
  const sides = new Map<string, PointsMedianSide>();
  for (const [fid, p] of points) sides.set(fid, { kind: "points", points: p, median, outcome: outcomeOf(p, median, false), ...(opts?.skipZeroZero && isZeroZero(p, median) ? { notCounted: true as const } : {}) });
  return { median, sides };
}

export interface CategoryMedianSide {
  kind: "categories";
  wins: number; losses: number; ties: number;
  /** The week as one game against the median: more categories won than lost is a win. */
  outcome: Outcome;
  perCategory: { cat: string; value: number | null; median: number | null; outcome: Outcome; /** A 0-0 category against the median, not counted. */ notCounted?: true }[];
  /** Every category was 0-0 against the median, in a league that does not count those. */
  notCounted?: true;
}

/**
 * Category week: each category's median across every team, and each team's result against it.
 * A category a team is voided in (under the innings minimum) reads null and loses.
 */
export function categoriesVsMedian(
  totals: Map<string, StatLine>,
  categories: string[],
  ctx?: ScoringContext | null,
  voided?: Map<string, readonly string[] | undefined>,
  opts?: { skipZeroZero?: boolean },
): { medians: Record<string, number | null>; sides: Map<string, CategoryMedianSide> } {
  const valueOf = (fid: string, cat: string): number | null => (voided?.get(fid)?.includes(cat) ? null : categoryValue(cat, totals.get(fid) ?? {}, ctx));
  const medians: Record<string, number | null> = {};
  const toBeat: Record<string, number | null> = {};
  for (const cat of categories) {
    const vals = Array.from(totals.keys()).map((fid) => valueOf(fid, cat)).filter((x): x is number => x != null);
    medians[cat] = medianOf(vals);
    toBeat[cat] = medianToBeat(vals);
  }
  const sides = new Map<string, CategoryMedianSide>();
  for (const fid of totals.keys()) {
    const perCategory: CategoryMedianSide["perCategory"] = categories.map((cat) => {
      const value = valueOf(fid, cat);
      const outcome = outcomeOf(value, toBeat[cat], isLowerBetter(cat, ctx));
      return { cat, value, median: medians[cat], outcome, ...(opts?.skipZeroZero && outcome === "t" && isZeroZero(value, medians[cat]) ? { notCounted: true as const } : {}) };
    });
    const wins = perCategory.filter((c) => c.outcome === "w").length;
    const losses = perCategory.filter((c) => c.outcome === "l").length;
    const ties = perCategory.length - wins - losses - perCategory.filter((c) => c.notCounted).length;
    sides.set(fid, { kind: "categories", wins, losses, ties, outcome: wins > losses ? "w" : losses > wins ? "l" : "t", perCategory, ...(opts?.skipZeroZero && !wins && !losses && !ties ? { notCounted: true as const } : {}) });
  }
  return { medians, sides };
}

/** One stored median side as the W-L-T it adds to the standings, per the league's median mode. */
export function medianRecord(side: unknown, mode: MedianMode): { w: number; l: number; t: number } {
  if (!side || fieldAt(side, "notCounted")) return { w: 0, l: 0, t: 0 };
  if (fieldAt(side, "kind") === "categories" && mode === "each") return { w: Number(fieldAt(side, "wins") ?? 0), l: Number(fieldAt(side, "losses") ?? 0), t: Number(fieldAt(side, "ties") ?? 0) };
  const o = fieldAt(side, "outcome");
  return { w: o === "w" ? 1 : 0, l: o === "l" ? 1 : 0, t: o === "t" ? 1 : 0 };
}

// ── Count 0-0 results ───────────────────────────────────────────────────────

/** settings.scoring.zeroZero: a 0-0 category or matchup counts as a tie, as it always has, or does not count at all. */
export type ZeroZero = "count" | "skip";
export const ZERO_ZERO_MODES: readonly ZeroZero[] = ["count", "skip"];
export const ZERO_ZERO_LABELS: Record<ZeroZero, string> = { count: "Count as a tie", skip: "Do not count" };

/** How the league counts a 0-0 result. Only a head-to-head record has one to count. */
export function zeroZeroOf(settings: unknown): ZeroZero {
  return fieldAt(settings, "scoring", "zeroZero") === "skip" && isH2HFormat(fieldAt(settings, "scoring", "format") as string | null | undefined) ? "skip" : "count";
}

export function validateZeroZero(v: unknown): string | null {
  return v == null || (ZERO_ZERO_MODES as readonly unknown[]).includes(v) ? null : `Count 0-0 Results must be ${ZERO_ZERO_LABELS.count.toLowerCase()} or ${ZERO_ZERO_LABELS.skip.toLowerCase()}.`;
}

/**
 * The 0-0 marks on a finished category or points week's stored result (a regular-season game only: a playoff game has to
 * send a team on, so it stays a tie for the tie-breakers). `zeroZero` is how many categories went uncounted; `notCounted`
 * means the matchup itself was 0-0 and adds nothing to any record.
 */
export function zeroZeroMarks(r: { kind: string; a?: number; b?: number; wins?: number; losses?: number; ties?: number; perCategory?: { notCounted?: true }[] }, playoff: boolean): { zeroZero?: number; notCounted?: true } {
  const n = (r.perCategory ?? []).filter((c) => c.notCounted).length;
  const empty = r.kind === "h2h_points" ? isZeroZero(r.a, r.b) : n > 0 && !r.wins && !r.losses && !r.ties;
  return { ...(n ? { zeroZero: n } : {}), ...(empty && !playoff ? { notCounted: true as const } : {}) };
}

// ── Excluded games and dates ────────────────────────────────────────────────

/**
 * What scoring leaves out of the shared ledger: a league's excluded dates and games, and with `asOf` (an ISO instant)
 * every ledger row written after it. A closed season reads the ledger as it stood at the close (O11), so a late stat
 * correction never moves its standings; resolveExcludeGames never sets it.
 */
export interface GameExclusion {
  dates: string[]; gamePks: number[]; asOf?: string | null; /** What the read also works out game by game (scoringRead); absent in a league with none of it on. */ perGame?: PerGameRead | null;
  /** SC3: leave out MLB postseason games (leagueScoringRead). A league of the season never scores them; a postseason league does. */
  regularSeason?: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** settings.scoring.excludeGames as a clean pair of lists. Empty when unset. */
export function resolveExcludeGames(settings: unknown): GameExclusion {
  const v = fieldAt(settings, "scoring", "excludeGames");
  const listedDates = fieldAt(v, "dates"), listedGames = fieldAt(v, "gamePks");
  const dates = Array.isArray(listedDates) ? Array.from(new Set(listedDates.map(String).filter((d: string) => ISO.test(d)))).sort() : [];
  const gamePks = Array.isArray(listedGames) ? Array.from(new Set(listedGames.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))).sort((a, b) => a - b) : [];
  return { dates, gamePks };
}

export const hasExclusions = (ex: GameExclusion | null | undefined): boolean => !!ex && (ex.dates.length > 0 || ex.gamePks.length > 0);

export function validateExcludeGames(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "scoring.excludeGames must be an object";
  const x = v as { dates?: unknown; gamePks?: unknown };
  if (x.dates != null) {
    if (!Array.isArray(x.dates) || x.dates.length > 200) return "scoring.excludeGames.dates must list up to 200 dates";
    if (x.dates.some((d: unknown) => typeof d !== "string" || !ISO.test(d))) return "scoring.excludeGames.dates must be YYYY-MM-DD dates";
  }
  if (x.gamePks != null) {
    if (!Array.isArray(x.gamePks) || x.gamePks.length > 500) return "scoring.excludeGames.gamePks must list up to 500 games";
    if (x.gamePks.some((n: unknown) => !Number.isInteger(n) || (n as number) <= 0)) return "scoring.excludeGames.gamePks must be MLB game ids";
  }
  return null;
}

/** Dates and games added or removed between two exclusion lists: the weeks covering them need a re-score. */
export function exclusionChanges(before: GameExclusion, after: GameExclusion): GameExclusion {
  const symDiff = <T,>(a: T[], b: T[]) => [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
  return { dates: symDiff(before.dates, after.dates).sort(), gamePks: symDiff(before.gamePks, after.gamePks) };
}

/** A short signature for caches keyed by what scoring leaves out; an as-of read never shares a live read's entry. */
export const exclusionKey = (ex: GameExclusion | null | undefined): string => (hasExclusions(ex) || ex?.asOf || ex?.perGame ? `${ex!.dates.join(",")}|${ex!.gamePks.join(",")}${ex!.asOf ? `|@${ex!.asOf}` : ""}${ex!.perGame ? `|${ex!.perGame.key}` : ""}` : "");

// ── Rules a ledger read works out game by game ──────────────────────────────

/**
 * The line key a read counts a hitter's games under (Games Minimum). The ledger has no hitter games stat, so a read
 * that needs them adds one to each game with a hitting stat. A leading underscore never reads as a stat: no catalog
 * key or custom category starts with one.
 */
export const GAMES_KEY = "_g";

/** A key a per-game read added to a line, not a stat. */
export const isReadKey = (k: string): boolean => k.startsWith("_");

/** A pitcher seat's GAME_FLOOR_KEY (rules.ts seatedLine): the floor worked out on the game's pitching alone, what that seat counts. */
export const GAME_FLOOR_PITCH_KEY = "_floorP";

/** The Minimum Fantasy Points per Game limits: a floor is 0 or under, so it only ever stops a bad game. */
export const MIN_GAME_POINTS_LOWEST = -100;
export const MIN_GAME_POINTS_HIGHEST = 0;

/** The floor under one player's single game in a points league, or null for none. 0 is a floor: no game scores below zero. */
export function minGamePointsOf(settings: unknown): number | null {
  if (!isPointsFormat(fieldAt(settings, "scoring", "format"))) return null;
  const v = fieldAt(settings, "scoring", "minGamePoints");
  return v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
}

export function validateMinGamePoints(v: unknown): string | null {
  if (v == null) return null;
  return typeof v === "number" && Number.isFinite(v) && v >= MIN_GAME_POINTS_LOWEST && v <= MIN_GAME_POINTS_HIGHEST ? null : `Minimum Fantasy Points per Game must be a number from ${MIN_GAME_POINTS_LOWEST} to ${MIN_GAME_POINTS_HIGHEST}, or blank for none.`;
}

/** A league's floor as a read needs it: the floor that stood on each game's day, and what a game scores. */
export interface GameFloor { on(day: string): number | null; weights: Record<string, number>; ctx: ScoringContext }

/** What a league's read works out from each player's single games, on top of the sums every read makes. */
export interface PerGameRead {
  /** Count hitter games into GAMES_KEY. */
  games: boolean;
  /** Lift a game under the league's floor up to it (GAME_FLOOR_KEY). */
  floor?: GameFloor | null;
  /** Separates cached reads under different rules. */
  key: string;
}

/** The whole number a minimum holds; anything else is 0, none. */
export const wholeMinimum = (v: unknown): number => Math.max(0, Math.floor(Number(v ?? 0) || 0));

function gameFloorOf(settings: unknown): GameFloor {
  const byDay = new Map<string, number | null>();
  const on = (day: string) => {
    if (!byDay.has(day)) byDay.set(day, minGamePointsOf(settingsOn(settings, day)));
    return byDay.get(day)!;
  };
  return { on, weights: (fieldAt(settings, "scoring", "weights") ?? DEFAULT_POINTS_WEIGHTS) as Record<string, number>, ctx: scoringContext(settings) };
}

function perGameRead(settings: unknown): PerGameRead | null {
  const points = isPointsFormat(fieldAt(settings, "scoring", "format"));
  const games = !points && everSet(settings, GAMES_MINIMUM);
  const floor = points && everSet(settings, MIN_GAME_POINTS) ? gameFloorOf(settings) : null;
  if (!games && !floor) return null;
  const rule = floor ? `f${JSON.stringify([fieldAt(settings, "scoring", "minGamePoints") ?? null, fieldAt(settings, "ruleHistory", "minGamePoints") ?? null, floor.weights])}` : "g";
  return { games, floor, key: rule };
}

/**
 * What a league's scoring reads from the ledger: its excluded games (resolveExcludeGames), plus anything it works out
 * game by game. A league with none of those options reads exactly what resolveExcludeGames returns.
 */
export function scoringRead(settings: unknown): GameExclusion {
  const ex = resolveExcludeGames(settings);
  const perGame = perGameRead(settings);
  return perGame ? { ...ex, perGame } : ex;
}

/**
 * SC3: what a league's scoring reads, by the league. The stat feed keeps MLB postseason games in the
 * shared ledger for the postseason games (Playoff Draft, October leagues), so a league of the season (every league but
 * a postseason one) leaves them out: a bracket or a Season End that runs into October never scores Wild Card games.
 */
export function leagueScoringRead(league: { settings?: unknown; mode?: string | null } | null | undefined): GameExclusion {
  const ex = scoringRead(league?.settings);
  return league?.mode === "postseason" ? ex : { ...ex, regularSeason: true };
}

/**
 * The per-game floor alone, for a read of a player's own line that has never left a league's excluded games out (the My
 * Team rows, a recap's best pickup, the player card). Undefined with no floor, so such a read stays exactly as it was.
 */
export function floorRead(settings: unknown): GameExclusion | undefined {
  const perGame = perGameRead(settings);
  return perGame?.floor ? { dates: [], gamePks: [], perGame: { ...perGame, games: false } } : undefined;
}

// ── Optimal lineup points ───────────────────────────────────────────────────

/** Optimal lineup points and bench points apply to points formats only; a category league shows neither. */
export function optimalPointsOn(settings: unknown): boolean {
  return isPointsFormat(fieldAt(settings, "scoring", "format"));
}

export interface OptimalSide { actual: number; optimal: number; bench: number }

/** Bench points never read below zero: a lineup can beat the greedy best lineup by a hair. */
export function optimalSide(actual: number, optimal: number): OptimalSide {
  const a = Math.round(actual * 100) / 100;
  const o = Math.round(Math.max(optimal, actual) * 100) / 100;
  return { actual: a, optimal: o, bench: Math.round((o - a) * 100) / 100 };
}

/** The line under a matchup's Optimal and Bench Pts rows, wherever they show. */
export const OPTIMAL_NOTE = "Optimal is the best legal lineup each day from everyone not on the IL or in the minors. Bench points are what that lineup would have added.";

// ── The strip under a matchup's score ───────────────────────────────────────
// Moved from the website's ScoringExtras.tsx so the app prints the same words.

const OUTCOME_WORD: Record<string, string> = { w: "Win", l: "Loss", t: "Tie" };

/** One side's game against the median: "Win, 84.5 to 71.0" or "Win, categories 6-3-1". Null with no side. */
export function medianSideLine(side: unknown): string | null {
  if (!side) return null;
  const word = OUTCOME_WORD[fieldAt(side, "outcome") as string] ?? "Tie";
  if (fieldAt(side, "kind") === "points") return `${word}, ${fmtTenths(Number(fieldAt(side, "points")))} to ${fmtTenths(Number(fieldAt(side, "median")))}`;
  const ties = fieldAt(side, "ties");
  return `${word}, categories ${fieldAt(side, "wins")}-${fieldAt(side, "losses")}${ties ? `-${ties}` : ""}`;
}

/** What a stored result left out of the record (Count 0-0 Results). */
export function zeroZeroLine(result: unknown): string | null {
  if (fieldAt(result, "notCounted")) return "A 0-0 matchup does not count in the standings.";
  const n = Number(fieldAt(result, "zeroZero") ?? 0);
  return n > 0 ? `${n} 0-0 ${n === 1 ? "category" : "categories"} did not count.` : null;
}

/** "A and B": the names of the sides marked, in side order. */
const namesOf = (marks: { a?: unknown; b?: unknown }, aName: string, bName: string | null) => [marks.a ? aName : null, marks.b ? bName : null].filter(Boolean).join(" and ");

/** The note when a staff fell under the weekly innings or starts minimum (the scorer's result.ipMinimum); null when none did. */
export function ipMinimumLine(under: { a?: unknown; b?: unknown } | null | undefined, aName: string, bName: string | null): string | null {
  return under && (under.a || under.b) ? `${namesOf(under, aName, bName)} fell under the weekly innings or starts minimum and lost the pitching rate categories.` : null;
}

/** The note when a lineup fell under the Games Minimum (the scorer's result.gamesMinimum); null when none did. */
export function gamesMinimumLine(under: { a?: unknown; b?: unknown; need?: unknown } | null | undefined, aName: string, bName: string | null): string | null {
  return under && (under.a || under.b) ? `${namesOf(under, aName, bName)} fell under the ${under.need}-game minimum and lost the hitting rate categories.` : null;
}

/** One bonus stat a league scores (BONUS_STAT_KEYS): its points in a points league, or that it is a category. */
export interface BonusStat { key: string; label: string; name: string; points: number | null; category: boolean }

/** The game feats this league scores, in catalog order: points per feat in a points league, categories otherwise. */
export function bonusStatsOf(scoring: unknown): BonusStat[] {
  const points = isPointsFormat(fieldAt(scoring, "format"));
  const listed = fieldAt(scoring, "weights"), categories = fieldAt(scoring, "categories");
  const weights = (points && listed && typeof listed === "object" ? listed : {}) as Record<string, number>;
  const cats = new Set<string>(!points && Array.isArray(categories) ? categories.map(String) : []);
  return Array.from(BONUS_STAT_KEYS).flatMap((key) => {
    const def = STAT_BY_KEY.get(key);
    if (!def) return [];
    const w = Number(weights[key]);
    if (points ? !(Number.isFinite(w) && w !== 0) : !cats.has(key)) return [];
    return [{ key, label: def.short, name: def.name, points: points ? w : null, category: !points }];
  });
}

/** The bonus scoring rule ready to print; null when the league scores no game feat. */
export function bonusRuleText(stats: readonly BonusStat[]): string | null {
  if (!stats.length) return null;
  if (stats.every((s) => s.points != null)) return `Game feats score bonus points: ${stats.map((s) => `${s.name} ${fmtPoints(s.points!)}`).join(", ")}.`;
  return `Game feats count as categories: ${stats.map((s) => s.name).join(", ")}.`;
}

const fmtPoints = (n: number) => `${n > 0 ? "+" : ""}${Number.isInteger(n) ? n : n.toFixed(1)} ${Math.abs(n) === 1 ? "point" : "points"}`;
