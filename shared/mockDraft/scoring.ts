import {
  DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, h2hCategories, isLowerBetter, pointsScore, rotoStandings as ownerRotoStandings,
  statShort, type StatLine,
} from "../hosted/scoringFormats";
import { STAT_BY_KEY } from "../hosted/statCatalog";

/**
 * Mock Draft Machine P1 item 2: the scoring format a baseball mock is
 * projected under. Every number here comes from the baseball scoring owner,
 * shared/hosted/scoringFormats.ts (derivedStat, rotoStandings, h2hCategories,
 * pointsScore); this module only picks which of them a format calls and
 * shapes the result for the recap.
 *
 * A draft with no `config.scoring` is the original standard 5x5 roto room
 * and keeps the original standings path (standings.ts), so every saved
 * draft's projection reads exactly as before.
 *
 * Categories and points weights are limited to stats Frank's rest-of-season
 * lines carry (hitters: R, HR, RBI, SB, AVG plus the AB/H/2B/3B/BB/HBP/K mix;
 * pitchers: IP, K, W, SV, ERA, WHIP plus HLD/QS/L). Net steals and net saves
 * need caught stealing and blown saves, which are not projected, so they are
 * left out rather than shown as plain steals and saves.
 */

export type MockScoringFormat = "roto" | "h2h_cats" | "h2h_points" | "points";

export interface MockScoring {
  format: MockScoringFormat;
  /** Category keys (statCatalog keys: K_P is pitcher strikeouts). Roto and H2H Categories. */
  cats?: string[];
  /** Points per stat, keyed by statCatalog key. H2H Points and Total Points. */
  weights?: Record<string, number>;
}

export const SCORING_FORMATS: { value: MockScoringFormat; label: string; blurb: string }[] = [
  { value: "roto", label: "Roto", blurb: "Season-long category totals, ranked 1 to N in each category." },
  { value: "h2h_cats", label: "H2H Categories", blurb: "Weekly matchups won category by category." },
  { value: "h2h_points", label: "H2H Points", blurb: "Weekly matchups won on total fantasy points." },
  { value: "points", label: "Total Points", blurb: "Season-long fantasy points, highest total wins." },
];

export const MOCK_HITTING_CATS = ["R", "HR", "RBI", "SB", "AVG", "OBP", "SLG", "OPS", "H", "TB", "XBH", "BB"] as const;
export const MOCK_PITCHING_CATS = ["W", "SV", "K_P", "ERA", "WHIP", "QS", "SVHD", "HLD", "K9", "IP", "L"] as const;
export const MOCK_POINTS_HITTING = ["AB", "H", "1B", "2B", "3B", "HR", "R", "RBI", "BB", "HBP", "SB", "K_B", "TB"] as const;
export const MOCK_POINTS_PITCHING = ["IP", "K_P", "W", "L", "SV", "HLD", "QS", "ER", "H_P", "BB_P"] as const;

const CAT_KEYS = new Set<string>([...MOCK_HITTING_CATS, ...MOCK_PITCHING_CATS]);
const POINT_KEYS = new Set<string>([...MOCK_POINTS_HITTING, ...MOCK_POINTS_PITCHING]);
export const MAX_MOCK_CATS = 20;
export const MAX_POINT_WEIGHT = 100;

/** The standard 5x5 list in catalog keys (the owner's default). */
export const STANDARD_5X5: readonly string[] = DEFAULT_ROTO_CATS;

/** The owner's default points weights, restricted to the stats a mock projects. */
export const DEFAULT_MOCK_WEIGHTS: Record<string, number> = Object.fromEntries(
  Object.entries(DEFAULT_POINTS_WEIGHTS).filter(([k]) => POINT_KEYS.has(k)),
);

export const isCategoryFormat = (f: MockScoringFormat) => f === "roto" || f === "h2h_cats";

/** Header text for a stat key ("K_P" -> "K", "SVHD" -> "SV+HLD"). */
export function statLabel(key: string): string {
  return statShort(key);
}

/** Full name for a stat key, for tooltips and the weights editor. */
export function statName(key: string): string {
  return STAT_BY_KEY.get(key)?.name ?? key;
}

/** Is this the original room (standard 5x5 roto)? Those drafts store no scoring. */
export function isStandardScoring(s: MockScoring | null | undefined): boolean {
  if (!s) return true;
  if (s.format !== "roto") return false;
  const cats = s.cats ?? [];
  return cats.length === STANDARD_5X5.length && STANDARD_5X5.every((c) => cats.includes(c));
}

/**
 * A scoring object from anywhere (saved config, URL, preset) checked and
 * cleaned: known format, known category keys (deduped, 1..20, order kept),
 * known weight keys with finite values within +-100 (zeros dropped). Null
 * when it cannot describe a room. Standard 5x5 roto also returns null: the
 * original room stores no scoring.
 */
export function normalizeScoring(raw: unknown): MockScoring | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const format = r.format;
  if (!SCORING_FORMATS.some((f) => f.value === format)) return null;
  const f = format as MockScoringFormat;
  if (isCategoryFormat(f)) {
    const cats: string[] = [];
    for (const c of Array.isArray(r.cats) ? r.cats : []) {
      if (typeof c === "string" && CAT_KEYS.has(c) && !cats.includes(c)) cats.push(c);
    }
    if (cats.length === 0 || cats.length > MAX_MOCK_CATS) return null;
    const out: MockScoring = { format: f, cats };
    return isStandardScoring(out) ? null : out;
  }
  const weights: Record<string, number> = {};
  const w = r.weights && typeof r.weights === "object" ? (r.weights as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(w)) {
    const n = typeof v === "number" ? v : Number(v);
    if (!POINT_KEYS.has(k) || !Number.isFinite(n) || n === 0 || Math.abs(n) > MAX_POINT_WEIGHT) continue;
    weights[k] = Math.round(n * 100) / 100;
  }
  if (Object.keys(weights).length === 0) return null;
  return { format: f, weights };
}

// ---------------------------------------------------------------------------
// Projected standings under a format

export interface TeamLedger {
  teamIndex: number;
  /** The roster's summed projected line in ledger keys (AB, H, OUTS, K_P, ...). */
  line: StatLine;
  missing: number;
  total: number;
}

export interface FormatStanding {
  teamIndex: number;
  /** 1 = projected first. */
  rank: number;
  /** Roto points (roto), category wins per matchup (h2h_cats), or projected fantasy points (points formats). */
  points: number;
  /** Category values (category formats). */
  totals: Record<string, number | null>;
  /** Roto points per category (category formats). */
  catPoints: Record<string, number>;
  /** 1 = best in the room, per category (category formats). */
  catRanks?: Record<string, number>;
  /** Share of head-to-head matchups (categories or points) won against the rest of the room, 0..1. H2H formats. */
  winRate?: number;
  missing: number;
  total: number;
}

export interface FormatCategory {
  key: string; label: string; side: "hitting" | "pitching"; lowerIsBetter: boolean; digits: number;
  /** A ratio (AVG, ERA, K/9): totals are rates, not sums. */
  rate: boolean;
}

/** Category descriptors for the recap table. */
export function formatCategories(scoring: MockScoring): FormatCategory[] {
  return (scoring.cats ?? []).map((key) => {
    const def = STAT_BY_KEY.get(key);
    const digits = def?.format === "rate3" ? 3 : def?.format === "rate2" ? 2 : def?.format === "ip" ? 1 : 0;
    const rate = def?.format === "rate3" || def?.format === "rate2";
    return { key, label: statLabel(key), side: def?.pitcher ? "pitching" : "hitting", lowerIsBetter: isLowerBetter(key), digits, rate };
  });
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Head-to-head win share: each team against every other team, one
 * season-long "matchup" each, scored by the owner (h2hCategories counts
 * category wins; ties count half). The expected weekly result against an
 * average opponent.
 */
function h2hCatWinRates(teams: TeamLedger[], cats: string[]): number[] {
  return winRatesFromPairs(teams.length, cats, h2hCatPairs(teams, cats));
}

/** One matchup's score for team `a`: category wins plus half the ties. */
function h2hCatScore(a: StatLine, b: StatLine, cats: string[]): number {
  const m = h2hCategories(a, b, cats);
  return m.wins + m.ties / 2;
}

/** pairs[i][j]: team i's score against team j (the diagonal is unused). */
function h2hCatPairs(teams: TeamLedger[], cats: string[]): number[][] {
  return teams.map((a, i) => teams.map((b, j) => (i === j ? 0 : h2hCatScore(a.line, b.line, cats))));
}

function winRatesFromPairs(n: number, cats: string[], pair: number[][] | ((i: number, j: number) => number)): number[] {
  const at = typeof pair === "function" ? pair : (i: number, j: number) => pair[i][j];
  return Array.from({ length: n }, (_, i) => {
    if (n < 2) return 0;
    let won = 0, played = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      won += at(i, j);
      played += cats.length;
    }
    return played > 0 ? r3(won / played) : 0;
  });
}

function h2hPointsWinRates(points: number[]): number[] {
  return points.map((p, i) => {
    if (points.length < 2) return 0;
    let won = 0;
    points.forEach((q, j) => { if (i !== j) won += p > q ? 1 : p === q ? 0.5 : 0; });
    return r3(won / (points.length - 1));
  });
}

function rankBy<T extends { teamIndex: number; rank: number }>(rows: T[], key: (r: T) => number): T[] {
  const order = [...rows].sort((a, b) => key(b) - key(a) || a.teamIndex - b.teamIndex);
  order.forEach((r, i) => { r.rank = i + 1; });
  return order;
}

/** Projected standings for a room under a scoring format. Pure. */
export function formatStandings(teams: TeamLedger[], scoring: MockScoring): FormatStanding[] {
  return standingsWith(teams, scoring, (cats) => h2hCatWinRates(teams, cats));
}

/** A room's standings inputs kept for many one-team changes (the room's Pick
 *  Impact asks once per candidate). */
export interface FormatStandingsBase {
  teams: TeamLedger[];
  scoring: MockScoring;
  /** H2H Categories: every pair's matchup score, computed once. */
  pairs: number[][] | null;
}

export function formatStandingsBase(teams: TeamLedger[], scoring: MockScoring): FormatStandingsBase {
  const pairs = scoring.format === "h2h_cats" ? h2hCatPairs(teams, scoring.cats ?? [...STANDARD_5X5]) : null;
  return { teams, scoring, pairs };
}

/**
 * formatStandings with team `changed` on `line` and every other team as in
 * `base`. Same result as formatStandings over the new lines; H2H Categories
 * re-scores only the changed team's matchups (team j's score against it is
 * the categories it did not win: cats - its score).
 */
export function formatStandingsAfter(base: FormatStandingsBase, changed: number, line: StatLine): FormatStanding[] {
  const teams = base.teams.map((t, k) => (k === changed ? { ...t, line } : t));
  const pairs = base.pairs;
  if (!pairs) return formatStandings(teams, base.scoring);
  return standingsWith(teams, base.scoring, (cats) => {
    const mine = teams.map((t, j) => (j === changed ? 0 : h2hCatScore(line, t.line, cats)));
    return winRatesFromPairs(teams.length, cats, (i, j) =>
      i === changed ? mine[j] : j === changed ? cats.length - mine[i] : pairs[i][j]);
  });
}

function standingsWith(teams: TeamLedger[], scoring: MockScoring, catWinRates: (cats: string[]) => number[]): FormatStanding[] {
  if (!isCategoryFormat(scoring.format)) {
    const weights = scoring.weights ?? DEFAULT_MOCK_WEIGHTS;
    const pts = teams.map((t) => pointsScore(t.line, weights));
    const win = scoring.format === "h2h_points" ? h2hPointsWinRates(pts) : null;
    const rows: FormatStanding[] = teams.map((t, i) => ({
      teamIndex: t.teamIndex, rank: 0, points: pts[i], totals: {}, catPoints: {},
      ...(win ? { winRate: win[i] } : {}),
      missing: t.missing, total: t.total,
    }));
    return rankBy(rows, (r) => r.points);
  }

  const cats = scoring.cats ?? [...STANDARD_5X5];
  const roto = ownerRotoStandings(teams.map((t) => ({ franchiseId: String(t.teamIndex), totals: t.line })), cats);
  const rows: FormatStanding[] = teams.map((t) => ({
    teamIndex: t.teamIndex, rank: 0, points: 0, totals: {}, catPoints: {}, catRanks: {}, missing: t.missing, total: t.total,
  }));
  const byId = new Map(rows.map((r) => [String(r.teamIndex), r]));
  for (const cat of cats) {
    const lines = roto.categories[cat] ?? [];
    lines.forEach((l) => {
      const row = byId.get(l.franchiseId)!;
      row.totals[cat] = l.value;
      row.catPoints[cat] = l.points;
      // Rank = 1 + teams with strictly more roto points here (ties share).
      row.catRanks![cat] = 1 + lines.filter((o) => o.points > l.points).length;
    });
  }
  for (const t of roto.totals) byId.get(t.franchiseId)!.points = t.points;
  if (scoring.format === "roto") return rankBy(rows, (r) => r.points);

  const win = catWinRates(cats);
  rows.forEach((r, i) => { r.winRate = win[i]; });
  return rankBy(rows, (r) => (r.winRate ?? 0) * 1000 + r.points / 1000);
}

/** A hosted format as the mock's (connectionImport's roto_5x5 is any roto). */
const MOCK_FORMAT_OF_HOSTED: Record<string, MockScoringFormat> = { roto_5x5: "roto", h2h_categories: "h2h_cats", h2h_points: "h2h_points", points: "points" };

/**
 * A league's scoring in hosted keys (shared/hosted/connectionImport.ts connectionScoring) as a mock's: its format, the
 * categories or points per stat a mock can project, and the ones it cannot (`dropped`, catalog keys: Frank does not
 * project doubles, so "2B" is dropped). `scoring` is null for standard 5x5 roto (the original room) and when nothing
 * the league scores is projectable; `standard` tells those apart.
 */
export function mockScoringFromHosted(h: { format: string; cats: readonly string[]; weights: Readonly<Record<string, number>> }): { scoring: MockScoring | null; standard: boolean; dropped: string[] } {
  const format = MOCK_FORMAT_OF_HOSTED[h.format] ?? "h2h_cats";
  if (isCategoryFormat(format)) {
    const dropped = h.cats.filter((c) => !CAT_KEYS.has(c));
    const scoring = normalizeScoring({ format, cats: h.cats.filter((c) => CAT_KEYS.has(c)) });
    return { scoring, standard: !scoring && format === "roto" && h.cats.length > 0 && dropped.length === 0, dropped };
  }
  const dropped = Object.keys(h.weights).filter((k) => !POINT_KEYS.has(k));
  return { scoring: normalizeScoring({ format, weights: h.weights }), standard: false, dropped };
}
