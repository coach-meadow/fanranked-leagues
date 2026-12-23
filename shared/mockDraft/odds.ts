import { roundOf } from "./order";
import {
  countRoster, rosterEligibility, baseballUnfilledStarters, baseballFillsStarter,
} from "./roster";
import {
  blendedRank, fallbackSigma, legalPositions, canPickPlayer, currentOverall, isUserOnClock, autopickChoose,
  ownerOf, userControls, humanOveralls, ownedOveralls, effectiveSlots,
} from "./engine";
import { outsideMock, takenLate } from "./outsideMock";
import type { BotProfile, DraftState, PoolPlayer } from "./types";
import { positionsOf } from "./types";
import { strategyBias } from "./strategyBias";

/**
 * "Will he be there?" survival odds for the mock-draft room (spec §2).
 *
 * Pure, deterministic and RNG-free: it reads `state` and never touches
 * `rngState`, so calling it any number of times leaves a replay identical.
 *
 * MODEL (final; calibrated by server/scripts/mockDraftOddsCalibration.ts)
 *
 *  For a player X and a target overall T, walk every CPU pick i between now
 *  and T (skipping the human's own picks and keeper slots). Each CPU pick is
 *  modeled the way `botChoose` really drafts:
 *
 *   - candidate set = that team's top CANDIDATE_WINDOW (40) legal players by
 *     the team's own blended rank (`blendedRank` with its weights), K/DST
 *     gated the same way (redraft: not before the last 4 rounds unless forced);
 *   - each candidate's mean = blend + the deterministic score adjustments the
 *     bot applies (need urgency -(2 + 0.35 round), bench-hoard +14, depth +3,
 *     positional-run panic -3), sigma = (adpStdev ?? max(2, 0.07 blend)) x
 *     temperament, exactly `botChoose`'s noise;
 *   - runs (`recentRun`) are the room's CURRENT run window faded by distance:
 *     the picks the bots have not made yet contribute nothing;
 *   - p_take(X at pick i) = P(X's noisy score is the minimum among the
 *     ORDER_WINDOW (12) strongest candidates by mean, weighted by each rival's
 *     probability of still being on the board at pick i). Independent
 *     normals; the argmin probability is the integral
 *       Int phi(x; m_X, s_X) Prod_k [1 - s_k Phi((x - m_k)/s_k)] dx
 *     evaluated with 16-node Gauss-Hermite quadrature (no sampling; Phi from
 *     a 1/128-step table), then rescaled so the expected number of picks at
 *     that slot is exactly 1;
 *   - every candidate's survival s <- s (1 - p_take); the next pick's board is
 *     built from those weights, so a player the room "should" have taken by
 *     pick i barely competes at pick i+1 (which is what makes the top-40 and
 *     top-12 windows track the real, shrinking board);
 *   - a team picking more than once before T carries its pick mass forward:
 *     the need urgency for a position fades in proportion to the mass it has
 *     probably spent there, and the endgame starter constraint (remaining
 *     picks <= unfilled starters => only starters are legal) is re-evaluated
 *     at each of its picks with the picks left FROM THAT PICK. Without this
 *     the last four rounds ran 10-15 points pessimistic (bots forced onto
 *     K/DST and open starting seats take deep players, not the board's top).
 *
 *  P(X survives to T) = Prod over CPU picks i of (1 - p_take_i). When the
 *  human is on the clock the board assumes they take the house pick
 *  (`autopickChoose`) now; the odds for that player himself are "if you pass
 *  on him" (a second pass over the same board context). The human's own
 *  INTERMEDIATE picks (P(next+1) and beyond) thin the board like a sharp
 *  best-available drafter (house lens: consensus, sigma x 0.6, no need
 *  adjustments) but never count against X: the number is conditional on the
 *  human passing on X at those picks too, which is the "can I wait?" question.
 *
 *  Rosters/capacity legality use each team's roster as of now.
 *
 *  Calibration (2,000 drafts per sport on the synthetic fixture pools, human
 *  = autopick, top-40 available at each human turn):
 *    football  P(next) Brier 0.042  slope 1.01  (n = 1.09M)   P(next+1) Brier 0.057  slope 1.01
 *    baseball  P(next) Brier 0.050  slope 1.00  (n = 1.73M)   P(next+1) Brier 0.066  slope 1.01
 *  Reliability tables live in the PR (Mock Draft v2 item 2a); odds.test.ts
 *  pins 60-draft (football) and 12-draft (baseball) tables so a bot-model
 *  change that moves the odds fails a test before it ships.
 */

export const ODDS_MODEL = {
  /** Mirrors botChoose's `scored.slice(0, 40)`. */
  candidateWindow: 40,
  /** Rivals considered in the argmin integral (top by adjusted mean). */
  orderWindow: 12,
  /** Gauss–Hermite nodes for the argmin integral. */
  quadNodes: 16,
} as const;


// ---------------------------------------------------------------------------
// Numerics: Φ and Gauss–Hermite nodes (both deterministic, computed once).

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |err| < 1.5e-7). */
function normCdfExact(z: number): number {
  if (z < -8) return 0;
  if (z > 8) return 1;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const pdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  const tail = pdf * poly;
  return z >= 0 ? 1 - tail : tail;
}

/** Φ via a 1/128-step table on [-8, 8] with linear interpolation (|err| ~1e-6);
 *  the argmin integral calls this a few hundred thousand times per table. */
const PHI_LO = -8;
const PHI_STEP = 1 / 128;
const PHI_N = Math.round(16 / PHI_STEP) + 1;
const PHI_TABLE = new Float64Array(PHI_N);
for (let i = 0; i < PHI_N; i++) PHI_TABLE[i] = normCdfExact(PHI_LO + i * PHI_STEP);
export function normCdf(z: number): number {
  if (z <= PHI_LO) return 0;
  if (z >= -PHI_LO) return 1;
  const f = (z - PHI_LO) / PHI_STEP;
  const i = f | 0;
  const w = f - i;
  return PHI_TABLE[i] + w * (PHI_TABLE[i + 1] - PHI_TABLE[i]);
}

/** Gauss–Hermite abscissas/weights for ∫ e^{-x²} f(x) dx (Numerical Recipes gauher). */
function gaussHermite(n: number): { x: Float64Array; w: Float64Array } {
  const x = new Float64Array(n);
  const w = new Float64Array(n);
  const m = (n + 1) >> 1;
  let z = 0;
  let pp = 0;
  for (let i = 0; i < m; i++) {
    if (i === 0) z = Math.sqrt(2 * n + 1) - 1.85575 * Math.pow(2 * n + 1, -0.16667);
    else if (i === 1) z -= 1.14 * Math.pow(n, 0.426) / z;
    else if (i === 2) z = 1.86 * z - 0.86 * x[0];
    else if (i === 3) z = 1.91 * z - 0.91 * x[1];
    else z = 2 * z - x[i - 2];
    for (let iter = 0; iter < 100; iter++) {
      let p1 = Math.PI ** -0.25;
      let p2 = 0;
      for (let j = 1; j <= n; j++) {
        const p3 = p2;
        p2 = p1;
        p1 = z * Math.sqrt(2 / j) * p2 - Math.sqrt((j - 1) / j) * p3;
      }
      pp = Math.sqrt(2 * n) * p2;
      const z1 = z;
      z = z1 - p1 / pp;
      if (Math.abs(z - z1) <= 3e-14) break;
    }
    x[i] = z;
    x[n - 1 - i] = -z;
    w[i] = 2 / (pp * pp);
    w[n - 1 - i] = w[i];
  }
  return { x, w };
}

const GH = gaussHermite(ODDS_MODEL.quadNodes);
/** Nodes/weights rewritten for E[g(Z)], Z ~ N(0,1): Σ W_i g(X_i). */
const GH_Z = Array.from(GH.x, (v) => v * Math.SQRT2);
const GH_W = Array.from(GH.w, (v) => v / Math.sqrt(Math.PI));

// ---------------------------------------------------------------------------
// Pick ownership helpers

/** Does the human make this pick (owner-based: trades and rookie
 *  `userPicks` honored; keeper slots are nobody's decision)? */
export function isUserPickOverall(state: DraftState, overall: number): boolean {
  if (state.keepers?.[overall]) return false;
  return userControls(state, overall);
}

/** The next `n` overalls the human will be on the clock for, strictly after
 *  the current pick (so on the human's turn "next" is the FOLLOWING one). */
export function nextUserOveralls(state: DraftState, n: number): number[] {
  const now = currentOverall(state);
  return humanOveralls(state)
    .filter((o) => o > now && !state.keepers?.[o])
    .slice(0, n);
}

/** CPU picks (overalls) that happen before `targetOverall`, from now on. */
export function interveningCpuPicks(state: DraftState, targetOverall: number): number[] {
  return interveningPicks(state, targetOverall).filter((p) => !p.human).map((p) => p.overall);
}

/** Every non-keeper pick before `targetOverall`, from now on, tagged with who
 *  makes it. The human's CURRENT pick (when on the clock) is not listed: the
 *  board pass handles it as the assumed house pick. */
function interveningPicks(state: DraftState, targetOverall: number): Array<{ overall: number; human: boolean }> {
  const now = currentOverall(state);
  const total = state.config.teams * state.config.rounds;
  const end = Math.min(targetOverall, total + 1);
  const out: Array<{ overall: number; human: boolean }> = [];
  for (let o = now; o < end; o++) {
    if (state.keepers?.[o]) continue;
    const human = isUserPickOverall(state, o);
    if (human && o === now) continue;
    out.push({ overall: o, human });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Board model

interface Cand {
  idx: number; // index into `board`
  blend: number;
  sigma: number;
  /** Deterministic score adjustment excluding the round-dependent need term. */
  needs: boolean; // fills a starting seat the team has open
  /** How many picks at this position it takes to close the need
   *  (unfilled starting seats). */
  needCount: number;
  bonus: number; // +14 hoard / +3 depth / 0
  position: string;
}

interface TeamModel {
  /** Capacity legality (no endgame constraint) for the roster as of now. */
  capacity: Set<string> | null;
  /** Strategy bot (sharks rooms): the additive rank nudge botChoose applies,
   *  as a function of position and round. Null for the house lens and for
   *  profiles without a strategy. */
  strategyNudge: ((position: string, round: number) => number) | null;
  /** Unfilled starting seats now + the positions that could still fill one. */
  needTotal: number;
  needPositions: Set<string>;
  /** This team's live (non-keeper) overalls from now on, ascending. */
  livePicks: number[];
  /** Capacity-legal candidates with signal, sorted by blend asc (id tiebreak). */
  cands: Cand[];
  /** Probability mass this team has already spent on each position at its
   *  earlier picks inside the window (a team picking twice before the target
   *  has probably filled the need it started with). */
  taken: Record<string, number>;
}

/** How the human's own intermediate picks are modeled: the house lens
 *  (`autopickChoose`: expert consensus, ADP fallback) with modest noise. Only
 *  matters for targets beyond the human's next pick (P(next+1) and later). */
const HOUSE_PROFILE: BotProfile = { wAdp: 0, wConsensus: 1, wMarket: 0, temperament: 0.6 };

function buildTeamModel(state: DraftState, teamIndex: number, board: PoolPlayer[], rosterOf: (t: number) => PoolPlayer[], house = false): TeamModel {
  const profile = house ? HOUSE_PROFILE : state.profiles[teamIndex];
  const capacity = legalPositions(state, teamIndex, { remaining: Number.POSITIVE_INFINITY });
  const roster = rosterOf(teamIndex);
  const counts = countRoster(roster);
  const { mode } = state.config;
  const slots = effectiveSlots(state, teamIndex);
  const isBaseball = state.config.sport === "baseball";
  const needDed = mode === "rookie" || isBaseball ? {} : outsideMock().unfilledDedicated(counts.byPosition, slots);
  const bbElig = isBaseball ? rosterEligibility(roster) : null;
  const bbNeed = bbElig ? baseballUnfilledStarters(bbElig, slots) : null;
  const bbNeedTotal = bbNeed ? bbNeed.total : 0;
  const need = bbNeed ?? (mode !== "rookie" ? outsideMock().unfilledStarters(counts.byPosition, slots) : null);
  const now = currentOverall(state);
  const livePicks = ownedOveralls(state, teamIndex).filter((o) => o >= now && !state.keepers?.[o]);
  const fillsCache = new Map<string, boolean>();

  const cands: Cand[] = [];
  for (let idx = 0; idx < board.length; idx++) {
    const p = board[idx];
    if (!canPickPlayer(capacity, p)) continue;
    const blend = blendedRank(p, profile);
    if (blend == null) continue;
    const sigma = (p.adpStdev ?? fallbackSigma(blend)) * profile.temperament;
    let needs = false;
    let needCount = 1;
    let bonus = 0;
    if (house) {
      // The house pick is pure best-available (autopickChoose): no need or
      // depth adjustments, no run panic.
    } else if (isBaseball) {
      const key = positionsOf(p).join("/");
      let fills = fillsCache.get(key);
      if (fills == null) {
        fills = bbNeedTotal > 0 && baseballFillsStarter(bbElig!, slots, positionsOf(p));
        fillsCache.set(key, fills);
      }
      const have = counts.byPosition[p.position] ?? 0;
      const ded = slots[p.position] ?? 0;
      if (fills) {
        needs = true;
        needCount = Math.max(1, bbNeedTotal);
      } else if (have >= ded + 3) bonus = 14;
      else if (bbNeedTotal === 0) bonus = 3;
    } else if (mode !== "rookie") {
      const ded = slots[p.position] ?? 0;
      const have = counts.byPosition[p.position] ?? 0;
      if ((needDed[p.position] ?? 0) > 0) {
        needs = true;
        needCount = needDed[p.position];
      } else if (!takenLate(p.position) && have >= ded + 3) bonus = 14;
      else if (have >= ded) bonus = 3;
    }
    cands.push({ idx, blend, sigma, needs, needCount, bonus, position: p.position });
  }
  cands.sort((a, b) => a.blend - b.blend || board[a.idx].id.localeCompare(board[b.idx].id));
  const strategy = house ? undefined : profile.strategy;
  const strategyNudge = strategy
    ? (position: string, round: number) => strategyBias(state.config.sport, strategy, position, round, counts.byPosition)
    : null;
  return {
    capacity,
    strategyNudge,
    needTotal: need ? need.total : 0,
    needPositions: need ? need.positions : new Set<string>(),
    livePicks,
    cands,
    taken: {},
  };
}

/** Everything a board pass needs that does not depend on which player the
 *  human is assumed to take: the board itself and per-team models. Built once
 *  per `survivalTable` call and shared by both passes. */
interface BoardContext {
  state: DraftState;
  byId: Map<string, PoolPlayer>;
  board: PoolPlayer[];
  teamModel: (t: number, house: boolean) => TeamModel;
}

function buildBoardContext(state: DraftState): BoardContext {
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const board: PoolPlayer[] = [];
  for (const id of state.available) {
    const p = byId.get(id);
    if (p) board.push(p);
  }
  const now = currentOverall(state);
  // Rosters as of now (+ future keepers count as owned, like the engine).
  const rosterCache = new Map<number, PoolPlayer[]>();
  const rosterOf = (t: number): PoolPlayer[] => {
    let r = rosterCache.get(t);
    if (!r) {
      r = state.picks.filter((pk) => pk.teamIndex === t).map((pk) => byId.get(pk.playerId)!).filter(Boolean);
      if (state.keepers) {
        for (const [oStr, pid] of Object.entries(state.keepers)) {
          const o = Number(oStr);
          if (o >= now && ownerOf(state, o) === t) {
            const p = byId.get(pid);
            if (p) r.push(p);
          }
        }
      }
      rosterCache.set(t, r);
    }
    return r;
  };
  const teamCache = new Map<number, TeamModel>();
  const teamModel = (t: number, house: boolean): TeamModel => {
    const key = house ? -1 - t : t;
    let m = teamCache.get(key);
    if (!m) {
      m = buildTeamModel(state, t, board, rosterOf, house);
      teamCache.set(key, m);
    }
    return m;
  };
  return { state, byId, board, teamModel };
}

/** Survival for EVERY player on the board at `targetOverall`, in `board`
 *  order, conditional on the human passing on him at their own intermediate
 *  picks (those picks still thin the board for everyone else). `removedId` is
 *  the player assumed gone with the human's current pick (never competes,
 *  never scored: weight 0 from the start). */
function boardSurvival(ctx: BoardContext, targetOverall: number, removedId: string | null, trace?: TakeTrace): Float64Array {
  const { state, byId, board } = ctx;
  // s = unconditional presence (drives rivals); rep = what we report.
  const s = new Float64Array(board.length).fill(1);
  const rep = new Float64Array(board.length).fill(1);
  if (removedId) {
    const ri = board.findIndex((p) => p.id === removedId);
    if (ri >= 0) {
      s[ri] = 0;
      rep[ri] = 0;
    }
  }
  const picks = interveningPicks(state, targetOverall);
  if (picks.length === 0 || board.length === 0) return rep;

  const { teams, rounds, mode } = state.config;
  const now = currentOverall(state);
  const runWindow = Math.min(6, teams);
  const removedPos = removedId ? byId.get(removedId)?.position ?? null : null;
  const humanNow = removedPos != null && isUserOnClock(state);
  // Team models are shared across passes; `taken` is per pass.
  const takenCache = new Map<number, Record<string, number>>();
  const teamModel = (t: number, house: boolean): TeamModel => {
    const base = ctx.teamModel(t, house);
    let taken = takenCache.get(t); // shared between lenses: same roster
    if (!taken) {
      taken = {};
      takenCache.set(t, taken);
    }
    return { ...base, taken };
  };

  const M = ODDS_MODEL.orderWindow;
  const CW = ODDS_MODEL.candidateWindow;
  const means = new Float64Array(board.length);
  const chosen: Cand[] = [];
  const window: Cand[] = [];
  const pTake = new Float64Array(board.length);

  for (const { overall: o, human } of picks) {
    const t = ownerOf(state, o);
    const round = roundOf(o, teams);
    const model = teamModel(t, human);

    // Endgame starter constraint AT THIS PICK: picks the team still has from
    // here on vs the starters it (probably) still needs to fill, having spent
    // some pick mass on need positions earlier in the window.
    let legal = model.capacity;
    if (legal && model.needTotal > 0) {
      let remaining = 0;
      for (const lp of model.livePicks) if (lp >= o) remaining++;
      let spent = 0;
      for (const pos of model.needPositions) spent += model.taken[pos] ?? 0;
      const needTotal = Math.max(0, model.needTotal - Math.min(spent, model.needTotal));
      if (remaining <= needTotal && needTotal > 0) {
        const restricted = new Set<string>();
        for (const pos of legal) if (pos === "PICK" || model.needPositions.has(pos)) restricted.add(pos);
        legal = restricted;
      }
    }

    // Positional runs visible from pick o: the current window faded by the
    // number of picks that will have happened in between (unknown → 0).
    const d = o - now;
    const runs: Record<string, number> = {};
    const known = runWindow - d;
    if (known > 0) {
      for (const pk of state.picks.slice(-known)) {
        const pos = byId.get(pk.playerId)?.position;
        if (pos) runs[pos] = (runs[pos] ?? 0) + 1;
      }
    }
    if (humanNow && d >= 1 && d <= runWindow && removedPos) runs[removedPos] = (runs[removedPos] ?? 0) + 1;

    // Late-position discipline exactly as botChoose.
    const lateBlocked = mode === "redraft" && round <= rounds - 4;
    const forced = !!legal && Array.from(legal).every((pos) => takenLate(pos) || pos === "PICK");

    // Candidate set: top CW by blend, weighted by presence.
    chosen.length = 0;
    let mass = 0;
    for (const c of model.cands) {
      const sc = s[c.idx];
      if (sc <= 1e-9) continue;
      if (legal !== model.capacity && !canPickPlayer(legal, board[c.idx])) continue;
      if (lateBlocked && takenLate(c.position) && !forced) continue;
      chosen.push(c);
      mass += sc;
      if (mass >= CW) break;
    }
    if (chosen.length === 0) continue;

    // Adjusted means. A need this team has probably already filled at an
    // earlier pick inside the window only keeps its urgency in proportion.
    for (const c of chosen) {
      let mean = c.blend + c.bonus;
      if (model.strategyNudge) mean += model.strategyNudge(c.position, round);
      if (c.needs) {
        const open = Math.max(0, 1 - (model.taken[c.position] ?? 0) / c.needCount);
        mean -= open * (2 + round * 0.35);
        if ((runs[c.position] ?? 0) >= 3) mean -= open * 3;
      }
      means[c.idx] = mean;
    }

    // Order window: strongest M (by adjusted mean, presence-weighted).
    window.length = 0;
    const byMean = chosen.slice().sort((a, b) => means[a.idx] - means[b.idx] || a.idx - b.idx);
    let wmass = 0;
    for (const c of byMean) {
      window.push(c);
      wmass += s[c.idx];
      if (wmass >= M) break;
    }

    // Argmin probability for each candidate against the window. A candidate
    // whose whole score range sits above a near-certain rival's range never
    // wins; skip the integral (p = 0).
    let lowBar = Number.POSITIVE_INFINITY;
    for (const k of window) {
      if (s[k.idx] > 0.98) lowBar = Math.min(lowBar, means[k.idx] + 3.5 * k.sigma);
    }
    let expected = 0;
    for (const c of chosen) {
      const mc = means[c.idx];
      const sc = c.sigma;
      if (mc - 3.5 * sc > lowBar) {
        pTake[c.idx] = 0;
        continue;
      }
      let acc = 0;
      for (let q = 0; q < GH_Z.length; q++) {
        const x = mc + sc * GH_Z[q];
        let prod = 1;
        for (const k of window) {
          if (k.idx === c.idx) continue;
          const sk = s[k.idx];
          if (sk < 1e-4) continue;
          const beat = normCdf((x - means[k.idx]) / k.sigma); // P(rival scores below x)
          prod *= 1 - sk * beat;
          if (prod < 1e-12) break;
        }
        acc += GH_W[q] * prod;
      }
      pTake[c.idx] = acc;
      expected += s[c.idx] * acc;
    }
    // Exactly one player leaves the board at this pick.
    const scale = expected > 0 ? 1 / expected : 0;
    for (const c of chosen) {
      const p = Math.min(1, pTake[c.idx] * scale);
      if (trace && c.idx === trace.idx && !human && p > 0) {
        trace.out.push({ overall: o, teamIndex: t, probability: s[c.idx] * p });
      }
      model.taken[c.position] = (model.taken[c.position] ?? 0) + s[c.idx] * p;
      s[c.idx] *= 1 - p;
      if (!human) rep[c.idx] *= 1 - p;
    }
  }
  return rep;
}

/** Item 7d: who takes a player, pick by pick. `probability` is the
 *  unconditional chance that THIS CPU pick removes the player (his presence
 *  at that pick times the pick's take probability), so the shares over the
 *  window sum to 1 - survival. */
export interface TakeShare {
  overall: number;
  teamIndex: number;
  probability: number;
}

interface TakeTrace {
  idx: number;
  out: TakeShare[];
}

// ---------------------------------------------------------------------------
// Public API

/** Probability (0..1) that each of `playerIds` is still on the board when
 *  `targetOverall` comes up. Unavailable players → 0. Shares one board pass
 *  across every id (a second pass only for the human's assumed pick). */
export function survivalTable(state: DraftState, playerIds: readonly string[], targetOverall: number): Map<string, number> {
  const out = new Map<string, number>();
  if (playerIds.length === 0) return out;
  const availableSet = new Set(state.available);
  const removedId = !state.complete && isUserOnClock(state) ? autopickChoose(state) : null;

  const wanted = new Set(playerIds);
  const ctx = buildBoardContext(state);
  const { board } = ctx;
  const s = boardSurvival(ctx, targetOverall, removedId);
  for (let i = 0; i < board.length; i++) {
    if (wanted.has(board[i].id)) out.set(board[i].id, clamp01(s[i]));
  }
  if (removedId && wanted.has(removedId)) {
    const alt = boardSurvival(ctx, targetOverall, null);
    for (let i = 0; i < board.length; i++) {
      if (board[i].id === removedId) {
        out.set(removedId, clamp01(alt[i]));
        break;
      }
    }
  }
  for (const id of playerIds) {
    if (!out.has(id)) out.set(id, availableSet.has(id) ? 1 : 0);
  }
  return out;
}

/**
 * Survival of one player to `targetOverall` plus the per-pick take shares
 * (which CPU pick, hence which team, is likely to remove him). Same model and
 * the same "if you pass on him" handling as `survivalTable`; the recap's
 * "vs your league" notes (item 7d) rank the shares by team. Pure.
 */
export function takeShares(state: DraftState, playerId: string, targetOverall: number): { survival: number; shares: TakeShare[] } {
  if (!state.available.includes(playerId)) return { survival: 0, shares: [] };
  const removedId = !state.complete && isUserOnClock(state) ? autopickChoose(state) : null;
  const ctx = buildBoardContext(state);
  const idx = ctx.board.findIndex((p) => p.id === playerId);
  if (idx < 0) return { survival: 0, shares: [] };
  const trace: TakeTrace = { idx, out: [] };
  const rep = boardSurvival(ctx, targetOverall, removedId === playerId ? null : removedId, trace);
  return { survival: clamp01(rep[idx]), shares: trace.out };
}

/**
 * A live league room's board for the odds (the Playoff Draft Pro Table's queue odds since Sep 27 2026; the season
 * league room from the draft room overhaul, Nov 1 2026, plan item 11 "the league board spread"). The other teams are
 * managers, not bots. The room's profiles only rebuild the board (liveBoardState: wAdp 1 on the league's own board
 * rank, temperament 0), and temperament 0 would have every manager take the exact next name on the board. Here each
 * manager drafts down the league's board with a standard room's spread instead (temperament 1: sigma max(2, 7% of the
 * rank), fallbackSigma), plus the model's need, depth and run terms, exactly as a bot would. The model is the one
 * calibrated on all-CPU rooms; with real managers it reads as "if the room drafts the way this board ranks".
 */
export function withLeagueBoardSpread(state: DraftState): DraftState {
  return { ...state, profiles: state.profiles.map((pr) => ({ ...pr, temperament: pr.temperament || 1 })) };
}

/** Probability (0..1) that `playerId` survives to `targetOverall`. */
export function survivalOdds(state: DraftState, playerId: string, targetOverall: number): number {
  return survivalTable(state, [playerId], targetOverall).get(playerId) ?? 0;
}

function clamp01(x: number): number {
  if (!(x > 0)) return 0;
  return x > 1 ? 1 : x;
}
