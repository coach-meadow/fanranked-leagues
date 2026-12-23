import { SPORTS } from "../constants/sports";
import { outsideMock } from "./outsideMock";
import { rankValue } from "../rankValue";
import { teamName } from "./bots";
import { humanOveralls, isUserPick, teamPicks } from "./engine";
import { needsMeter, userRoster, type NeedsMeter } from "./needs";
import { rankBand } from "./pickImpact";
import { buildTierIndex, type TierIndex } from "./tiers";
import type { DraftState, PickGrade, PoolPlayer, TeamGrade } from "./types";
import { draftSport, rosterless } from "./types";
import { roomImpactBaseline, roomImpactModel, roomStandings, type RoomStandingRow } from "./formatImpact";
import type { ImpactSummary, ProjectionBook } from "./pickImpact";
import { BEST_BALL_WEEKS, bestBallModel } from "./bestBall";
import { liveTeamProjections } from "./liveRoom";
import { gradingField, primaryDelta } from "./grades";
import { isCategoryFormat } from "./scoring";
import { fmtMoney, fmtValue } from "../hosted/money";

/** One sale read against value. */
export interface SaleRead {
  overall: number;
  playerId: string;
  teamIndex: number | null;
  price: number;
  value: number;
  /** value - price: positive a bargain, negative an overpay. */
  gain: number;
}

/**
 * Mock Draft v2 item 8, the recap analytics: value vs the board per pick with
 * tier context (steals and reaches), a roster-construction summary, positional
 * strength vs the league median, and a rank-based roster-strength ranking of
 * every team in the room. Pure, RNG-free, both sports (positions and slot
 * keys come from the config and SportDef, never literals). The recap
 * component renders these; nothing here touches the DOM.
 *
 * "Strength" is deliberately not called a projection: it prices each roster
 * on the site's rank -> value curve (shared/rankValue.ts) over market rank,
 * consensus rank and ADP. Baseball's projected standings come from the
 * in-house ROS engine through the server (standings.ts); football never gets
 * projections, only this strength ranking.
 */

// ---------------------------------------------------------------------------
// Projected standings

/** The recap's projected standings: every team's line, and the user's own summary (category ranks, points, finish). */
export interface RecapProjection {
  standings: RoomStandingRow[];
  mine: ImpactSummary;
  /** Index of the user's team. */
  me: number;
  /** A best ball points league: the counted weekly lineup the standings are scored on (Lineup Pts). Absent or null
   *  where every drafted player's points count. */
  bestBallLineup?: Record<string, number> | null;
}

/**
 * Projected standings for a finished baseball draft, from the same Frank lines and baseline the room's Pick Impact
 * reads (formatImpact.ts), so the recap and the room agree. A best ball points league (config.bestBallLineup) is
 * scored as the Live Draft room scores it: each team's best weekly lineup over the season (liveRoom.ts
 * liveTeamProjections on bestBall.ts), not the sum of all its players, since the host counts only the lineup. Null
 * when Frank has no lines for this board.
 */
export function recapProjection(state: DraftState, book: ProjectionBook, dollars: ReadonlyMap<string, number>): RecapProjection | null {
  if (!book.size) return null;
  const model = roomImpactModel(book, dollars, state.config);
  if (!model) return null;
  const base = roomImpactBaseline(state, model);
  const lineup = state.config.bestBallLineup ?? null;
  const weights = model.scoring && !isCategoryFormat(model.scoring.format) ? model.scoring.weights ?? null : null;
  if (lineup && weights) {
    const bestBall = bestBallModel({ pool: state.pool, ledger: model.book, weights, teams: state.config.teams, rules: { slots: { ...lineup }, weeks: BEST_BALL_WEEKS } });
    const standings = liveTeamProjections({ state, ledger: model.book, weights, bestBall })
      .map((r): RoomStandingRow => ({ teamIndex: r.teamIndex, points: r.lineupPts ?? r.projPts, finish: r.rank }));
    const mine = standings.find((r) => r.teamIndex === base.me);
    if (mine) {
      const summary: ImpactSummary = { ...base.before, pointsBefore: mine.points, pointsAfter: mine.points, pointsGain: 0, finishBefore: mine.finish, finishAfter: mine.finish, finishChange: 0 };
      return { standings, mine: summary, me: base.me, bestBallLineup: lineup };
    }
  }
  return { standings: roomStandings(base), mine: base.before, me: base.me, bestBallLineup: null };
}

/** The standings' points by team index (the list grades.ts gradeAllTeams blends in). */
export function standingsPoints(standings: readonly RoomStandingRow[]): number[] {
  const out: number[] = new Array(standings.length).fill(0);
  for (const r of standings) out[r.teamIndex] = r.points;
  return out;
}

// ---------------------------------------------------------------------------
// Steals and reaches with tier context

export interface RecapPickNote {
  overall: number;
  round: number;
  playerId: string;
  name: string;
  position: string;
  /** Best-lens delta (max of vs ADP / vs consensus), the grader's primary. */
  delta: number;
  note: PickGrade["note"];
  /** Position tier (primary-position view), null when the pool had no signal. */
  tier: number | null;
  /** The pick number the board priced him at (consensus, else ADP). */
  price: number | null;
  /** "SS tier 3, priced #72" */
  context: string;
}

/**
 * The best value picks and the worst reaches among the graded picks, each with
 * the player's position tier and board price. `limit` per side (default 3).
 * Only picks the grader noted as steal/value (steals) or reach/big-reach
 * (reaches) qualify, so a fair draft can come back with empty lists.
 */
export function stealsAndReaches(
  state: DraftState,
  grade: TeamGrade,
  opts: { limit?: number; index?: TierIndex } = {},
): { steals: RecapPickNote[]; reaches: RecapPickNote[] } {
  const limit = opts.limit ?? 3;
  const index = opts.index ?? buildTierIndex(state);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const teams = state.config.teams;
  const rows: RecapPickNote[] = [];
  for (const g of grade.picks) {
    const delta = primaryDelta(g);
    if (delta == null || !g.note || g.note === "fair") continue;
    const p = byId.get(g.playerId);
    if (!p) continue;
    const tier = index.byPlayer.get(p.id)?.tier ?? null;
    const price = p.consensusRank ?? p.adp ?? null;
    const parts: string[] = [];
    if (tier != null) parts.push(`${p.position} tier ${tier}`);
    if (price != null) parts.push(`priced #${Math.round(price)}`);
    rows.push({
      overall: g.overall,
      round: Math.floor((g.overall - 1) / teams) + 1,
      playerId: p.id,
      name: p.name,
      position: p.position,
      delta,
      note: g.note,
      tier,
      price,
      context: parts.join(", "),
    });
  }
  return biggestEachWay(rows, limit);
}

/** The biggest gains and the biggest losses, `limit` of each; ties go to the earlier pick. */
function biggestEachWay(rows: RecapPickNote[], limit: number): { steals: RecapPickNote[]; reaches: RecapPickNote[] } {
  const steals = rows.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta || a.overall - b.overall).slice(0, limit);
  const reaches = rows.filter((r) => r.delta < 0).sort((a, b) => a.delta - b.delta || a.overall - b.overall).slice(0, limit);
  return { steals, reaches };
}

/** A buy this far over his value is a big reach (dollars). */
export const AUCTION_BIG_REACH = 10;

/**
 * An auction's Steals and Reaches: the
 * viewer's buys read price against value (auctionValues.ts saleReads, the gain in dollars where a snake draft's delta is
 * in picks). A steal is a buy under his value, a reach one over it, a big reach AUCTION_BIG_REACH or more over. `limit`
 * per side (default 3), biggest first.
 */
export function auctionStealsAndReaches(
  state: Pick<DraftState, "pool" | "config">,
  reads: readonly SaleRead[],
  opts: { limit?: number } = {},
): { steals: RecapPickNote[]; reaches: RecapPickNote[] } {
  const limit = opts.limit ?? 3;
  const me = state.config.userTeams[0] ?? 0;
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const teams = Math.max(1, state.config.teams);
  const rows: RecapPickNote[] = [];
  for (const r of reads) {
    if (r.teamIndex !== me || r.gain === 0) continue;
    const p = byId.get(r.playerId);
    if (!p) continue;
    rows.push({
      overall: r.overall,
      round: Math.floor((r.overall - 1) / teams) + 1,
      playerId: p.id,
      name: p.name,
      position: p.position,
      delta: r.gain,
      note: r.gain > 0 ? "steal" : r.gain <= -AUCTION_BIG_REACH ? "big-reach" : "reach",
      tier: null,
      price: r.price,
      context: `paid ${fmtMoney(r.price)}, worth ${fmtValue(r.value)}`,
    });
  }
  return biggestEachWay(rows, limit);
}

// ---------------------------------------------------------------------------
// Roster construction

export interface PositionCount {
  position: string;
  count: number;
  /** Round of the first pick at the position (null when none). */
  firstRound: number | null;
}

export interface RosterConstruction {
  /** Positions in the sport's roster order, zero counts omitted; PICK assets last. */
  positions: PositionCount[];
  needs: NeedsMeter;
  /** "2 C · 2 1B · 7 OF · 7 SP · 2 RP" */
  line: string;
  /** "Starters 9/9, bench 6/6" style line. */
  fillLine: string;
}

export function rosterConstruction(state: DraftState): RosterConstruction {
  const sport = draftSport(state.config);
  const order: readonly string[] = SPORTS[sport].rosterPositions;
  const roster = userRoster(state);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const firstRound = new Map<string, number>();
  for (const pk of [...state.picks].sort((a, b) => a.overall - b.overall)) {
    if (!isUserPick(state, pk)) continue;
    const pos = byId.get(pk.playerId)?.position;
    if (pos && !firstRound.has(pos)) firstRound.set(pos, pk.round);
  }
  const counts = new Map<string, number>();
  for (const p of roster) counts.set(p.position, (counts.get(p.position) ?? 0) + 1);
  const known = new Set(order);
  const keys = [...order, ...Array.from(counts.keys()).filter((k) => !known.has(k) && k !== "PICK"), ...(counts.has("PICK") ? ["PICK"] : [])];
  const positions: PositionCount[] = [];
  for (const pos of keys) {
    const n = counts.get(pos) ?? 0;
    if (n <= 0) continue;
    positions.push({ position: pos, count: n, firstRound: firstRound.get(pos) ?? null });
  }
  const needs = needsMeter(state, roster);
  const line = positions.map((p) => `${p.count} ${p.position === "PICK" ? "pick" + (p.count === 1 ? "" : "s") : p.position}`).join(" · ");
  const fillLine = needs.startersTotal > 0
    ? `Starters ${needs.startersFilled}/${needs.startersTotal}${needs.bench ? `, bench ${needs.bench.filled}/${needs.bench.total}` : ""}`
    : `${roster.length} player${roster.length === 1 ? "" : "s"} drafted`;
  return { positions, needs, line, fillLine };
}

// ---------------------------------------------------------------------------
// Positional strength vs the league median

export interface PositionStrengthRow {
  position: string;
  userScore: number;
  bestScore: number;
  medianScore: number;
  /** userScore relative to the median, as a signed percentage (0 = at the median). */
  vsMedianPct: number;
  /** 1 = strongest group in the room at this position. */
  rank: number;
}

/** The board rank a player is priced at for strength math: market first for
 *  football (dynasty/redraft trade value), consensus first for baseball. */
export function strengthRank(p: PoolPlayer, sport: string | undefined): number | null {
  return sport === "baseball"
    ? p.consensusRank ?? p.adp ?? p.marketRank ?? null
    : p.marketRank ?? p.consensusRank ?? p.adp ?? null;
}

/**
 * Each team's top-k players per position on the value curve (k = the
 * position's dedicated starters, min 1, plus one bench body so depth counts a
 * little), then your group against the room's best and median. Baseball: the sport's dedicated positions (C, 1B, 2B, 3B, SS,
 * OF, SP, RP; P slots count for SP and RP as half each). Rookie drafts, and
 * first-year and supplemental drafts (rosters filled before them), have no
 * roster shape and return [].
 */
export function positionStrengthVsLeague(state: DraftState, userTeam: number): PositionStrengthRow[] {
  if (rosterless(state.config)) return [];
  const sport = draftSport(state.config);
  const slots = state.config.slots;
  const candidates: readonly string[] = sport === "baseball" ? SPORTS.baseball.dedicatedPositions : outsideMock().strengthPositions;
  const positions = candidates.filter((pos) => state.pool.some((p) => p.position === pos));
  const kFor = (pos: string): number => {
    let k = slots[pos] ?? 0;
    if (sport === "baseball" && (pos === "SP" || pos === "RP")) k += Math.ceil((slots.P ?? 0) / 2);
    return Math.max(1, k);
  };
  const scores: Array<Record<string, number>> = [];
  for (let t = 0; t < state.config.teams; t++) {
    const roster = teamPicks(state, t);
    const row: Record<string, number> = {};
    for (const pos of positions) {
      const ranked = roster
        .filter((p) => p.position === pos)
        .map((p) => {
          const r = strengthRank(p, sport);
          return r == null ? 0 : rankValue(r);
        })
        .sort((a, b) => b - a)
        .slice(0, kFor(pos) + 1);
      row[pos] = ranked.reduce((s, v) => s + v, 0);
    }
    scores.push(row);
  }
  return positions.map((pos) => {
    const all = scores.map((s) => s[pos] ?? 0);
    const sorted = [...all].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const user = scores[userTeam]?.[pos] ?? 0;
    const best = sorted[sorted.length - 1] ?? 0;
    const rank = 1 + all.filter((v) => v > user).length;
    const vsMedianPct = median > 0 ? Math.round(((user - median) / median) * 100) : 0;
    return { position: pos, userScore: user, bestScore: best, medianScore: median, vsMedianPct, rank };
  });
}

// ---------------------------------------------------------------------------
// Rank-based roster strength ranking (every team)

export interface StrengthRow {
  teamIndex: number;
  name: string;
  /** Sum of the value curve over the team's starting lineup (best fill). */
  score: number;
  rank: number;
  isUser: boolean;
}

/** Baseball lineup value: the roster's top N players by value where N = the
 *  starting seats (multi-eligibility makes exact seating overkill for a
 *  strength read; the needs meter handles seats). */
function baseballLineupValue(roster: PoolPlayer[], slots: Record<string, number>, sport: string | undefined): number {
  const starters = Object.entries(slots).reduce((sum, [k, n]) => sum + (k === "BN" ? 0 : n), 0);
  const values = roster
    .filter((p) => p.position !== "PICK")
    .map((p) => {
      const r = strengthRank(p, sport);
      return r == null ? 0 : rankValue(r);
    })
    .sort((a, b) => b - a)
    .slice(0, Math.max(1, starters));
  return values.reduce((s, v) => s + v, 0);
}

/**
 * Every team ranked by the value of its best starting lineup on the rank ->
 * value curve. Rookie, first-year and supplemental drafts (no lineup) rank
 * by the whole haul.
 */
export function strengthStandings(state: DraftState): StrengthRow[] {
  const sport = draftSport(state.config);
  const rows: StrengthRow[] = [];
  const humanSet = new Set(state.config.userTeams);
  for (let t = 0; t < state.config.teams; t++) {
    const roster = state.config.userPicks?.length && humanSet.has(t)
      ? state.picks.filter((pk) => humanOveralls(state).includes(pk.overall)).map((pk) => state.pool.find((p) => p.id === pk.playerId)!).filter(Boolean)
      : teamPicks(state, t);
    let score: number;
    if (rosterless(state.config)) {
      score = roster.reduce((s, p) => {
        const r = strengthRank(p, sport);
        return s + (r == null ? 0 : rankValue(r));
      }, 0);
    } else {
      score = sport === "baseball"
        ? baseballLineupValue(roster, state.config.slots, sport)
        : outsideMock().lineupValue(roster, state.config.slots, (p) => {
            const r = strengthRank(p, sport);
            return r == null ? 0 : rankValue(r);
          });
    }
    rows.push({ teamIndex: t, name: teamName(state, t), score: Math.round(score * 10) / 10, rank: 0, isUser: humanSet.has(t) });
  }
  const order = [...rows].sort((a, b) => b.score - a.score || a.teamIndex - b.teamIndex);
  order.forEach((r, i) => { r.rank = i + 1; });
  return rows.sort((a, b) => a.rank - b.rank);
}

// ---------------------------------------------------------------------------
// The experts' pick at each of yours (moved from client/src/lib/mockDraft/analysis.ts, Dec 2 2026)

/**
 * For each requested overall pick, the expert-consensus best player still on
 * the board at that moment (ADP fallback for unranked names). If you took
 * that exact player, the alternative IS your pick: the UI shows a check.
 * A first-year, supplemental or keeper draft only offers players its own
 * pool held (grades.ts gradingField): a first-year draft's expert pick is a
 * first-year player, never a veteran nobody rostered.
 */
export function expertAlternatives(state: DraftState, overalls: number[]): Record<number, string> {
  const want = new Set(overalls);
  const takenBefore = new Set<string>();
  const kept = new Set(Object.values(state.keepers ?? {}));
  const field = gradingField(state);
  const out: Record<number, string> = {};

  const board = [...state.pool]
    .filter((p) => p.position !== "PICK" && !kept.has(p.id) && (!field || field.has(p.id)))
    .sort((a, b) => {
      const ar = a.consensusRank ?? a.adp ?? a.marketRank ?? Infinity;
      const br = b.consensusRank ?? b.adp ?? b.marketRank ?? Infinity;
      return ar - br || a.id.localeCompare(b.id);
    });

  const picksInOrder = [...state.picks].sort((a, b) => a.overall - b.overall);
  for (const pk of picksInOrder) {
    if (want.has(pk.overall)) {
      const best = board.find((p) => !takenBefore.has(p.id));
      if (best) out[pk.overall] = best.id;
    }
    takenBefore.add(pk.playerId);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Baseball roster balance (moved from the recap's RosterBalanceCard, Dec 2 2026)

/** A baseball roster's hitters and pitchers, and the pitchers split into SP and RP (the recap's Roster Balance). */
export function rosterBalance(roster: readonly Pick<PoolPlayer, "position">[]): { hitters: number; pitchers: number; sp: number; rp: number } {
  const pitchers = roster.filter((p) => p.position === "SP" || p.position === "RP");
  const sp = pitchers.filter((p) => p.position === "SP").length;
  return { hitters: roster.length - pitchers.length, pitchers: pitchers.length, sp, rp: pitchers.length - sp };
}

// ---------------------------------------------------------------------------
// Category highlights (the league draft room's recap, Nov 1 2026)

/**
 * A roster's standout categories for the recap's one line ("Strongest Categories: SB 1st, HR 2nd · Watch: SV 9th"):
 * up to three in the top third of the room, best first, and up to two to watch in the bottom third, worst first
 * (rankBand's thirds). Ties keep the categories' own order. Either list can be empty.
 */
export function categoryHighlights<T extends { rankBefore: number }>(cats: readonly T[], teams: number): { strong: T[]; watch: T[] } {
  const at = (c: T) => cats.indexOf(c);
  const strong = cats.filter((c) => rankBand(c.rankBefore, teams) === "top").sort((a, b) => a.rankBefore - b.rankBefore || at(a) - at(b)).slice(0, 3);
  const watch = cats.filter((c) => rankBand(c.rankBefore, teams) === "low").sort((a, b) => b.rankBefore - a.rankBefore || at(a) - at(b)).slice(0, 2);
  return { strong, watch };
}
