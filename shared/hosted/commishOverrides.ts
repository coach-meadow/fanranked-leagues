import { siteName } from "../../league-site/identity";
/**
 * Commissioner overrides (Fantrax parity, Nov 2026): decisions a commissioner makes that change a league's results,
 * kept at settings.commishOverrides (no migration) and applied on top of what the games produced. What was played stays
 * as it was played, so an override can always be undone, and a read that must not follow a commissioner (the Grand
 * Prize, which pays real prizes across leagues) can ask for the season as played.
 *
 * Standings and Score Adjustments:
 *   team     wins or points added to or taken from one team for the season; applied wherever standings are built
 *            (seasonEngine h2hStandings and seasonStandings)
 *   matchup  one final regular-season score moved; written into the stored result with its original alongside, and
 *            applied again by every re-score (seasonEngine computeWeekResults), so a stat correction cannot wash it out
 * An adjustment names its season, so it counts only in that season's standings. A rollover archives the adjusted
 * numbers and the entry stays behind as the note on that season.
 *
 * Override the League Champion: the top three of a finished season (one with an archive row). The archive and an
 * import's rows stay as they were and the decision is laid over them on read, so a re-import or a rollover's rewrite of
 * the archive cannot lose it, undoing it needs nothing restored, and the Grand Prize keeps reading the season as played.
 *
 * Player Status and Position Overrides: a player's eligible positions and his place in or out of the pool, for one
 * league. Laid over the positions he earned and his club's answer wherever those are read, and marked wherever he shows,
 * so nobody takes an override for real eligibility. It stays until the commissioner clears it, season after season.
 *
 * Pure: the server (server/hosted/commishOverrides.ts) validates, stores and audits; the client only displays.
 */
import { parseArchiveLine, type ArchiveLine } from "./archivedSeason";
import { pointsLine, recordLine } from "./pastStandings";
import { isPointsFormat, rankRotoTotals, roundPoints, statShort, type RotoStandings } from "./scoringFormats";
import { isFootballKind, isSeasonKind } from "./funRules";
import { guillotineOn } from "./guillotine";
import { isSiteHosted } from "./siteHosted";
import { languageProblem } from "./profanity";
import { BASEBALL_POSITION_CODES } from "../constants/sports";
import type { PoolMoves } from "./playerPool";
import { matchupRecord, type H2HMode, type StandingRow } from "./standings";
import { fmtWhenEt } from "./etTime";
import { resolveRules } from "./rules";
import { periodLimitLabel, periodOf } from "./scoringPeriods";
import { cents } from "./money";

// ── What is stored ──────────────────────────────────────────────────────────

/** A team's wins, or its points: league points, points for, category wins or roto standings points, by format. */
export type AdjustmentField = "wins" | "points";

interface AdjustmentBase { id: string; season: number; reason: string; /** Who decided. */ by: string; at: string }

export interface TeamAdjustment extends AdjustmentBase {
  kind: "team";
  franchiseId: string;
  /** The team's name when it was made, for a team that later leaves or renames. */
  teamName: string;
  field: AdjustmentField;
  amount: number;
  /** Words for the note ("wins", "points", "category wins", "standings points"), fixed when it was made. */
  unit: string;
  /** A roto adjustment may name the category it belongs to. */
  category?: string | null;
}

export interface MatchupAdjustment extends AdjustmentBase {
  kind: "matchup";
  week: number;
  franchiseA: string;
  franchiseB: string;
  aName: string;
  bName: string;
  /** Added to each side's score (points) or category wins. */
  a: number;
  b: number;
}

export type StandingsAdjustment = TeamAdjustment | MatchupAdjustment;

/** A team as a season's standings row names it. A team with no franchise (a past import) has a key and a name. */
export interface PodiumTeam { teamKey: string; franchiseId: string | null; name: string }

/** The commissioner's top three for a finished season. */
export interface PodiumOverride { season: number; first: PodiumTeam; second: PodiumTeam | null; third: PodiumTeam | null; reason: string; by: string; at: string }

export type PoolStatus = "in" | "out";

/** One player's override in this league. A null part leaves that part to the rules. */
export interface PlayerOverride { playerId: string; name: string; positions: string[] | null; pool: PoolStatus | null; reason: string; by: string; at: string }

/**
 * Waiver Dates: when one player
 * clears waivers in this league. `until` null clears him to a free agent now; a time keeps him on waivers until then.
 * It answers for the drops made before it (`at`): a later drop of him starts the league's own hold again.
 */
export interface WaiverDateOverride { playerId: string; name: string; until: string | null; /** When his own hold would have ended, when he had one. */ was: string | null; reason: string; by: string; at: string }

/** The counts a team's add limits read (settingsCatalog `limits`). */
export type MoveCounter = "adds" | "faAdds" | "claims";
export type MoveWindow = "week" | "season";

/**
 * Move Counts: a plus or minus on the adds,
 * free agent adds or claims a team has used, for the scoring period it was made in (`period`, the period's first day)
 * or for the season (`period`, the year). The moves themselves stay as they were made.
 */
export interface MoveCountAdjustment { id: string; franchiseId: string; teamName: string; counter: MoveCounter; window: MoveWindow; period: string; amount: number; reason: string; by: string; at: string }

export interface CommishOverrides {
  adjustments: StandingsAdjustment[];
  /** By season. */
  podiums: Record<string, PodiumOverride>;
  /** By player id. */
  players: Record<string, PlayerOverride>;
  /** Waiver Dates, by player id. */
  waivers?: Record<string, WaiverDateOverride>;
  /** Move Counts. */
  moveCounts?: MoveCountAdjustment[];
}

const OVERRIDES_KEY = "commishOverrides";

export function commishOverrides(settings: unknown): CommishOverrides {
  const v = (settings as Record<string, any> | null | undefined)?.[OVERRIDES_KEY];
  const keyed = <T,>(x: unknown): Record<string, T> => (x && typeof x === "object" ? (x as Record<string, T>) : {});
  // Waiver Dates and Move Counts are read only where a league has them, so a league without keeps its shape.
  return {
    adjustments: Array.isArray(v?.adjustments) ? v.adjustments : [], podiums: keyed(v?.podiums), players: keyed(v?.players),
    ...(v?.waivers && typeof v.waivers === "object" ? { waivers: keyed<WaiverDateOverride>(v.waivers) } : {}), ...(Array.isArray(v?.moveCounts) ? { moveCounts: v.moveCounts as MoveCountAdjustment[] } : {}),
  };
}

/** The settings with their overrides replaced. Empty parts are left out. */
export function withCommishOverrides<T>(settings: T, next: CommishOverrides): T {
  const { [OVERRIDES_KEY]: _old, ...rest } = (settings ?? {}) as Record<string, unknown>;
  const kept = {
    ...(next.adjustments.length ? { adjustments: next.adjustments } : {}), ...(Object.keys(next.podiums).length ? { podiums: next.podiums } : {}), ...(Object.keys(next.players).length ? { players: next.players } : {}),
    ...(Object.keys(next.waivers ?? {}).length ? { waivers: next.waivers } : {}), ...(next.moveCounts?.length ? { moveCounts: next.moveCounts } : {}),
  };
  return (Object.keys(kept).length ? { ...rest, [OVERRIDES_KEY]: kept } : rest) as T;
}

/** The overrides as one string, for the history reads' versions: a saved or undone decision moves them. */
export const commishOverridesKey = (settings: unknown): string => {
  const o = commishOverrides(settings);
  return [...o.adjustments.map((a) => a.id), ...Object.values(o.podiums).map((p) => `${p.season}:${p.at}`), ...Object.values(o.players).map((p) => `${p.playerId}:${p.at}`)].join(",");
};

/**
 * A sandbox copy gives every team a new id, so its adjustments are renamed to match. An entry for a team the map lacks
 * (one removed from the league) keeps its id: it matches nothing and still reads as a note. A podium stays as it is:
 * it names teams as the season's archive row does, and a copy's archive rows keep the ids they were written with.
 */
export function remapOverrideFranchises(settings: unknown, ids: ReadonlyMap<string, string>): CommishOverrides {
  const to = (id: string) => ids.get(id) ?? id;
  const o = commishOverrides(settings);
  return {
    ...o, adjustments: o.adjustments.map((a) => (a.kind === "team" ? { ...a, franchiseId: to(a.franchiseId) } : { ...a, franchiseA: to(a.franchiseA), franchiseB: to(a.franchiseB) })),
    moveCounts: (o.moveCounts ?? []).map((m) => ({ ...m, franchiseId: to(m.franchiseId) })),
  };
}

export const teamAdjustmentsFor = (settings: unknown, season: number): TeamAdjustment[] =>
  commishOverrides(settings).adjustments.filter((a): a is TeamAdjustment => a.kind === "team" && Number(a.season) === Number(season));

/** The one score adjustment on a matchup, if it has one. Season, week and the two teams name a matchup across an import or a sandbox copy, where its row id changes. */
export function matchupAdjustmentFor(settings: unknown, season: number, m: { week: unknown; franchiseA: unknown; franchiseB: unknown }): MatchupAdjustment | null {
  return commishOverrides(settings).adjustments.find((a): a is MatchupAdjustment => a.kind === "matchup" && Number(a.season) === Number(season) && Number(a.week) === Number(m.week) && a.franchiseA === m.franchiseA && a.franchiseB === m.franchiseB) ?? null;
}

// ── Who may adjust what ─────────────────────────────────────────────────────

export const ADJUSTMENT_MAX = 1000;
export const REASON_MIN = 3;
export const REASON_MAX = 200;

/** Why a league takes no results overrides, or null when it does. These tools act on full-season leagues a person runs. */
export function overridesRefused(league: { kind?: string | null; settings?: unknown }): string | null {
  if (isFootballKind(league.kind) || !isSeasonKind(league.kind)) return "This format keeps its own standings, so it takes no commissioner overrides.";
  if (isSiteHosted(league.settings)) return `A league ${siteName()} runs takes no commissioner overrides.`;
  return null;
}

/** Why a league's standings cannot be adjusted right now, or null when they can. */
export function adjustmentsRefused(league: { kind?: string | null; state?: string | null; settings?: unknown }): string | null {
  const no = overridesRefused(league);
  if (no) return no;
  if (guillotineOn(league.settings)) return "A guillotine league cuts teams by period, so its standings cannot be adjusted.";
  if (league.state !== "in_season" && league.state !== "offseason") return "Standings can be adjusted once a season is under way.";
  return null;
}

export interface AdjustmentFieldOption { key: AdjustmentField; label: string; unit: string; whole: boolean }

/** What a format's standings can be adjusted by, in the words its tables use. */
export function adjustmentFields(format: string | null | undefined): AdjustmentFieldOption[] {
  const wins: AdjustmentFieldOption = { key: "wins", label: "Wins", unit: "wins", whole: true };
  if (format === "h2h_points") return [wins, { key: "points", label: "Points For", unit: "points", whole: false }];
  if (format === "h2h_categories") return [wins, { key: "points", label: "Category Wins", unit: "category wins", whole: true }];
  if (isPointsFormat(format)) return [{ key: "points", label: "Points", unit: "points", whole: false }];
  return [{ key: "points", label: "Category Standings Points", unit: "standings points", whole: false }];
}

/** Whether a roto adjustment can name a category. */
export const adjustsCategories = (format: string | null | undefined): boolean => adjustmentFields(format).some((f) => f.unit === "standings points");

export function reasonProblem(reason: unknown): string | null {
  const text = String(reason ?? "").trim();
  if (text.length < REASON_MIN) return "Say why: a reason is required, and every manager sees it.";
  if (text.length > REASON_MAX) return `Keep the reason to ${REASON_MAX} characters.`;
  return languageProblem(text, "The reason");
}

function amountProblem(n: unknown, whole: boolean): string | null {
  const v = Number(n);
  if (n == null || n === "" || !Number.isFinite(v)) return "Enter a number.";
  if (Math.abs(v) > ADJUSTMENT_MAX) return `An adjustment can move at most ${ADJUSTMENT_MAX}.`;
  if (whole && !Number.isInteger(v)) return "This number has to be whole.";
  if (cents(v) !== v) return "Use at most two decimal places.";
  return null;
}

export function teamAdjustmentProblem(input: { field?: unknown; amount?: unknown; reason?: unknown; category?: unknown }, format: string | null | undefined, categories: readonly string[]): string | null {
  const field = adjustmentFields(format).find((f) => f.key === input.field);
  if (!field) return "This league's standings do not count that.";
  if (Number(input.amount) === 0) return "Enter an amount that is not zero.";
  const amount = amountProblem(input.amount, field.whole);
  if (amount) return amount;
  if (input.category != null && input.category !== "") {
    if (!adjustsCategories(format)) return "Only a roto adjustment can name a category.";
    if (!categories.includes(String(input.category))) return "That is not one of this league's categories.";
  }
  return reasonProblem(input.reason);
}

/** Whether a stored result's score can move: a final, head-to-head result, by these amounts. */
export function matchupAdjustmentProblem(input: { a?: unknown; b?: unknown; reason?: unknown }, result: Record<string, any> | null | undefined): string | null {
  if (result?.kind !== "h2h_points" && result?.kind !== "h2h_categories") return "Only a played head-to-head score can be adjusted.";
  const whole = result.kind === "h2h_categories";
  const a = amountProblem(input.a ?? 0, whole) ?? amountProblem(input.b ?? 0, whole);
  if (a) return a;
  if (!Number(input.a ?? 0) && !Number(input.b ?? 0)) return "Enter an amount for at least one team.";
  if (whole && (Number(result.wins ?? 0) + Number(input.a ?? 0) < 0 || Number(result.losses ?? 0) + Number(input.b ?? 0) < 0)) return "A team cannot end up with fewer than zero categories.";
  return reasonProblem(input.reason);
}

// ── Applying them ───────────────────────────────────────────────────────────

/** A stored result's score as the games made it, kept beside an adjusted score. */
export interface ResultAdjustment { id: string; a: number; b: number; reason: string; base: Record<string, unknown> }

/** A stored result as the games made it: an adjusted result's original score, any other result as it is. */
export function baseResult<T extends Record<string, any> | null | undefined>(result: T): T {
  const adj: ResultAdjustment | undefined = result?.adjusted;
  if (!adj) return result;
  const { adjusted: _adjusted, tiebreak: _tiebreak, notCounted: _notCounted, ...rest } = result as Record<string, any>;
  return { ...rest, ...adj.base } as T;
}

/** A result with one adjustment on it. Starts from the result as played, so applying it again changes nothing. */
export function adjustedResult<T extends Record<string, any>>(result: T, adj: Pick<MatchupAdjustment, "id" | "a" | "b" | "reason">): T {
  const raw: Record<string, any> = baseResult(result);
  const note = { id: adj.id, a: adj.a, b: adj.b, reason: adj.reason };
  // A tie-break call and a 0-0 mark belong to the score as played. A changed score drops them, and the base keeps them for an undo.
  const { tiebreak, notCounted, ...open } = raw;
  const marks = { ...(tiebreak != null ? { tiebreak, winner: raw.winner } : {}), ...(notCounted != null ? { notCounted } : {}) };
  if (raw.kind === "h2h_points") {
    const a = roundPoints(Number(raw.a ?? 0) + adj.a), b = roundPoints(Number(raw.b ?? 0) + adj.b);
    const adjusted: ResultAdjustment = { ...note, base: { ...marks, a: raw.a, b: raw.b, winner: raw.winner } };
    return { ...open, a, b, winner: Math.abs(a - b) < 1e-9 ? "tie" : a > b ? "a" : "b", adjusted } as unknown as T;
  }
  if (raw.kind === "h2h_categories") {
    const adjusted: ResultAdjustment = { ...note, base: { ...marks, wins: raw.wins, losses: raw.losses } };
    const { winner: _winner, ...cats } = open;
    return { ...cats, wins: Math.max(0, Number(raw.wins ?? 0) + adj.a), losses: Math.max(0, Number(raw.losses ?? 0) + adj.b), adjusted } as unknown as T;
  }
  return result;
}

/** Head-to-head standings rows with the season's team adjustments on them, before they are ranked. Wins never go under zero. */
export function applyTeamAdjustments(rows: readonly StandingRow[], list: readonly TeamAdjustment[], format: string | null | undefined): StandingRow[] {
  if (!list.length) return [...rows];
  const categoryWins = format === "h2h_categories";
  return rows.map((row) => {
    const mine = list.filter((a) => a.franchiseId === row.franchiseId);
    if (!mine.length) return row;
    const wins = mine.filter((a) => a.field === "wins").reduce((s, a) => s + Number(a.amount), 0);
    const points = mine.filter((a) => a.field === "points").reduce((s, a) => s + Number(a.amount), 0);
    return { ...row, w: Math.max(0, row.w + wins), pointsFor: cents(row.pointsFor + points), catWins: categoryWins ? Math.max(0, row.catWins + points) : row.catWins, adjusted: { wins, points } };
  });
}

/** The rows of the teams a score adjustment touched, marked as adjusted so their record carries the note's star. */
export function markAdjustedRows(rows: readonly StandingRow[], teams: readonly string[]): StandingRow[] {
  return rows.map((r) => (!r.adjusted && teams.includes(r.franchiseId) ? { ...r, adjusted: { wins: 0, points: 0 } } : r));
}

/** Season-points rows with the season's adjustments on them, best first. */
export function applySeasonPointAdjustments<T extends { franchiseId: string; points: number }>(rows: readonly T[], list: readonly TeamAdjustment[]): (T & { adjusted?: { points: number } })[] {
  if (!list.length) return [...rows];
  return rows.map((row) => {
    const points = list.filter((a) => a.franchiseId === row.franchiseId).reduce((s, a) => s + Number(a.amount), 0);
    return points ? { ...row, points: cents(row.points + points), adjusted: { points } } : row;
  }).sort((a, b) => b.points - a.points);
}

/** Roto standings with the season's adjustments on them: the total moves, and so does a named category's points. */
export function applyRotoAdjustments(st: RotoStandings, list: readonly TeamAdjustment[]): RotoStandings {
  if (!list.length) return st;
  const categories = Object.fromEntries(Object.entries(st.categories).map(([cat, lines]) => [cat, lines.map((l) => {
    const points = list.filter((a) => a.category === cat && a.franchiseId === l.franchiseId).reduce((s, a) => s + Number(a.amount), 0);
    return points ? { ...l, points: cents(l.points + points) } : l;
  })]));
  // SC6: the adjusted totals keep the roto tie-breaker, on the adjusted category points.
  return { categories, totals: rankRotoTotals(applySeasonPointAdjustments(st.totals, list).map((t) => ({ ...t, points: Math.round(t.points * 10) / 10 })), categories) };
}

/** A season standings read counts adjustments only when it reads the whole season: a week's or a month's table has no share of a season-long change. */
export const readsWholeSeason = (from: string, to: string, season: number): boolean => from <= `${season}-01-01` && to >= `${season}-12-31`;

// ── The notes every changed number carries ──────────────────────────────────

const signed = (n: number) => `${n > 0 ? "+" : "-"}${Math.abs(n)}`;
/** "+2 wins", "-1 win", "+5 standings points in HR"; a category by the catalog's short name ("K%", never KPCT). */
const teamChange = (a: TeamAdjustment) => `${signed(Number(a.amount))} ${Math.abs(Number(a.amount)) === 1 ? a.unit.replace(/s$/, "") : a.unit}${a.category ? ` in ${statShort(a.category)}` : ""}`;

/** "Bombers +2 wins", or "Week 4: Aces +3, Bees -1.5". `nameOf` reads a team's name today; a team gone keeps the name it had. */
export function adjustmentChange(a: StandingsAdjustment, nameOf: (id: string) => string | null | undefined = () => null): string {
  if (a.kind === "team") return `${nameOf(a.franchiseId) ?? a.teamName} ${teamChange(a)}`;
  const side = (id: string, stored: string, n: number) => (n ? `${nameOf(id) ?? stored} ${signed(n)}` : null);
  return `Week ${a.week}: ${[side(a.franchiseA, a.aName, Number(a.a)), side(a.franchiseB, a.bName, Number(a.b))].filter(Boolean).join(", ")}`;
}

/** The note under a changed number. */
export const adjustmentNote = (a: StandingsAdjustment, nameOf?: (id: string) => string | null | undefined): string => `Commissioner adjustment: ${adjustmentChange(a, nameOf)} (${a.reason})`;

/** One note per adjustment of a season, for its standings and history. */
export function seasonAdjustmentNotes(settings: unknown, season: number, nameOf?: (id: string) => string | null | undefined): string[] {
  return commishOverrides(settings).adjustments.filter((a) => Number(a.season) === Number(season)).map((a) => adjustmentNote(a, nameOf));
}

/** Whether any stored score in the league was moved by a commissioner: the record book says so. */
export const hasScoreAdjustments = (settings: unknown): boolean => commishOverrides(settings).adjustments.some((a) => a.kind === "matchup");

/** A final matchup's status word: "Final, Adjusted" once the commissioner adjusted its score, else "Final". */
export const finalStatusLabel = (result: { adjusted?: ResultAdjustment | null } | null | undefined): "Final" | "Final, Adjusted" => (result?.adjusted ? "Final, Adjusted" : "Final");

/** The note a matchup screen shows under an adjusted score. */
export function resultAdjustmentNote(result: { adjusted?: ResultAdjustment | null } | null | undefined, aName: string, bName: string | null): string | null {
  const adj = result?.adjusted;
  if (!adj) return null;
  const parts = [adj.a ? `${aName} ${signed(adj.a)}` : null, adj.b ? `${bName ?? "Team B"} ${signed(adj.b)}` : null].filter(Boolean);
  return `Commissioner adjustment: ${parts.join(", ")} (${adj.reason})`;
}

// ── Override the League Champion ────────────────────────────────────────────

export const podiumOverrideFor = (settings: unknown, season: number): PodiumOverride | null => commishOverrides(settings).podiums[String(season)] ?? null;

/** The places a podium fills: as many as the season has teams, up to three. */
export const podiumPlaces = (teams: number): number => Math.min(3, Math.max(0, teams));

export function podiumProblem(input: { first?: unknown; second?: unknown; third?: unknown; reason?: unknown }, teams: readonly PodiumTeam[]): string | null {
  const picks = [input.first, input.second, input.third].slice(0, podiumPlaces(teams.length)).map((k) => (k == null || k === "" ? null : String(k)));
  if (!picks.length) return "That season has no teams to place.";
  if (picks.some((k) => !k)) return "Pick a team for every place.";
  if (picks.some((k) => !teams.some((t) => t.teamKey === k))) return "Pick teams that played that season.";
  if (new Set(picks).size !== picks.length) return "A team can hold only one place.";
  return reasonProblem(input.reason);
}

const sameName = (a: unknown, b: unknown) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
const sameTeam = (p: { franchiseId?: string | null; name?: string | null }, t: PodiumTeam) => (!!t.franchiseId && p.franchiseId === t.franchiseId) || sameName(p.name, t.name);

/** A season's awards with the commissioner's podium on them. `podiumDecision` says the top three are a decision, not a result. */
export function awardsWithPodium(awards: unknown, o: PodiumOverride): Record<string, any> {
  const a = (awards ?? {}) as Record<string, any>;
  const podium = [o.first, o.second, o.third].filter((t): t is PodiumTeam => !!t);
  const places = (Array.isArray(a.places) ? a.places : []).filter((p: any) => Number(p.place) !== 3 && !podium.some((t) => sameTeam(p, t)));
  return {
    ...a,
    champion: o.first.franchiseId, championName: o.first.name,
    runnerUp: o.second?.franchiseId ?? null, runnerUpName: o.second?.name ?? null,
    places: o.third ? [...places, { place: 3, franchiseId: o.third.franchiseId, name: o.third.name, decision: true }].sort((x: any, y: any) => Number(x.place) - Number(y.place)) : places,
    podiumDecision: { reason: o.reason, at: o.at },
  };
}

/** An archive row as the league reads it: its awards with the commissioner's podium on them, when the season has one. */
export function withPodiumDecision<T extends { season: number | string; awards?: unknown }>(row: T, settings: unknown): T {
  const o = podiumOverrideFor(settings, Number(row.season));
  return o ? { ...row, awards: awardsWithPodium(row.awards, o) } : row;
}

/**
 * The podium's franchise ids, first place first, or null when the decision cannot be placed by team (a place held by a
 * team with no franchise id, as an imported season's can be).
 */
function podiumIds(o: PodiumOverride | null): string[] | null {
  if (!o) return null;
  const podium = [o.first, o.second, o.third].filter((t): t is PodiumTeam => !!t);
  return podium.every((t) => !!t.franchiseId) ? podium.map((t) => String(t.franchiseId)) : null;
}

/**
 * A season's final order, best first, with the commissioner's podium on it: the decided top
 * three take places 1 to 3 in order and every other team keeps its played order behind them. Unchanged with no decision.
 */
export function rankedWithPodium(ranked: readonly string[], o: PodiumOverride | null): string[] {
  const ids = podiumIds(o);
  if (!ids) return [...ranked];
  return [...ids.filter((id) => ranked.includes(id)), ...ranked.filter((id) => !ids.includes(id))];
}

/**
 * A season's bracket places (each a map of franchise id to place, 1 the best) with the commissioner's podium on them
 * (LC-04): the decided top three hold playoff places 1 to 3, the other playoff teams follow in their played order, and
 * a podium team that had missed the playoffs leaves the toilet bowl's places, the rest keeping their order.
 */
export function bracketPlacesWithPodium<T extends { playoffFinish: Record<string, number> | null; nonPlayoffPlaces: Record<string, number> | null }>(r: T, o: PodiumOverride | null): T {
  const ids = podiumIds(o);
  if (!ids || !r.playoffFinish || Object.keys(r.playoffFinish).length === 0) return r;
  const order = (rec: Record<string, number>) => Object.entries(rec).sort((a, b) => a[1] - b[1]).map(([id]) => id).filter((id) => !ids.includes(id));
  const renumber = (list: string[], from: number) => Object.fromEntries(list.map((id, i) => [id, from + i]));
  const playoffFinish = { ...renumber(ids, 1), ...renumber(order(r.playoffFinish), ids.length + 1) };
  const nonPlayoffPlaces = r.nonPlayoffPlaces ? renumber(order(r.nonPlayoffPlaces), 1) : null;
  return { ...r, playoffFinish, nonPlayoffPlaces };
}

/** An imported season's standings as the league reads them. A decision settles a season whose result never came over. */
export function standingsWithPodium<T extends Record<string, any> | null | undefined>(standings: T, o: PodiumOverride | null): T {
  if (!standings || !o) return standings;
  const { winnerUnknown: _unknown, ...rest } = standings as Record<string, any>;
  return { ...rest, champion: o.first.name, runnerUp: o.second?.name ?? null } as unknown as T;
}

/** The league's settings with a decided season's order in `playoffs`, for what pays the final finish: the dues payouts and the prizes. */
export function playoffsWithPodium<T extends { playoffs?: any } | null | undefined>(settings: T, season: number): T {
  const o = podiumOverrideFor(settings, season);
  if (!o) return settings;
  const places = { ...(settings?.playoffs?.places ?? {}), ...(o.third?.franchiseId ? { [o.third.franchiseId]: 3 } : {}) };
  return { ...settings, playoffs: { ...(settings?.playoffs ?? {}), champion: o.first.franchiseId, runnerUp: o.second?.franchiseId ?? null, places } } as T;
}

/** "Aces champion, Bees second, Cats third". */
export const podiumChange = (o: Pick<PodiumOverride, "first" | "second" | "third">): string =>
  [`${o.first.name} champion`, o.second ? `${o.second.name} second` : null, o.third ? `${o.third.name} third` : null].filter(Boolean).join(", ");

/** The note on a decided season. */
export const podiumNote = (o: PodiumOverride): string => `Commissioner decision: ${podiumChange(o)} (${o.reason})`;

/** Everything the commissioner decided about one season, for its history. */
export function seasonDecisionNotes(settings: unknown, season: number, nameOf?: (id: string) => string | null | undefined): string[] {
  const o = podiumOverrideFor(settings, season);
  return [...(o ? [podiumNote(o)] : []), ...seasonAdjustmentNotes(settings, season, nameOf)];
}

// ── Player Status and Position Overrides ────────────────────────────────────

/** The positions a player can be given: the site's, plus the outfield spots a league can split. */
export const OVERRIDE_POSITIONS: readonly string[] = [...BASEBALL_POSITION_CODES, "LF", "CF", "RF"];

export const playerOverrideFor = (settings: unknown, playerId: string): PlayerOverride | null => commishOverrides(settings).players[playerId] ?? null;

export const positionOverrideOf = (settings: unknown, playerId: string): string[] | null => playerOverrideFor(settings, playerId)?.positions ?? null;

/** Who the commissioner moved in or out of the pool, or null when nobody was. */
export function poolMovesOf(settings: unknown): PoolMoves | null {
  const all = Object.values(commishOverrides(settings).players).filter((p) => p.pool);
  if (!all.length) return null;
  return { in: new Set(all.filter((p) => p.pool === "in").map((p) => p.playerId)), out: new Set(all.filter((p) => p.pool === "out").map((p) => p.playerId)) };
}

/** Earned positions with the commissioner's on top. A player the map does not hold stays out of it. */
export function applyPositionOverrides(earned: Map<string, string[]>, settings: unknown): Map<string, string[]> {
  const players = Object.values(commishOverrides(settings).players).filter((p) => p.positions);
  if (!players.length) return earned;
  const out = new Map(earned);
  for (const p of players) if (out.has(p.playerId)) out.set(p.playerId, p.positions!);
  return out;
}

/** Rows that print a player's positions, with the commissioner's on top and the row marked (`posOverride`), so a room can say so. */
export function withOverridePositions<T extends { positions?: string[] | null }>(rows: readonly T[], settings: unknown, idOf: (row: T) => string): (T & { posOverride?: boolean })[] {
  if (!Object.keys(commishOverrides(settings).players).length) return [...rows];
  return rows.map((r) => {
    const positions = positionOverrideOf(settings, idOf(r));
    return positions ? { ...r, positions, posOverride: true } : r;
  });
}

export function playerOverrideProblem(input: { positions?: unknown; pool?: unknown; reason?: unknown }): string | null {
  const positions = input.positions == null ? null : input.positions;
  if (positions != null) {
    if (!Array.isArray(positions) || !positions.length) return "Pick at least one position.";
    if (positions.some((p) => !OVERRIDE_POSITIONS.includes(String(p)))) return "That is not a position.";
    if (new Set(positions).size !== positions.length) return "Each position counts once.";
  }
  if (input.pool != null && input.pool !== "in" && input.pool !== "out") return "A player is in the pool or out of it.";
  if (positions == null && input.pool == null) return "Change his positions, his pool status or both.";
  return reasonProblem(input.reason);
}

/** "Plays 1B, 3B", "In the pool", "Plays SP, out of the pool". */
export function playerOverrideChange(o: Pick<PlayerOverride, "positions" | "pool">): string {
  const pool = o.pool === "in" ? "in the pool" : o.pool === "out" ? "out of the pool" : null;
  const text = [o.positions ? `plays ${o.positions.join(", ")}` : null, pool].filter(Boolean).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a player's marker says: the override, then the reason. */
export const playerOverrideNote = (o: PlayerOverride): string => `Commissioner override: ${playerOverrideChange(o)} in this league (${o.reason})`;

// ── An archived season ──────────────────────────────────────────────────────

/** A past head-to-head points season's rows: points for comes from its games, so a team's own points adjustment goes on here. */
export function historyRowsAdjusted<T extends { format?: string; rows: { franchiseId?: string | null; pointsFor?: number | null }[] }>(standings: T, list: readonly TeamAdjustment[]): T {
  const points = list.filter((a) => a.field === "points");
  if (standings.format !== "h2h_points" || !points.length) return standings;
  return { ...standings, rows: standings.rows.map((r) => {
    const add = points.filter((a) => a.franchiseId === r.franchiseId).reduce((s, a) => s + Number(a.amount), 0);
    return add && r.pointsFor != null ? { ...r, pointsFor: cents(r.pointsFor + add) } : r;
  }) };
}

export interface RecordDelta { w?: number; l?: number; t?: number; points?: number }

/** What a change made to a team's archived line: a win moves a record, and points move only a season-points line. */
export function teamAdjustmentDelta(a: Pick<TeamAdjustment, "field" | "amount">, format: string | null | undefined): RecordDelta {
  if (a.field === "wins") return { w: Number(a.amount) };
  return format === "h2h_points" || format === "h2h_categories" ? {} : { points: Number(a.amount) };
}

/** Each side's record change when a stored result goes from `from` to `to`. */
export function matchupRecordDelta(from: Record<string, any>, to: Record<string, any>, mode: H2HMode): { a: RecordDelta; b: RecordDelta } {
  const was = matchupRecord(from, mode), now = matchupRecord(to, mode);
  const w = now.w - was.w, l = now.l - was.l, t = now.t - was.t;
  return { a: { w, l, t }, b: { w: l, l: w, t } };
}

/**
 * An archive's standings lines with a team's numbers moved, for a change to a season already written to the archive.
 * The order stays as the season closed: the rank, the playoffs and the awards were settled on the numbers of that day.
 * A line that reads as neither a record nor points is left alone.
 */
export function archiveLinesAfter(lines: unknown, franchiseId: string, delta: RecordDelta): unknown {
  if (!Array.isArray(lines)) return lines;
  return (lines as ArchiveLine[]).map((l) => {
    if (l?.franchiseId !== franchiseId) return l;
    const parsed = parseArchiveLine(l.line);
    if (parsed?.kind === "record" && (delta.w || delta.l || delta.t)) return { ...l, line: recordLine(Math.max(0, parsed.wins + (delta.w ?? 0)), Math.max(0, parsed.losses + (delta.l ?? 0)), Math.max(0, parsed.ties + (delta.t ?? 0))) };
    if (parsed?.kind === "points" && delta.points) return { ...l, line: pointsLine(cents(parsed.points + delta.points)) };
    return l;
  });
}

// ── Waiver Dates ────────────────────────────────────────────────────────────

/** The longest a commissioner can keep a player on waivers from now. */
export const WAIVER_DATE_MAX_DAYS = 60;

/**
 * The overrides that can still change a player's status at `nowMs`. Once both the commissioner's time and the hold he
 * replaced have passed, the player is a free agent either way, so an older one needs no reading.
 */
export function liveWaiverOverrides(settings: unknown, nowMs: number): WaiverDateOverride[] {
  return Object.values(commishOverrides(settings).waivers ?? {}).filter((o) => Math.max(o.until ? Date.parse(o.until) : 0, o.was ? Date.parse(o.was) : 0) > nowMs);
}

/**
 * Who is on waivers and until when (playerId to clears-at ms) with the commissioner's dates on top. `lastDropMs` is the
 * newest drop of each overridden player: a drop after the override is a new stint and keeps the league's own hold.
 * Cleared, or past his time, he is a free agent; otherwise he waits until the commissioner's time. Every waiver mode
 * reads the same map (playersOnWaivers), so claims, adds and runs all follow it.
 */
export function applyWaiverOverrides(held: ReadonlyMap<string, number>, overrides: readonly WaiverDateOverride[], lastDropMs: ReadonlyMap<string, number>, nowMs: number): Map<string, number> {
  const out = new Map(held);
  for (const o of overrides) {
    const dropped = lastDropMs.get(o.playerId);
    if (dropped != null && dropped > Date.parse(o.at)) continue;
    const until = o.until ? Date.parse(o.until) : null;
    if (until != null && until > nowMs) out.set(o.playerId, until);
    else out.delete(o.playerId);
  }
  return out;
}

/** The players whose waiver status shows as the commissioner's: their override is in effect right now. */
export function waiverSetIds(settings: unknown, held: ReadonlyMap<string, number>, nowMs: number): Set<string> {
  return new Set(liveWaiverOverrides(settings, nowMs).filter((o) => (o.until ? held.get(o.playerId) === Date.parse(o.until) : !held.has(o.playerId))).map((o) => o.playerId));
}

/** The words every screen marks the player with. */
export const WAIVERS_SET_LINE = "Waivers set by the commissioner";

export interface WaiverDateInput { playerId?: unknown; clear?: unknown; until?: unknown; reason?: unknown }

/** What a Waiver Dates save refuses, or null. `heldUntilMs` is when his own hold ends, if he is on waivers. */
export function waiverOverrideProblem(input: WaiverDateInput, nowMs: number, heldUntilMs: number | null): string | null {
  if (input.clear === true) {
    if (heldUntilMs == null) return "He is not on waivers. Pick a date to put him on waivers.";
  } else {
    const at = typeof input.until === "string" ? Date.parse(input.until) : NaN;
    if (!Number.isFinite(at)) return "Pick the date and time he clears waivers.";
    if (at <= nowMs) return "Pick a time from now on. To make him a free agent now, choose Free Agent Now.";
    if (at > nowMs + WAIVER_DATE_MAX_DAYS * 86_400_000) return `Pick a time within ${WAIVER_DATE_MAX_DAYS} days.`;
  }
  return reasonProblem(input.reason);
}

const etStamp = (iso: string) => fmtWhenEt(iso, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** "Free agent now", "On waivers until Tue, Dec 15, 3:00 AM ET". */
export const waiverOverrideChange = (o: Pick<WaiverDateOverride, "until">): string => (o.until ? `On waivers until ${etStamp(o.until)}` : "Free agent now");

/** The league chat line and the activity line. */
export const waiverOverrideNote = (o: WaiverDateOverride): string => `${WAIVERS_SET_LINE}: ${o.name}, ${waiverOverrideChange(o).charAt(0).toLowerCase()}${waiverOverrideChange(o).slice(1)} (${o.reason})`;

export const waiverWasWords = (wasIso: string | null): string => (wasIso ? `on waivers until ${etStamp(wasIso)}` : "a free agent");

// ── Move Counts ─────────────────────────────────────────────────────────────

export const MOVE_COUNT_MAX = 50;

export interface MoveCounterOption { counter: MoveCounter; window: MoveWindow; key: string; label: string; limit: number }

/**
 * The counts this league limits, each one a counter and a window: Adds per Week, Waiver Claims per Season and so on, in
 * the league's own period words. Empty when the league has no add limits on.
 */
export function moveCounterOptions(settings: unknown): MoveCounterOption[] {
  const t = resolveRules((settings as any)?.rules).transactions;
  const period = periodOf(settings);
  const rows: [MoveCounter, MoveWindow, number, string][] = [
    ["adds", "week", t.weeklyLimit, periodLimitLabel("addsPerWeek", period)], ["adds", "season", t.seasonLimit, "Adds per Season"],
    ["faAdds", "week", t.faWeeklyLimit, periodLimitLabel("faAddsPerWeek", period)], ["faAdds", "season", t.faSeasonLimit, "Free Agent Adds per Season"],
    ["claims", "week", t.claimWeeklyLimit, periodLimitLabel("claimsPerWeek", period)], ["claims", "season", t.claimSeasonLimit, "Waiver Claims per Season"],
  ];
  return rows.filter(([, , limit]) => limit > 0).map(([counter, window, limit, label]) => ({ counter, window, key: `${counter}:${window}`, label, limit }));
}

/** Why a league takes no Move Counts, or null. */
export function moveCountsRefused(league: { kind?: string | null; settings?: unknown }): string | null {
  return overridesRefused(league) ?? (moveCounterOptions(league.settings).length ? null : "This league has no add limits. Turn one on under Add Limits first.");
}

/** The sum of a team's adjustments on one count for one window: the period starting `period`, or the season `period`. */
export function moveCountAdjustment(settings: unknown, franchiseId: string, counter: MoveCounter, window: MoveWindow, period: string | number): number {
  return (commishOverrides(settings).moveCounts ?? []).filter((m) => m.franchiseId === franchiseId && m.counter === counter && m.window === window && String(m.period) === String(period)).reduce((s, m) => s + Number(m.amount), 0);
}

/** A count as the limits read it: what the moves made, moved by the commissioner, never below 0. */
export const adjustedMoveCount = (made: number, adjustment: number): number => Math.max(0, made + adjustment);

/** What a Move Counts save refuses, or null. `used` is the count as it reads right now. */
export function moveCountProblem(input: { counter?: unknown; window?: unknown; amount?: unknown; reason?: unknown }, options: readonly MoveCounterOption[], used: number | null): string | null {
  if (!options.some((o) => o.counter === input.counter && o.window === input.window)) return "This league does not limit that count.";
  const n = Number(input.amount);
  if (input.amount == null || input.amount === "" || !Number.isInteger(n) || n === 0) return "Enter a whole number that is not zero.";
  if (Math.abs(n) > MOVE_COUNT_MAX) return `A change can move at most ${MOVE_COUNT_MAX}.`;
  if (used != null && used + n < 0) return `The team has used ${used}, so it can get back at most ${used}.`;
  return reasonProblem(input.reason);
}

const COUNTER_WORDS: Record<MoveCounter, [string, string]> = { adds: ["add", "adds"], faAdds: ["free agent add", "free agent adds"], claims: ["waiver claim", "waiver claims"] };

/** "Aces: 1 add given back this week", "Bees: 2 waiver claims counted this season". */
export function moveCountChange(m: Pick<MoveCountAdjustment, "counter" | "window" | "amount" | "teamName">, thisPeriod = "this week"): string {
  const n = Math.abs(Number(m.amount));
  const [one, many] = COUNTER_WORDS[m.counter];
  return `${m.teamName}: ${n} ${n === 1 ? one : many} ${Number(m.amount) < 0 ? "given back" : "counted"} ${m.window === "week" ? thisPeriod : "this season"}`;
}

export const moveCountNote = (m: MoveCountAdjustment, thisPeriod?: string): string => `Commissioner change to move counts: ${moveCountChange(m, thisPeriod)} (${m.reason})`;
