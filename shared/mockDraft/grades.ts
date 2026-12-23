import { countRoster, rosterEligibility, baseballUnfilledStarters } from "./roster";
import type { DraftState, PickGrade, PoolPlayer, TeamGrade } from "./types";
import { rosterless } from "./types";
import { humanOveralls, teamPicks } from "./engine";
import { bestBallFill } from "./bestBall";
import { outsideMock, takenLate } from "./outsideMock";
import { isCategoryFormat } from "./scoring";
import type { DraftConfig } from "./types";

/**
 * Draft grades — the recap's centerpiece and the thing no other simulator
 * has: every pick judged against BOTH the room's price (ADP) and the expert
 * consensus, with the letter grade weighting early rounds heaviest.
 */

function noteFor(delta: number | null, overall: number): PickGrade["note"] {
  if (delta == null) return null;
  const stealBar = Math.max(6, overall * 0.25);
  const valueBar = Math.max(3, overall * 0.1);
  if (delta >= stealBar) return "steal";
  if (delta >= valueBar) return "value";
  if (delta <= -stealBar) return "big-reach";
  if (delta <= -valueBar) return "reach";
  return "fair";
}

/** Pick assets and late positions stay unverdicted. */
const ungraded = (position: string) => position === "PICK" || takenLate(position);

/**
 * The players a followed draft that is not a regular draft (config.draftKind) is graded against: every pool player no
 * kept slot took, and in a first-year draft only the first-year class plus anyone the draft took (a draftee outside the
 * class still gets a place). Null for a regular draft, graded against the whole board as every mock is.
 */
export function gradingField(state: DraftState): Set<string> | null {
  const kind = state.config.draftKind;
  if (!kind) return null;
  const kept = new Set(Object.values(state.keepers ?? {}));
  const drafted = new Set(state.picks.filter((pk) => !state.keepers?.[pk.overall]).map((pk) => pk.playerId));
  const field = new Set<string>();
  for (const p of state.pool) {
    if (p.position === "PICK" || kept.has(p.id)) continue;
    if (kind === "first-year" && !p.fypd && !drafted.has(p.id)) continue;
    field.add(p.id);
  }
  return field;
}

export interface DraftExpectations {
  /** The pick each player was expected at on the board (`adp`). */
  board: Map<string, number>;
  /** The pick each player was expected at on the expert consensus. */
  consensus: Map<string, number>;
}

const expectationsCache = new WeakMap<DraftState, DraftExpectations | null>();

/**
 * Where a followed draft that is not a regular draft expected each player to go. The grading field is ranked
 * on the board and on the expert consensus, and each rank lands on the draft's real picks in order, kept slots skipped:
 * the best first-year player left is expected at the first real pick. Ranks past the last pick run on one a pick.
 * Players without a rank get none. Null for a regular draft.
 */
export function draftExpectations(state: DraftState): DraftExpectations | null {
  const cached = expectationsCache.get(state);
  if (cached !== undefined) return cached;
  const field = gradingField(state);
  let out: DraftExpectations | null = null;
  if (field) {
    const real: number[] = [];
    for (let o = 1; o <= state.config.teams * state.config.rounds; o++) if (!state.keepers?.[o]) real.push(o);
    const at = (i: number) => (i < real.length ? real[i] : (real[real.length - 1] ?? 0) + i - real.length + 1);
    const players = state.pool.filter((p) => field.has(p.id));
    const place = (rank: (p: (typeof players)[number]) => number | null | undefined) => {
      const ranked = players.filter((p) => rank(p) != null).sort((a, b) => rank(a)! - rank(b)! || a.id.localeCompare(b.id));
      return new Map(ranked.map((p, i) => [p.id, at(i)]));
    };
    out = { board: place((p) => p.adp), consensus: place((p) => p.consensusRank) };
  }
  expectationsCache.set(state, out);
  return out;
}

/** A pick's distance from where the board and the expert consensus put the player: positive = value. A first-year,
 *  supplemental or keeper draft measures against its own pool at its own pick numbers (draftExpectations). */
function pickDeltas(
  state: DraftState,
  overall: number,
  p: { id: string; adp: number | null; consensusRank: number | null },
): { vsAdp: number | null; vsConsensus: number | null } {
  const expected = draftExpectations(state);
  const adp = expected ? expected.board.get(p.id) ?? null : p.adp;
  const consensus = expected ? expected.consensus.get(p.id) ?? null : p.consensusRank;
  return { vsAdp: adp != null ? overall - adp : null, vsConsensus: consensus != null ? overall - consensus : null };
}

/** The better of a pick's two lenses. A pick that's value on EITHER isn't a reach: you took what one board says is right,
 *  so every verdict, weight and callout reads this one number and none can contradict another. */
export const primaryDelta = ({ vsAdp, vsConsensus }: Pick<PickGrade, "vsAdp" | "vsConsensus">): number | null =>
  vsAdp != null && vsConsensus != null ? Math.max(vsAdp, vsConsensus) : vsConsensus ?? vsAdp;

/** One pick against the board. */
function gradePick(state: DraftState, overall: number, p: PoolPlayer): PickGrade {
  const deltas = pickDeltas(state, overall, p);
  return { overall, playerId: p.id, ...deltas, note: noteFor(primaryDelta(deltas), overall) };
}

/** A pick no verdict is given on. */
const ungradedPick = (overall: number, playerId: string): PickGrade => ({ overall, playerId, vsAdp: null, vsConsensus: null, note: null });

/** A set of graded picks as one average, early rounds counting most, with the value and the reaches it is made of. */
function weighPicks(picks: readonly PickGrade[], teams: number): { average: number; valuePoints: number; reachPoints: number } {
  let weighted = 0;
  let weightSum = 0;
  let valuePoints = 0;
  let reachPoints = 0;
  for (const g of picks) {
    const delta = primaryDelta(g);
    if (delta == null) continue;
    const round = Math.floor((g.overall - 1) / teams) + 1;
    const w = 1 / Math.sqrt(round); // round 1 counts ~3–4× round 12
    const clamped = Math.max(-24, Math.min(24, delta));
    weighted += clamped * w;
    weightSum += w;
    if (clamped > 0) valuePoints += clamped * w;
    else reachPoints += -clamped * w;
  }
  return { average: weightSum > 0 ? weighted / weightSum : 0, valuePoints, reachPoints };
}

/** The best and worst graded picks, for the callouts. */
function bestAndWorst(picks: readonly PickGrade[]): { bestPick: PickGrade | null; worstPick: PickGrade | null } {
  const graded = picks.filter((g) => primaryDelta(g) != null);
  if (!graded.length) return { bestPick: null, worstPick: null };
  return {
    bestPick: graded.reduce((a, b) => (primaryDelta(b)! > primaryDelta(a)! ? b : a)),
    worstPick: graded.reduce((a, b) => (primaryDelta(b)! < primaryDelta(a)! ? b : a)),
  };
}

export function gradePicks(state: DraftState, teamIndex: number): PickGrade[] {
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  return state.picks
    .filter((pk) => pk.teamIndex === teamIndex)
    .map((pk) => {
      const p = byId.get(pk.playerId)!;
      // Late positions live outside the value curve (their consensus ranks
      // aren't comparable to overall pick numbers), so they go unverdicted. Keeper
      // slots are locked-in before the draft, not decisions — same treatment.
      return ungraded(p.position) || state.keepers?.[pk.overall] ? ungradedPick(pk.overall, pk.playerId) : gradePick(state, pk.overall, p);
    });
}

const LETTERS: Array<[number, string]> = [
  [4, "A+"], [2.5, "A"], [1.5, "A-"], [0.75, "B+"], [0, "B"], [-0.75, "B-"],
  [-1.5, "C+"], [-2.5, "C"], [-3.5, "C-"], [-5, "D"],
];

/** A grade score as its letter: the first bar it clears, else F. Every grade (a team, a pick set, My HQ's average
 *  grade) reads its letter here. */
export function letterForScore(score: number): string {
  for (const [bar, l] of LETTERS) if (score >= bar) return l;
  return "F";
}

/**
 * A points league's grade is half pick value, half projected points. Pick value says how well
 * each pick was priced against ADP and the experts; in a points league the points are what win, so they carry the
 * other half.
 */
export const POINTS_GRADE_SHARE = 0.5;

/** Grade points for each 1% of projected points a team sits above or below the room's middle team. */
export const POINTS_GRADE_PER_PERCENT = 0.4;

/**
 * True where a draft's grade blends in projected points: a followed real draft of a baseball points league that is a
 * regular draft. Not a mock (its letter also prints on the share card and in My Drafts, which have no projections),
 * not a category league, and not a keeper, first-year or supplemental draft, where a team's points are mostly the
 * players it held before the draft.
 */
export function gradesOnPoints(config: Pick<DraftConfig, "sport" | "mode" | "scoring" | "draftKind">, followed: boolean): boolean {
  if (!followed || config.sport !== "baseball" || config.draftKind || rosterless(config)) return false;
  return !!config.scoring && !isCategoryFormat(config.scoring.format);
}

/**
 * Each team's projected points as a grade score, by team index: its percent above or below the room's middle team
 * (the median), POINTS_GRADE_PER_PERCENT a percent. The middle team scores 0, a B on its own. All zeros where the
 * room has no points to compare.
 */
export function pointsGradeScores(points: readonly number[]): number[] {
  const sorted = [...points].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = !sorted.length ? 0 : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return points.map((p) => (median > 0 ? ((p - median) / median) * 100 * POINTS_GRADE_PER_PERCENT : 0));
}

/** One team's grade. `pointsScore` (pointsGradeScores) blends projected points into the pick value, POINTS_GRADE_SHARE
 *  of the score; null grades on the picks alone, as every mock does. */
export function gradeTeam(state: DraftState, teamIndex: number, pointsScore: number | null = null): TeamGrade {
  const picks = gradePicks(state, teamIndex);
  const { average, valuePoints, reachPoints } = weighPicks(picks, state.config.teams);

  const roster = teamPicks(state, teamIndex);
  const counts = countRoster(roster);
  const s = state.config.slots;
  const isBaseball = state.config.sport === "baseball";
  // A rookie mock, and a first-year or supplemental draft (every roster filled before it), fill no lineup.
  const noLineup = rosterless(state.config);
  // A best ball league's lineup is its counted one (bestBall.ts bestBallFill): its slot list is every roster spot.
  const bestBall = !noLineup && state.config.bestBallLineup ? bestBallFill(state.config.bestBallLineup, roster) : null;
  const need = noLineup
    ? { total: 0 }
    : bestBall
      ? { total: bestBall.total - bestBall.filled }
      : isBaseball
        ? baseballUnfilledStarters(rosterEligibility(roster), s)
        : outsideMock().unfilledStarters(counts.byPosition, s);
  // Starters = every non-bench seat: whatever slot keys a baseball config carries.
  const startersTotal = bestBall
    ? bestBall.total
    : noLineup && state.config.mode !== "rookie"
    ? 0
    : isBaseball
    ? Object.entries(s).reduce((sum, [key, n]) => sum + (key === "BN" ? 0 : n), 0)
    : outsideMock().slotOrder.reduce((sum, key) => sum + (s[key] ?? 0), 0);
  const startersFilled = Math.max(0, startersTotal - need.total);

  let score = average;
  if (pointsScore != null) score = score * (1 - POINTS_GRADE_SHARE) + pointsScore * POINTS_GRADE_SHARE;
  // Holes in the starting lineup are graded hard. Seats past the draft's rounds are seats no team could fill (a host
  // that lists more starting spots than the draft has rounds), so nobody is docked for those.
  const outOfReach = Math.max(0, startersTotal - state.config.rounds);
  score -= Math.max(0, need.total - outOfReach) * 1.5;

  const letter = letterForScore(score);

  return {
    teamIndex,
    letter,
    score: Math.round(score * 100) / 100,
    valuePoints: Math.round(valuePoints * 10) / 10,
    reachPoints: Math.round(reachPoints * 10) / 10,
    startersFilled,
    startersTotal,
    ...bestAndWorst(picks),
    picks,
  };
}

/** Every team's grade. `points` (each team's projected points, by team index) blends them in where the caller has
 *  them and gradesOnPoints says the draft grades on them; a list that does not cover the room is ignored. */
export function gradeAllTeams(state: DraftState, points: readonly number[] | null = null): TeamGrade[] {
  const scores = points && points.length === state.config.teams ? pointsGradeScores(points) : null;
  return Array.from({ length: state.config.teams }, (_, t) => gradeTeam(state, t, scores ? scores[t] : null));
}

/** A team's Room Rank: its place among every team's grade score, best first (1 = the best grade in the room). */
export function roomRank(grades: readonly Pick<TeamGrade, "teamIndex" | "score">[], teamIndex: number): number {
  return grades.slice().sort((a, b) => b.score - a.score).findIndex((g) => g.teamIndex === teamIndex) + 1;
}

/**
 * The human's grade, by the picks the human actually owned: rookie
 * traded-pick drafts (`userPicks`) grade the controlled overalls, trades
 * included, as a pure value-vs-board selection (no roster shape); every other
 * draft grades the human's team, whose picks already carry the post-trade
 * owner (`DraftPick.teamIndex` is the owner, not the draft slot). The recap,
 * the OG card, My Drafts and the compare view all grade through this.
 */
export function gradeHuman(state: DraftState): TeamGrade {
  if (state.config.userPicks?.length) return gradeSelection(state, humanOveralls(state));
  return gradeTeam(state, state.config.userTeams[0] ?? 0);
}

/**
 * Grade an arbitrary set of overall picks — the "your picks" grade for
 * rookie drafts with traded-pick ownership, where the human's picks span
 * draft slots. Roster-completeness scoring doesn't apply (rookie drafts
 * have no roster shape), so this is pure value-vs-board.
 */
export function gradeSelection(state: DraftState, overalls: number[]): TeamGrade {
  const set = new Set(overalls);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const picks: PickGrade[] = state.picks
    .filter((pk) => set.has(pk.overall))
    .map((pk) => (state.keepers?.[pk.overall] ? ungradedPick(pk.overall, pk.playerId) : gradePick(state, pk.overall, byId.get(pk.playerId)!)));

  const { average: score, valuePoints, reachPoints } = weighPicks(picks, state.config.teams);
  return {
    teamIndex: -1,
    letter: letterForScore(score),
    score: Math.round(score * 100) / 100,
    valuePoints: Math.round(valuePoints * 10) / 10,
    reachPoints: Math.round(reachPoints * 10) / 10,
    startersFilled: 0,
    startersTotal: 0,
    ...bestAndWorst(picks),
    picks,
  };
}
