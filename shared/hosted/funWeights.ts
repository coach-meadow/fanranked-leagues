/**
 * Default points weights for the fun-league formats: One and Done's hitter and
 * pitcher maps and the Playoff Draft's standard points (both maps together). The one home for these numbers;
 * server/hosted/fun/kinds.ts, the rules text and the Playoff Draft tiers read them from here. Pure.
 */

/** One and Done hitter points. 1B is derived from H - 2B - 3B - HR at scoring time. */
export const OAD_HITTER_WEIGHTS: Record<string, number> = {
  "1B": 1, "2B": 2, "3B": 3, HR: 4, R: 1, RBI: 1, BB: 1, HBP: 1, SB: 2, K_B: -0.5,
};

/** One and Done pitcher points. IP reads OUTS / 3, so 1 point per inning is a third of a point per out. */
export const OAD_PITCHER_WEIGHTS: Record<string, number> = {
  IP: 1, K_P: 1, W: 4, QS: 3, SV: 5, HLD: 3, ER: -2, BB_P: -0.5, H_P: -0.5, L: -2,
};

/** Standard Playoff Draft points: the One and Done hitter and pitcher maps together. */
export const PLAYOFF_DRAFT_WEIGHTS: Record<string, number> = { ...OAD_HITTER_WEIGHTS, ...OAD_PITCHER_WEIGHTS };
