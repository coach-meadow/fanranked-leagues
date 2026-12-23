/**
 * Strategy bias tables — the rank nudges behind "Pick for me" strategies
 * (strategy.ts) and strategy-biased CPU bots (bots.ts / engine.ts). Leaf
 * module on purpose: engine.ts and strategy.ts both import it, and
 * strategy.ts imports engine.ts, so the tables cannot live in either.
 *
 * A strategy is a rank bias per (position, round, roster so far): positive
 * pushes a position away, negative pulls it in. Same scale as a rank.
 */
import { outsideMock, outsideStrategy } from "./outsideMock";

export type BaseballStrategyKey = "balanced" | "hitters-first" | "ace-anchor" | "zero-sp" | "punt-saves";

/** Pick for Me's strategy in a baseball room until the drafter picks one (the website's room and the app's mocks). */
export const BASEBALL_DEFAULT_STRATEGY: BaseballStrategyKey = "balanced";

export const BASEBALL_STRATEGIES: Record<BaseballStrategyKey, { label: string; blurb: string }> = {
  "balanced": { label: "Balanced", blurb: "Highest-ranked player available, every time" },
  "hitters-first": { label: "Hitters First", blurb: "Bats early, since the pitching pool runs deeper" },
  "ace-anchor": { label: "Ace Anchor", blurb: "Lock an ace in the first three rounds" },
  "zero-sp": { label: "Pitching Late", blurb: "No starters early. Hammer hitting, catch arms late" },
  "punt-saves": { label: "Punt Saves", blurb: "Skip closers entirely and win the other categories" },
};

export function baseballBias(strategy: BaseballStrategyKey, position: string, round: number): number {
  switch (strategy) {
    case "hitters-first":
      if ((position === "SP" || position === "RP") && round <= 4) return 80;
      return 0;
    case "ace-anchor":
      if (position === "SP" && round <= 3) return -12;
      return 0;
    case "zero-sp":
      if (position === "SP" && round <= 8) return 90;
      if (position === "RP" && round <= 8) return 20;
      return 0;
    case "punt-saves":
      if (position === "RP") return 90;
      return 0;
    default:
      return 0; // balanced
  }
}

/** Sport-aware bias lookup for a bot or assist pick. */
export function strategyBias(
  sport: string | undefined,
  strategy: string,
  position: string,
  round: number,
  myCounts: Record<string, number>,
): number {
  return sport === "baseball"
    ? baseballBias(strategy as BaseballStrategyKey, position, round)
    : outsideMock().strategyBias(strategy, position, round, myCounts);
}

/** Display label for a strategy key (either sport). */
export function strategyLabel(strategy: string): string {
  return outsideStrategy(strategy)?.label
    ?? (BASEBALL_STRATEGIES as Record<string, { label: string }>)[strategy]?.label
    ?? strategy;
}

// ---------------------------------------------------------------------------
// Leaguemate priors (Mock Draft v2 item 7c): additive biases a fitted
// BotProfile carries on top of (or instead of) a strategy. Same rank scale as
// the tables above; both are no-ops when the profile has no prior.

/** Bounds of the position-timing nudge, in rank spots. */
export const TIMING_BIAS = {
  /** Round(s) before the team's usual first pick at the position: push away. */
  early: 6,
  /** Within 1.5 rounds of their usual round: pull in. */
  onTime: -8,
  /** Past their usual round and still without one: pull harder (they'd have
   *  one by now). */
  overdue: -10,
  /** Half-width of the on-time window, in rounds. */
  window: 1.5,
} as const;

/**
 * Position-timing bias for a bot whose fitted profile says it usually takes
 * its FIRST player at `position` in `meanRound` (positions.ts
 * `positionTiming`, mean over the real drafts we saw). Only the first pick at
 * a position is timed (`have` = how many the bot already has), so a team that
 * always opens RB-RB is pulled to RB in round 1 and left alone after that.
 */
export function timingBias(
  timing: Readonly<Record<string, number>> | undefined,
  position: string,
  round: number,
  have: number,
): number {
  if (!timing || have > 0) return 0;
  const mean = timing[position];
  if (mean == null || !Number.isFinite(mean)) return 0;
  const d = round - mean;
  if (d < -TIMING_BIAS.window) return TIMING_BIAS.early;
  if (d <= TIMING_BIAS.window) return TIMING_BIAS.onTime;
  return TIMING_BIAS.overdue;
}

/** Largest club bonus, in rank spots, and the spots per excess pick. */
export const CLUB_BIAS = { perPick: 2, max: 6 } as const;

/**
 * Club (NFL/MLB team) bonus for a bot whose fitted profile shows a favorite:
 * `clubBias[club]` = how many more picks of that club the leaguemate made
 * than an even spread predicts (priors.ts). Small on purpose: two Cowboys in
 * a 15-round draft is a -3 pull, never a reason to skip a tier.
 */
export function clubBonus(
  clubBias: Readonly<Record<string, number>> | undefined,
  club: string | null | undefined,
): number {
  if (!clubBias || !club) return 0;
  const excess = clubBias[club];
  if (excess == null || !(excess > 0)) return 0;
  return -Math.min(CLUB_BIAS.max, CLUB_BIAS.perPick * excess);
}
