/**
 * Divisions, tie-breakers, H2H record modes and playoff seeding (dynasty
 * build plan 2.6). Pure module shared by the season engine, the playoff
 * engine and the settings screens.
 */
import { isPointsFormat } from "./scoringFormats";
import { playoffsAllowed } from "./playoffEligibility";
import { MAX_PERIODS } from "./scoringPeriods";
import { fieldAt, spreadOf } from "./jsonRead";

/**
 * Divisions, division weeks and tie-breakers feed only head-to-head standings (seasonEngine h2hStandings); roto,
 * points and guillotine leagues rank otherwise (W010). The bracket's format rule: a league with no saved format
 * scores as head-to-head.
 */
export const h2hStandingsApply = (format: string | null | undefined): boolean => playoffsAllowed(format);

// ── Divisions ───────────────────────────────────────────────────────────────

export interface DivisionsConfig {
  names: string[];
  /** franchiseId -> index into names. Unassigned teams sit in no division. */
  assignments: Record<string, number>;
}

export function resolveDivisions(settings: unknown): DivisionsConfig | null {
  const d = fieldAt(settings, "divisions");
  const names = fieldAt(d, "names");
  if (!d || !Array.isArray(names) || names.length < 2) return null;
  return { names: (names as unknown[]).map((n) => String(n)), assignments: { ...spreadOf(fieldAt(d, "assignments")) } as Record<string, number> };
}

/** The longest a division name may be. */
export const DIVISION_NAME_MAX = 30;
/** The names a new league's divisions start with, in order (the wizard's Divisions count deals them out). */
export const DEFAULT_DIVISION_NAMES = ["East", "West", "Central", "North", "South", "Pacific", "Atlantic", "Mountain"] as const;

export function validateDivisions(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object") return "divisions must be an object";
  const { names, assignments } = v as { names?: unknown; assignments?: unknown };
  if (names != null) {
    if (!Array.isArray(names) || names.length > 16) return "divisions.names must list up to 16 names";
    if (names.length === 1) return "a league needs two or more divisions, or none";
    if ((names as unknown[]).some((n) => typeof n !== "string" || !n.trim() || n.length > DIVISION_NAME_MAX)) return "division names must be short text";
    // W047: " East " and "east" are the same division name.
    const seen = (names as string[]).map((n) => n.trim().toLowerCase());
    if (new Set(seen).size !== seen.length) return "each division needs its own name";
  }
  if (assignments != null) {
    if (typeof assignments !== "object") return "divisions.assignments must map teams to divisions";
    const n = Array.isArray(names) ? names.length : 16;
    for (const [k, idx] of Object.entries(assignments as Record<string, unknown>)) if (!Number.isInteger(idx) || (idx as number) < 0 || (idx as number) >= n) return `bad division for ${k}`;
  }
  return null;
}

/**
 * The divisions section as saved: each name trimmed, everything else as sent. A validator does not rewrite values,
 * so the one settings write path (updateLeagueSettings, used by the create route and the Settings save) calls this.
 */
export function tidyDivisions<T>(v: T): T {
  const d = v as { names?: unknown } | null | undefined;
  return d && Array.isArray(d.names) ? ({ ...d, names: d.names.map((n: unknown) => (typeof n === "string" ? n.trim() : n)) } as T) : v;
}

/**
 * Division assignments after the teams change: a team that is gone leaves its division, and each team
 * without one joins the division with the fewest teams (the first such division on a tie), in the order given. Pure.
 */
export function reseatDivisions(divisions: DivisionsConfig, franchiseIds: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const sizes = divisions.names.map(() => 0);
  for (const id of franchiseIds) {
    const i = divisions.assignments[id];
    if (Number.isInteger(i) && i >= 0 && i < sizes.length) { out[id] = i; sizes[i]++; }
  }
  for (const id of franchiseIds) {
    if (id in out) continue;
    const i = sizes.indexOf(Math.min(...sizes));
    out[id] = i;
    sizes[i]++;
  }
  return out;
}

/** More divisions than teams, or null. Pure. */
export function divisionsOverTeamsProblem(divisions: number, teamCount: number): string | null {
  return divisions > teamCount ? `There are more divisions than teams. Use ${teamCount} divisions or fewer.` : null;
}

export function divisionOf(divisions: DivisionsConfig | null, franchiseId: string): number | null {
  if (!divisions) return null;
  const i = divisions.assignments[franchiseId];
  return Number.isInteger(i) ? i : null;
}

/** The name of a team's division; null with no divisions or no assignment. */
export function divisionNameOf(divisions: DivisionsConfig | null, franchiseId: string): string | null {
  const i = divisionOf(divisions, franchiseId);
  return i == null ? null : divisions?.names[i] ?? null;
}

// ── H2H record modes ────────────────────────────────────────────────────────

export const H2H_MODES = ["each_category", "most_categories"] as const;
export type H2HMode = typeof H2H_MODES[number];
export const H2H_MODE_LABELS: Record<H2HMode, string> = { each_category: "Each category is a game", most_categories: "Most categories wins the week" };

export function h2hModeOf(settings: unknown): H2HMode {
  const m = fieldAt(settings, "scoring", "h2hMode");
  return (H2H_MODES as readonly unknown[]).includes(m) ? (m as H2HMode) : "each_category";
}

/** The five scoring formats a season league plays, by the names the My Leagues deck uses (the app, Nov 6 2026). */
export const SCORING_STYLES = ["h2h_each_category", "h2h_one_win", "h2h_points", "season_points", "rotisserie"] as const;
export type ScoringStyle = typeof SCORING_STYLES[number];
export const SCORING_STYLE_LABELS: Record<ScoringStyle, string> = {
  h2h_each_category: "H2H Each Category", h2h_one_win: "H2H One Win", h2h_points: "H2H Points", season_points: "Season Points", rotisserie: "Rotisserie",
};

/** A league's scoring format among the five; null when its settings name none (a fun format, an unset league). */
export function scoringStyleOf(settings: unknown): ScoringStyle | null {
  switch (fieldAt(settings, "scoring", "format")) {
    case "h2h_categories": return h2hModeOf(settings) === "most_categories" ? "h2h_one_win" : "h2h_each_category";
    case "h2h_points": return "h2h_points";
    case "points": return "season_points";
    case "roto_5x5": return "rotisserie";
    default: return null;
  }
}

/**
 * The week rule a host's scoring label names, or null when the label does not say. Fantrax's SINGLE_WIN and Yahoo's
 * "headone" score the week as one result; MULTI_WIN and Yahoo's "head" make every category a game.
 */
export function h2hModeOfHostLabel(label: string | null | undefined): H2HMode | null {
  const st = String(label ?? "").toUpperCase();
  if (/SINGLE_WIN|MOST|ONE[_ ]WIN/.test(st) || st === "HEADONE") return "most_categories";
  if (/MULTI_WIN|EACH/.test(st) || st === "HEAD") return "each_category";
  return null;
}

// ── Tie-breakers ────────────────────────────────────────────────────────────

export const TIEBREAKERS = ["h2h", "points_for", "division", "category_wins", "draft_position"] as const;
export type Tiebreaker = typeof TIEBREAKERS[number];
export const TIEBREAKER_LABELS: Record<Tiebreaker, string> = {
  h2h: "Head-to-head results",
  points_for: "Points scored",
  division: "Division record",
  category_wins: "Total category wins",
  draft_position: "Reverse draft position",
};
export const DEFAULT_TIEBREAKERS: Tiebreaker[] = ["h2h", "points_for", "division"];

/**
 * A settings.tiebreakers value as its list. Leagues saved before the Sep 28 2026 fix hold the list as
 * {"0": ..., "1": ...} (SCV College Dynasty League does): that shape reads in key order. Anything else that is not a
 * list comes back as given, for validateTiebreakers to refuse.
 */
export function tiebreakerList(v: unknown): unknown {
  if (Array.isArray(v) || v == null || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (!keys.length || !keys.every((k) => /^\d+$/.test(k))) return v;
  return keys.sort((a, b) => Number(a) - Number(b)).map((k) => o[k]);
}

export function resolveTiebreakers(settings: unknown): Tiebreaker[] {
  const t = tiebreakerList(fieldAt(settings, "tiebreakers"));
  const raw: unknown[] = Array.isArray(t) ? t : [];
  const list = raw.filter((x): x is Tiebreaker => (TIEBREAKERS as readonly unknown[]).includes(x));
  const out: Tiebreaker[] = [];
  for (const x of [...list, ...DEFAULT_TIEBREAKERS]) if (!out.includes(x)) out.push(x);
  return out;
}

/** The tie-breakers that can split teams: division record only with two or more divisions (W010). */
export const tiebreakersInPlay = (list: readonly Tiebreaker[], divisions: number): Tiebreaker[] => list.filter((k) => k !== "division" || divisions >= 2);
/** A saved league's three tie-breakers as League Settings shows them: the ones in play for its divisions (W010). */
export const tiebreakersShown = (settings: unknown): Tiebreaker[] => tiebreakersInPlay(resolveTiebreakers(settings).slice(0, 3), resolveDivisions(settings)?.names.length ?? 0);
/**
 * The choices for tie-breaker `slot`: anything not picked in another slot. Total category wins is offered only where
 * already picked: in a category league it is the same count as category wins (seasonEngine adds the same number to
 * both), and in a points league it is always 0. With `opts.divisions` given, division record is offered only with two
 * or more divisions, or where this slot already holds it (W010).
 */
export const tiebreakerChoices = (picked: readonly string[], slot: number, opts: { divisions?: number } = {}): Tiebreaker[] =>
  TIEBREAKERS.filter((k) => k === picked[slot] || (!picked.includes(k) && k !== "category_wins" && (k !== "division" || opts.divisions == null || opts.divisions >= 2)));
/** The first three after `key` goes in `slot`; never a repeat, the rest in the default order. */
export const withTiebreaker = (picked: readonly string[], slot: number, key: string): Tiebreaker[] => {
  const n = [...picked];
  n[slot] = key;
  return resolveTiebreakers({ tiebreakers: n }).slice(0, 3);
};
/** What a new league saves: null when the order is the default one. */
export function tiebreakersToSave(picked: readonly string[] | null | undefined): Tiebreaker[] | null {
  const r = resolveTiebreakers({ tiebreakers: picked ?? [] }).slice(0, 3);
  return r.every((k, i) => k === DEFAULT_TIEBREAKERS[i]) ? null : r;
}
/**
 * A tie-breaker's name for the league's format: points scored is category wins in a category league, and so is the old
 * total category wins (the engine adds the same number to both), so a league that saved either sees one name (W087 SE12).
 */
export const tiebreakerLabel = (k: Tiebreaker, format?: string | null): string => ((k === "points_for" || k === "category_wins") && !isPointsFormat(format) ? "Category wins" : TIEBREAKER_LABELS[k]);
/** The order as one phrase: "Category wins, then head-to-head results, then division record". Unknown keys print as given. */
export const tiebreakerOrder = (list: readonly string[], format?: string | null): string => list.map((k, i) => {
  const l = (TIEBREAKERS as readonly string[]).includes(k) ? tiebreakerLabel(k as Tiebreaker, format) : k;
  return i ? l.charAt(0).toLowerCase() + l.slice(1) : l;
}).join(", then ");
/**
 * True once the standings rank anyone: some team has a win, loss or tie, or has
 * scored. Before that a head-to-head or points league's list is only its seat order (an imported league's draft
 * order, last year's worst first), and a place read off it told the champion he was 12th of 12 before a game was
 * played. A roto league is not covered: its teams tie every category from the start and already hold points.
 */
export function standingsStarted(rows: readonly object[]): boolean {
  return rows.some((r) => ["w", "l", "t", "points", "pointsFor", "total"].some((k) => Number((r as Record<string, unknown>)[k] ?? 0) !== 0));
}
/** What stands in for a team's place until the standings rank anyone: when the season starts, or that the places are still to come. */
export const noPlaceYetLine = (seasonStart: string | null | undefined, today: string, fmtDay: (iso: string) => string): string =>
  seasonStart && seasonStart >= today ? `Season starts ${fmtDay(seasonStart)}` : "Places fill in once games are scored";

/**
 * The standings footnote's tie-breaker sentence: "Ties break by points scored, then head-to-head results.". The footers printed the stored keys ("points for, then h2h, then division"), division included in a
 * league with no divisions. `list` is the tie-breakers in play (tiebreakersShown). Empty with none.
 */
export const tiebreakerFootnote = (list: readonly string[], format?: string | null): string => {
  const order = tiebreakerOrder(list, format);
  return order ? `Ties break by ${order.charAt(0).toLowerCase()}${order.slice(1)}.` : "";
};
/** The help line under the select that holds points scored. */
export const tiebreakerHint = (k: string | undefined, format?: string | null): string | undefined =>
  k !== "points_for" ? undefined : isPointsFormat(format) ? "Every point a team scored in its matchups." : "Every category a team won in its matchups.";

export function validateTiebreakers(v: unknown): string | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length > 5) return "tiebreakers must be a list of up to 5";
  for (const x of v as unknown[]) if (!(TIEBREAKERS as readonly unknown[]).includes(x)) return `unknown tiebreaker ${x}`;
  return null;
}

export interface StandingRow {
  franchiseId: string;
  w: number; l: number; t: number;
  pct: number;
  /** Points scored, or category wins in category leagues. */
  pointsFor: number;
  catWins: number;
  divW: number; divL: number; divT: number;
  division: number | null;
  /** League median game: the record against the weekly median, already inside w / l / t. Present only when the league plays it. */
  vsMedian?: { w: number; l: number; t: number };
  /** What the commissioner's season adjustments added (shared/hosted/commishOverrides.ts). Present only on an adjusted team. */
  adjusted?: { wins: number; points: number };
}

/**
 * Side A's record from one final head-to-head result; side B's is the mirror, wins and losses swapped. A points week is
 * one game; a category week is one game or a game per category, as the league counts it (h2hModeOf).
 */
export function matchupRecord(r: { kind?: unknown; winner?: unknown; tiebreak?: unknown; wins?: unknown; losses?: unknown; ties?: unknown }, mode: H2HMode): { w: number; l: number; t: number } {
  const one = (side: "a" | "b" | "tie") => (side === "a" ? { w: 1, l: 0, t: 0 } : side === "b" ? { w: 0, l: 1, t: 0 } : { w: 0, l: 0, t: 1 });
  if (r.kind === "h2h_points") return one(r.winner === "a" ? "a" : r.winner === "b" ? "b" : "tie");
  const wins = Number(r.wins ?? 0), losses = Number(r.losses ?? 0);
  if (mode === "most_categories") return r.tiebreak && (r.winner === "a" || r.winner === "b") ? one(r.winner) : one(wins > losses ? "a" : losses > wins ? "b" : "tie");
  return { w: wins, l: losses, t: Number(r.ties ?? 0) };
}

/** A winning percentage as a fraction: a tie is half a win, and a team with no games has 0. */
export const winPct = (w: number, l: number, t: number): number => (w + l + t > 0 ? (w + t / 2) / (w + l + t) : 0);

const sameValue = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9;

/**
 * What the ranking reads about a team, whatever holds it: a standings row, or a team's place in the simulation's arrays
 * (playoffOdds.ts, which ranks thousands of finishes and cannot build rows for each).
 */
export interface RankingFacts<T> {
  pct(team: T): number;
  pointsFor(team: T): number;
  catWins(team: T): number;
  /** Winning percentage inside the division. */
  divPct(team: T): number;
  /** Place in the draft order. */
  draftPosition(team: T): number;
  /** Winning percentage against the rest of `group`, the team itself left out. */
  h2hPct(team: T, group: readonly T[]): number;
}

/** What a tie-breaker reads for one team level with `group`, higher ranking first. */
function tiebreakerValue<T>(tb: Tiebreaker, team: T, group: readonly T[], facts: RankingFacts<T>): number {
  switch (tb) {
    case "h2h": return facts.h2hPct(team, group);
    case "points_for": return facts.pointsFor(team);
    case "division": return facts.divPct(team);
    case "category_wins": return facts.catWins(team);
    case "draft_position": return facts.draftPosition(team); // later pick ranks higher
  }
  return 0;
}

/** rankStandings' rule over any holder of a team's facts. */
export function rankTeams<T>(teams: readonly T[], tiebreakers: readonly Tiebreaker[], facts: RankingFacts<T>): T[] {
  const resolve = (group: T[], i: number): T[] => {
    if (group.length <= 1 || i >= tiebreakers.length) return group;
    const vals = group.map((r) => tiebreakerValue(tiebreakers[i], r, group, facts));
    const levels: number[] = [];
    for (const v of vals) if (!levels.some((x) => sameValue(x, v))) levels.push(v);
    if (levels.length === 1) return resolve(group, i + 1);
    levels.sort((a, b) => b - a);
    return levels.flatMap((lv) => resolve(group.filter((_, k) => sameValue(vals[k], lv)), i + 1));
  };
  const byPct = [...teams].sort((a, b) => facts.pct(b) - facts.pct(a));
  const out: T[] = [];
  for (let i = 0; i < byPct.length;) {
    let j = i + 1;
    while (j < byPct.length && sameValue(facts.pct(byPct[j]), facts.pct(byPct[i]))) j++;
    if (j === i + 1) out.push(byPct[i]); else out.push(...resolve(byPct.slice(i, j), 0));
    i = j;
  }
  return out;
}

/** The facts as standings rows, each pair's record and the draft order hold them. */
function rowFacts(h2h: ReadonlyMap<string, { w: number; l: number; t: number }>, draftOrder: readonly string[]): RankingFacts<StandingRow> {
  const draftPos = new Map(draftOrder.map((id, i) => [id, i]));
  return {
    pct: (r) => r.pct,
    pointsFor: (r) => r.pointsFor,
    catWins: (r) => r.catWins,
    divPct: (r) => winPct(r.divW, r.divL, r.divT),
    draftPosition: (r) => draftPos.get(r.franchiseId) ?? 0,
    h2hPct: (r, group) => {
      let w = 0, l = 0, t = 0;
      for (const o of group) {
        if (o === r) continue;
        const x = h2h.get(`${r.franchiseId}|${o.franchiseId}`);
        if (x) { w += x.w; l += x.l; t += x.t; }
      }
      return winPct(w, l, t);
    },
  };
}

/**
 * Rank standings by winning percentage, then the league's tie-breakers in order (no "more wins" step: teams level on
 * win pct go straight to the tie-breakers). Each level group is ranked as a group, never pair by pair inside a sort
 * (which is not transitive with three or more level teams): the first tie-breaker splits the group into levels, best
 * first, and each level still holding two or more teams goes on to the next tie-breaker. Head-to-head is each team's
 * record against the rest of the group it is level with (a mini-league). Teams no tie-breaker separates keep the order
 * they came in. The one ranking for H2H standings, playoff seeding, the draft order and the season archive.
 */
export function rankStandings(rows: StandingRow[], tiebreakers: Tiebreaker[], h2h: Map<string, { w: number; l: number; t: number }>, draftOrder: string[]): StandingRow[] {
  return rankTeams(rows, tiebreakers, rowFacts(h2h, draftOrder));
}

/** Points behind first place, to the tenth (Season Points and Rotisserie). */
export const pointsBehind = (leader: number, points: number): number => Math.round((leader - points) * 10) / 10;

// ── Matchup tie-breakers ────────────────────────────────────────────────────

/**
 * What can settle a tied matchup: Highest Seed, or a standings tie-breaker read between the two teams. Total
 * category wins is left out, as tiebreakerChoices leaves it out: it is points scored under another name. Saved in order
 * at settings.scoring.matchupTiebreakers (regular season) and settings.playoffs.tiebreakers. Nothing saved is today's
 * rule: a tied regular-season matchup stays a tie, and the higher seed moves on in the playoffs.
 */
export const MATCHUP_TIEBREAKERS = ["highest_seed", "h2h", "points_for", "division", "draft_position"] as const;
export type MatchupTiebreaker = (typeof MATCHUP_TIEBREAKERS)[number];
/** How many a list holds, as the standings list does. */
export const MATCHUP_TIEBREAKER_SLOTS = 3;

/** A rule's name: a regular-season matchup has no seeds, so Highest Seed reads the standings going into the week there. */
export const matchupTiebreakerLabel = (k: MatchupTiebreaker, format: string | null | undefined, playoff: boolean): string =>
  (k === "highest_seed" ? (playoff ? "Highest seed" : "Higher in the standings") : tiebreakerLabel(k, format));

/** A saved list as its rules, known ones only, in order, no repeats, up to the slots. */
function cleanMatchupList(v: unknown): MatchupTiebreaker[] {
  const out: MatchupTiebreaker[] = [];
  for (const k of Array.isArray(v) ? v : []) if ((MATCHUP_TIEBREAKERS as readonly unknown[]).includes(k) && !out.includes(k as MatchupTiebreaker)) out.push(k as MatchupTiebreaker);
  return out.slice(0, MATCHUP_TIEBREAKER_SLOTS);
}
export const matchupTiebreakersOf = (settings: unknown): MatchupTiebreaker[] => cleanMatchupList(fieldAt(settings, "scoring", "matchupTiebreakers"));
export const playoffTiebreakersOf = (settings: unknown): MatchupTiebreaker[] => cleanMatchupList(fieldAt(settings, "playoffs", "tiebreakers"));

/** A regular-season matchup is one result only in points and one-win leagues: where each category is a game, nothing is left to break. */
export const matchupTiebreakersApply = (settings: unknown): boolean => {
  const f = fieldAt(settings, "scoring", "format");
  return f === "h2h_points" || (f === "h2h_categories" && h2hModeOf(settings) === "most_categories");
};

/** The list after a slot changes: picking None ends the list there, and a rule picked again moves here from where it was. */
export function withMatchupTiebreaker(picked: readonly string[], slot: number, key: string): MatchupTiebreaker[] {
  const before = picked.slice(0, slot);
  if (!key) return cleanMatchupList(before);
  return cleanMatchupList([...before.filter((k) => k !== key), key, ...picked.slice(slot + 1).filter((k) => k !== key)]);
}
/** The rules a slot may offer: anything no other slot holds; division record only with two or more divisions, or where this slot holds it. */
export const matchupTiebreakerChoices = (picked: readonly string[], slot: number, opts: { divisions: number; playoff: boolean }): MatchupTiebreaker[] =>
  MATCHUP_TIEBREAKERS.filter((k) => k === picked[slot] || (!picked.includes(k) && (k !== "division" || opts.divisions >= 2)));
/** What a playoff list saves: empty when it is only today's rule, Highest Seed. */
export const playoffTiebreakersToSave = (picked: readonly string[]): MatchupTiebreaker[] => { const l = cleanMatchupList(picked); return l.length === 1 && l[0] === "highest_seed" ? [] : l; };
/** The list as one phrase, for the Rules page and the wizard's notes. */
export const matchupTiebreakerOrder = (list: readonly MatchupTiebreaker[], format: string | null | undefined, playoff: boolean): string => list.map((k, i) => {
  const l = matchupTiebreakerLabel(k, format, playoff);
  return i ? l.charAt(0).toLowerCase() + l.slice(1) : l;
}).join(", then ");

/**
 * How a tied playoff matchup is settled, as the bracket's intro says it: the league's Playoff Tie-Breakers in order,
 * then the higher seed, or the higher seed alone when the league saved none (playoffEngine.ts matchWinner). Highest Seed
 * always separates two seeds, so no rule after it is ever read.
 */
export function playoffTieSentence(list: readonly MatchupTiebreaker[], format: string | null | undefined): string {
  const cut = list.indexOf("highest_seed");
  const rules = cut < 0 ? list : list.slice(0, cut);
  if (!rules.length) return "Ties advance the higher seed.";
  const order = matchupTiebreakerOrder(rules, format, true);
  return `Ties go to ${order.charAt(0).toLowerCase()}${order.slice(1)}, then the higher seed.`;
}

export function validateMatchupTiebreakers(v: unknown, label: string): string | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length > MATCHUP_TIEBREAKER_SLOTS) return `${label} must be a list of up to ${MATCHUP_TIEBREAKER_SLOTS}.`;
  for (const k of v) if (!(MATCHUP_TIEBREAKERS as readonly unknown[]).includes(k)) return `${label} has an unknown rule ${String(k)}.`;
  return new Set(v).size === v.length ? null : `${label} lists a rule twice.`;
}

/** What the rules read: the standings rows they compare, each pair's record, the draft order, and each team's seed. */
export interface MatchupTieFacts {
  rows: readonly StandingRow[];
  h2h: ReadonlyMap<string, { w: number; l: number; t: number }>;
  draftOrder: readonly string[];
  /** Lower ranks first; null for a team with no seed. */
  seedOf: (franchiseId: string) => number | null | undefined;
}

/** The first rule in the list that separates the two teams, and the side it picks; null when none does. */
export function breakMatchupTie(list: readonly MatchupTiebreaker[], a: string, b: string, facts: MatchupTieFacts): { winner: "a" | "b"; rule: MatchupTiebreaker } | null {
  const ra = facts.rows.find((r) => r.franchiseId === a), rb = facts.rows.find((r) => r.franchiseId === b);
  const read = rowFacts(facts.h2h, facts.draftOrder);
  for (const rule of list) {
    let va: number, vb: number;
    if (rule === "highest_seed") {
      const sa = facts.seedOf(a), sb = facts.seedOf(b);
      if (sa == null || sb == null) continue;
      va = -sa; vb = -sb;
    } else {
      if (!ra || !rb) continue;
      va = tiebreakerValue(rule, ra, [ra, rb], read);
      vb = tiebreakerValue(rule, rb, [ra, rb], read);
    }
    if (!sameValue(va, vb)) return { winner: va > vb ? "a" : "b", rule };
  }
  return null;
}

// ── Playoff seeding ─────────────────────────────────────────────────────────

/**
 * Seed order from a ranked list: division winners first (in rank order)
 * when the league seeds them that way, then everyone else by rank.
 */
export function seedOrder(ranked: string[], divisions: DivisionsConfig | null, divisionWinnersFirst: boolean): string[] {
  if (!divisions || !divisionWinnersFirst) return [...ranked];
  const seen = new Set<number>();
  const winners: string[] = [];
  for (const id of ranked) {
    const d = divisionOf(divisions, id);
    if (d == null || seen.has(d)) continue;
    seen.add(d); winners.push(id);
  }
  return [...winners, ...ranked.filter((id) => !winners.includes(id))];
}

/** One division's teams on the standings, best first. */
export interface DivisionGroup<T> { label: string; rows: T[] }

/** A head-to-head league's standings read by division. */
export interface DivisionStandings<T> {
  /** One group per division with teams, in the league's saved order, then any teams in no division. Each keeps the league's order. */
  groups: DivisionGroup<T>[];
  /** Each team's spot in the league if the playoffs started today: the order the bracket seeds (seedOrder), 1 first. */
  place: Map<string, number>;
  /** The first team in each team's group, which games behind is measured from. */
  leader: Map<string, T>;
  /** The teams inside the playoff field. Empty before a game is played or with no playoffs: nothing is settled to mark. */
  inField: Set<string>;
  /** The line under the table: what the numbers mean for this league's seeding. */
  note: string;
}

/** The bracket is being played: a playoff matchup has reached its start date. A sample league stores its bracket ahead of its frozen day. */
export const playoffsUnderWay = (matchups: readonly { playoffRound?: number | null; startsOn?: string | null }[], today: string): boolean =>
  matchups.some((m) => !!m.playoffRound && !!m.startsOn && m.startsOn <= today);

/** A standings row's games so far, for telling a season under way from one that has not started. */
type PlayedRow = { w?: number | null; l?: number | null; t?: number | null };
const hasPlayed = (r: PlayedRow) => Number(r.w ?? 0) + Number(r.l ?? 0) + Number(r.t ?? 0) > 0;

/**
 * The line under a division league's standings. `spots` of 0 is a season with nothing to seed yet, or no playoffs;
 * `started` is a bracket already set, where the numbers are the seeds it was drawn from.
 */
export function divisionStandingsNote(o: { spots: number; winnersFirst: boolean; divisions: number; started: boolean }): string {
  const gb = "GB is games behind the division leader.";
  if (o.spots <= 0) return gb;
  if (o.started) return `The number is each team's seed, and green made the playoffs. ${gb}`;
  const how = !o.winnersFirst ? "" : o.divisions < o.spots ? `: the ${o.divisions} division winners first, then the best records` : ", division winners first";
  return `The number is each team's spot if the playoffs started today, and green means in. ${o.spots} teams make it${how}. ${gb}`;
}

/**
 * The one reading of a division league's standings. `rows` come ranked, best first. A team's place follows the seeding
 * rule, so a division winner seeded first reads as it will play. No playoff line goes with this: one line cannot cut
 * across groups, so a team's own spot says whether it is in. `started` is a bracket already set.
 */
export function divisionStandings<T extends { franchiseId: string } & PlayedRow>(rows: readonly T[], divisions: DivisionsConfig, opts: { playoffTeams: number; winnersFirst: boolean; started: boolean }): DivisionStandings<T> {
  const inDivision = (r: T, i: number) => divisionOf(divisions, r.franchiseId) === i;
  const named: DivisionGroup<T>[] = divisions.names.map((label, i) => ({ label, rows: rows.filter((r) => inDivision(r, i)) }));
  const none: DivisionGroup<T> = { label: "No Division", rows: rows.filter((r) => !divisions.names.some((_, i) => inDivision(r, i))) };
  const groups = [...named, none].filter((g) => g.rows.length > 0);
  const seeded = seedOrder(rows.map((r) => r.franchiseId), divisions, opts.winnersFirst);
  const place = new Map(seeded.map((id, i) => [id, i + 1]));
  const leader = new Map(groups.flatMap((g) => g.rows.map((r) => [r.franchiseId, g.rows[0]] as const)));
  const spots = rows.some(hasPlayed) ? Math.max(0, opts.playoffTeams) : 0;
  return { groups, place, leader, inField: new Set(seeded.slice(0, spots)), note: divisionStandingsNote({ spots, winnersFirst: opts.winnersFirst, divisions: divisions.names.length, started: opts.started }) };
}

/**
 * The season's final order, best first. What the playoffs decided
 * comes first: the champion 1st, the runner-up 2nd and every place the placement games settled. The teams left fill the
 * open places in the standings order. Before a champion is crowned, and in a league without playoffs, it is the standings.
 */
export function finishOrder(standings: string[], playoffs: { champion?: string | null; runnerUp?: string | null; places?: Record<string, number> | null } | null | undefined): string[] {
  const slots: (string | null)[] = standings.map(() => null);
  const known = new Set(standings);
  const placed = new Set<string>();
  const put = (id: unknown, place: number) => {
    if (typeof id !== "string" || !known.has(id) || placed.has(id)) return;
    if (!Number.isInteger(place) || place < 1 || place > slots.length || slots[place - 1] != null) return;
    slots[place - 1] = id;
    placed.add(id);
  };
  put(playoffs?.champion, 1);
  if (slots[0] != null) put(playoffs?.runnerUp, 2);
  const settled = Object.entries(playoffs?.places ?? {}).map(([id, place]) => [id, Number(place)] as const).sort((a, b) => a[1] - b[1]);
  for (const [id, place] of settled) put(id, place);
  // Same gap filling as the off-season podium (podiumOf): the rest in standings order.
  const rest = standings.filter((id) => !placed.has(id));
  return slots.map((id) => id ?? rest.shift()!);
}

/** Bracket sizes the settings screens offer. The validator takes any 2-32; these are the sensible stops. */
export const PLAYOFF_TEAM_OPTIONS = [2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32] as const;

/** Seeds that skip round one in a bracket of `teams`: the top seeds above the largest power of two that fits. */
export function byeCount(teams: number): number {
  let p = 1;
  while (p * 2 <= teams) p *= 2;
  return teams === p ? 0 : p * 2 - teams;
}

/**
 * The bracket sizes a league of `teamCount` can pick (one list for the wizard and League Settings): every stop that
 * fits, plus the league's own size when it is another (a saved 7 from an import). The standard size is always a stop
 * that fits.
 */
/** Playoff Teams past the league's team count (the bracket would never start), or null: a settings save and the create route. Pure. */
export function playoffTeamsOverProblem(teams: number, teamCount: number): string | null {
  return teamCount >= 2 && teams > teamCount ? `Playoff Teams can be at most the league's ${teamCount} teams.` : null;
}

export function playoffTeamChoices(teamCount: number, current = 0): number[] {
  const fit: number[] = PLAYOFF_TEAM_OPTIONS.filter((n) => n <= teamCount);
  return current >= 2 && !fit.includes(current) ? [...fit, current].sort((a, b) => a - b) : fit;
}

/** "6 teams (2 byes)". */
export function playoffTeamsLabel(n: number): string {
  const b = byeCount(n);
  return `${n} teams${b ? ` (${b} bye${b === 1 ? "" : "s"})` : ""}`;
}

// ── Schedules ───────────────────────────────────────────────────────────────

export interface CustomMatchup { week: number; a: string; b: string | null }

/**
 * How many teams each team plays in a scoring period.
 * One stat line for the period is scored against each opponent, and each game is its own win, loss or tie. 1, the
 * default, is the usual one matchup a week. A league can never ask for more than every other team.
 */
export function opponentsPerPeriodOf(settings: unknown, teamCount?: number): number {
  const n = Number(fieldAt(settings, "schedule", "opponentsPerPeriod"));
  const k = Number.isInteger(n) && n >= 1 ? n : 1;
  return teamCount != null ? Math.max(1, Math.min(k, teamCount - 1)) : k;
}

/** What the schedule calls one scoring period: Week in a weekly league, Period in any other (the Schedule panel's word). */
export type ScheduleUnit = "Week" | "Period";

/** The line at the top of the week editor (the website's Edit Week sheet and the app's): how pairings work. */
export function weekEditorNote(unit: ScheduleUnit, perPeriod: number): string {
  return perPeriod > 1 ? `Pick the two teams in each matchup. Each team plays up to ${perPeriod} a ${unit.toLowerCase()}.` : "Pick the two teams in each matchup. A team with no opponent has a bye.";
}

/** Why a scored or playoff week stays as it is (setCustomSchedule refuses both). */
export const scheduleLockedLine = (unit: ScheduleUnit, playoff: boolean): string =>
  playoff ? `A playoff ${unit.toLowerCase()} is set by the bracket, so it cannot change here.` : `A ${unit.toLowerCase()} that has been scored cannot change.`;

/** The teams with more than `perPeriod` games in one week's pairings, for the week editor to name. */
export function overbookedTeams(pairings: { a: string; b: string | null }[], perPeriod: number): string[] {
  const games = new Map<string, number>();
  for (const p of pairings) for (const id of [p.a, p.b]) if (id) games.set(id, (games.get(id) ?? 0) + 1);
  return Array.from(games.entries()).filter(([, n]) => n > perPeriod).map(([id]) => id);
}

/** The problem with a week's pairings for a league playing `perPeriod` opponents a period, or null. */
export function validateCustomMatchups(v: unknown, franchiseIds: string[], perPeriod = 1): string | null {
  if (!Array.isArray(v) || v.length === 0) return "matchups required";
  const seen = new Map<number, Map<string, number>>();
  const pairs = new Set<string>();
  for (const m of v) {
    // A daily season runs about 160 periods (SP7): every one of them can be edited.
    if (!m || !Number.isInteger(m.week) || m.week < 1 || m.week > MAX_PERIODS) return `each matchup needs a week 1-${MAX_PERIODS}`;
    if (!franchiseIds.includes(m.a)) return "matchup names a team outside the league";
    if (m.b != null && !franchiseIds.includes(m.b)) return "matchup names a team outside the league";
    if (m.b != null && m.a === m.b) return "a team cannot play itself";
    if (perPeriod > 1 && m.b == null) return "a league with several opponents a period has no byes";
    if (m.b != null) {
      const pair = `${m.week}|${[m.a, m.b].sort().join("|")}`;
      if (pairs.has(pair)) return `the same two teams meet twice in week ${m.week}`;
      pairs.add(pair);
    }
    const counts = seen.get(m.week) ?? new Map<string, number>();
    for (const id of [m.a, m.b].filter(Boolean) as string[]) {
      const n = (counts.get(id) ?? 0) + 1;
      if (n > perPeriod) return perPeriod === 1 ? `a team appears twice in week ${m.week}` : `a team has more than ${perPeriod} games in week ${m.week}`;
      counts.set(id, n);
    }
    seen.set(m.week, counts);
  }
  return null;
}

/**
 * A week's pairings with a bye row for every team left out: in a one-opponent league a team with no game
 * has the bye, as the week editor says, and a bye row still plays the league median game. A league with several
 * opponents a period has no byes, so its pairings are kept as sent.
 */
export function withByeRows(v: CustomMatchup[], franchiseIds: string[], perPeriod = 1): CustomMatchup[] {
  if (perPeriod > 1) return v;
  const out = [...v];
  for (const week of Array.from(new Set(v.map((m) => m.week)))) {
    const playing = new Set(v.filter((m) => m.week === week).flatMap((m) => [m.a, m.b]).filter(Boolean));
    for (const id of franchiseIds) if (!playing.has(id)) out.push({ week, a: id, b: null });
  }
  return out;
}

/** Round-robin pairings inside each division, for division-heavy schedule weeks. */
export function divisionPairings(divisions: DivisionsConfig, franchiseIds: string[], weeks: number, startWeek: number): CustomMatchup[] {
  const out: CustomMatchup[] = [];
  const groups = new Map<number, string[]>();
  for (const id of franchiseIds) { const d = divisionOf(divisions, id); if (d == null) continue; groups.set(d, [...(groups.get(d) ?? []), id]); }
  for (const ids0 of groups.values()) {
    const ids = [...ids0];
    if (ids.length % 2 === 1) ids.push("__BYE__");
    const n = ids.length; if (n < 2) continue;
    let rotation = ids.slice(1);
    for (let w = 0; w < weeks; w++) {
      const cur = [ids[0], ...rotation];
      for (let i = 0; i < n / 2; i++) {
        const a = cur[i], b = cur[n - 1 - i];
        if (a === "__BYE__" && b === "__BYE__") continue;
        if (a === "__BYE__") out.push({ week: startWeek + w, a: b, b: null });
        else if (b === "__BYE__") out.push({ week: startWeek + w, a, b: null });
        else out.push({ week: startWeek + w, a, b });
      }
      rotation = [rotation[rotation.length - 1], ...rotation.slice(0, rotation.length - 1)];
    }
  }
  return out;
}
