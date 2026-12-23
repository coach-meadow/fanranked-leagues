import { baseballStarterFill, rosterEligibility } from "./roster";
import { gradeSelection } from "./grades";
import { classifyStrategy } from "./strategy";
import { isUserPick } from "./pickNotes";
import { futureKeepers, teamRoster } from "./engine";
import { outsideMock } from "./outsideMock";
import type { DraftState, PoolPlayer } from "./types";
import { SPORTS } from "../constants/sports";
import { bestBallFill } from "./bestBall";

/**
 * Live "how is my draft going" numbers for the room's on-clock panel (spec
 * §8): starters filled per slot group, bench count, a running letter grade
 * on the human's picks so far, and the strategy label the recap classifier
 * would give right now. Pure, RNG-free, cheap enough to run every pick.
 *
 * The running grade is the value-vs-board grade (`gradeSelection`), not the
 * recap's `gradeTeam`: the recap also charges 1.5 points per unfilled
 * starter, which would grade every early-round roster an F. The needs meter
 * shows the holes instead.
 */

export interface SlotFill { slot: string; filled: number; total: number }

export interface NeedsMeter {
  /** Starting slot groups in display order (zero-count slots omitted). */
  starters: SlotFill[];
  startersFilled: number;
  startersTotal: number;
  /** Bench seats used; null when the roster has no bench (rookie drafts). */
  bench: SlotFill | null;
}

/** Chip order on the meter. */
const BASEBALL_SLOT_ORDER = ["C", "1B", "2B", "3B", "SS", "MI", "CI", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P"] as const;

/** The human's roster right now: the picks the human controls (rookie pick
 *  ownership and in-room trades move picks off the draft slot), then the
 *  keepers the human's team owns whose pick has not come up (engine teamRoster). */
export function userRoster(state: DraftState): PoolPlayer[] {
  const me = state.config.userTeams[0] ?? 0;
  if (state.config.userPicks?.length || state.trades?.length || state.config.trades?.length) {
    const byId = new Map(state.pool.map((p) => [p.id, p]));
    const controlled = state.picks
      .filter((pk) => isUserPick(state, pk))
      .map((pk) => byId.get(pk.playerId))
      .filter((p): p is PoolPlayer => !!p);
    return [...controlled, ...futureKeepers(state, me)];
  }
  return teamRoster(state, me);
}

/** Any team's roster right now: the human's through `userRoster` (traded picks included), every other team's
 *  `teamRoster`. Both count the keepers a team owns before their picks come up. */
export function rosterOfTeam(state: DraftState, teamIndex: number): PoolPlayer[] {
  return teamIndex === (state.config.userTeams[0] ?? 0) ? userRoster(state) : teamRoster(state, teamIndex);
}

export function needsMeter(state: DraftState, roster: PoolPlayer[] = userRoster(state)): NeedsMeter {
  const slots = state.config.slots;
  const isBaseball = state.config.sport === "baseball";
  const order: readonly string[] = isBaseball ? BASEBALL_SLOT_ORDER : outsideMock().slotOrder;

  // A best ball league: the counted lineup is the starters and the rest of the draft's rounds the bench, as the
  // grade reads it (grades.ts gradeTeam).
  const lineup = state.config.bestBallLineup;
  if (lineup) {
    const fill = bestBallFill(lineup, roster);
    const benchTotal = Math.max(0, state.config.rounds - fill.total);
    const benchUsed = Math.max(0, roster.filter((p) => p.position !== "PICK").length - fill.filled);
    return {
      starters: fill.spots,
      startersFilled: fill.filled,
      startersTotal: fill.total,
      bench: benchTotal > 0 ? { slot: "BN", filled: Math.min(benchTotal, benchUsed), total: benchTotal } : null,
    };
  }

  let fill: Record<string, number>;
  let benchUsed: number;
  if (isBaseball) {
    const eligibility = rosterEligibility(roster);
    fill = baseballStarterFill(eligibility, slots);
    const seated = Object.values(fill).reduce((a, b) => a + b, 0);
    benchUsed = Math.max(0, eligibility.length - seated);
  } else {
    ({ fill, benchUsed } = outsideMock().starterFill(roster, slots));
  }

  const starters: SlotFill[] = [];
  const known = new Set<string>(order);
  const keys = [...order, ...Object.keys(slots).filter((k) => k !== "BN" && !known.has(k))];
  for (const slot of keys) {
    const total = slots[slot] ?? 0;
    if (total <= 0) continue;
    starters.push({ slot, filled: Math.min(total, fill[slot] ?? 0), total });
  }
  const startersTotal = starters.reduce((a, s) => a + s.total, 0);
  const startersFilled = starters.reduce((a, s) => a + s.filled, 0);
  const benchTotal = slots.BN ?? 0;
  const bench = benchTotal > 0 ? { slot: "BN", filled: Math.min(benchTotal, benchUsed), total: benchTotal } : null;
  return { starters, startersFilled, startersTotal, bench };
}

/** How many slots the room's My Team "Biggest Needs" line names. */
export const BIGGEST_NEEDS = 3;

/**
 * The room's "Biggest Needs" line (draft room overhaul, Nov 1 2026): the open starting slots with the most open seats,
 * ties in slot order, at most `max`, read back in slot order. Real positions come first; a flex slot (MI, CI, UTIL, P)
 * is named only once every position slot is filled, since any of those positions fills it. Empty when
 * every starting seat is filled.
 */
export function biggestNeeds(meter: NeedsMeter, max = BIGGEST_NEEDS): string[] {
  const open = meter.starters.map((s, i) => ({ slot: s.slot, open: s.total - s.filled, i })).filter((s) => s.open > 0);
  const real = new Set<string>([...Object.values(SPORTS).flatMap((s) => s.dedicatedPositions), "LF", "CF", "RF"]);
  const positions = open.filter((s) => real.has(s.slot));
  const pool = positions.length ? positions : open;
  return pool
    .sort((a, b) => b.open - a.open || a.i - b.i)
    .slice(0, Math.max(0, max))
    .sort((a, b) => a.i - b.i)
    .map((s) => s.slot);
}

/** Overall picks the human has made so far, in draft order. */
export function userOverallsSoFar(state: DraftState): number[] {
  return state.picks.filter((pk) => isUserPick(state, pk)).map((pk) => pk.overall);
}

export interface RunningGrade {
  /** Letter grade on the human's picks so far, or null before the first
   *  graded pick (keepers and late positions do not count). */
  letter: string | null;
  gradedPicks: number;
  /** One line for the panel: "Looks like Ace Anchor so far", "Balanced so
   *  far", or the waiting copy before the classifier has enough picks. */
  strategyLine: string;
  strategyLabels: string[];
}

/** Picks the classifier needs before it says anything (strategy.ts). */
export const STRATEGY_MIN_PICKS = 5;

export function runningGrade(state: DraftState, overalls: number[] = userOverallsSoFar(state)): RunningGrade {
  const grade = gradeSelection(state, overalls);
  const gradedPicks = grade.picks.filter((g) => g.vsAdp != null || g.vsConsensus != null).length;
  const labels = classifyStrategy(state, overalls);
  let strategyLine: string;
  if (overalls.length < STRATEGY_MIN_PICKS) {
    const left = STRATEGY_MIN_PICKS - overalls.length;
    strategyLine = `Strategy read after ${left} more pick${left === 1 ? "" : "s"}`;
  } else if (labels.length === 0 || (labels.length === 1 && labels[0] === "Balanced")) {
    strategyLine = "Balanced so far";
  } else {
    strategyLine = `Looks like ${labels.join(" + ")} so far`;
  }
  return { letter: gradedPicks > 0 ? grade.letter : null, gradedPicks, strategyLine, strategyLabels: labels };
}
