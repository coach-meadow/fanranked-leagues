/**
 * Rookie draft pick valuation for the trade calculator.
 *
 * A pick is priced as an *equivalent rank* on the staff dynasty board, then
 * run through the same value curve as every player — so all of the
 * calculator's tuning (curve shape, steepness, league-size replacement floor)
 * applies to picks for free, and a "mid 2027 1st" is directly comparable to
 * the veteran it's traded for.
 *
 * The base table is calibrated at 12 teams against where the last two rookie
 * classes' picks actually landed on the staff board: the average early first
 * has produced a top-25 dynasty asset, mid firsts a top-45, and value falls
 * off steeply after round 2 (most 3rd/4th rounders never crack the board).
 * Future years discount ~15%/yr — proximity is value in dynasty.
 */

export const PICK_SLOTS = ["early", "mid", "late"] as const;
export type PickSlot = (typeof PICK_SLOTS)[number];

export interface TradePick {
  /** Rookie draft class year (e.g. 2027). */
  year: number;
  /** Draft round, 1..PICK_MAX_ROUND. */
  round: number;
  /** Where in the round the pick falls. */
  slot: PickSlot;
}

/** Equivalent staff-board rank per (round, slot) in a 12-team league. */
export const PICK_EQUIV_RANK_12: Record<number, Record<PickSlot, number>> = {
  1: { early: 25, mid: 45, late: 70 },
  2: { early: 110, mid: 140, late: 170 },
  3: { early: 210, mid: 235, late: 260 },
  4: { early: 290, mid: 320, late: 350 },
};

/** Value multiplier per season of distance from the next rookie draft. */
export const PICK_YEAR_DISCOUNT = 0.85;

/** The tunable pick curve: the whole "what is a pick worth" opinion in one
 *  object. Admin-editable (projection_config key `pick_value_curve`, served
 *  at /api/trade/pick-values); these constants are the fallback defaults. */
export interface PickCurve {
  /** round → slot → equivalent staff-board rank at 12 teams */
  equivRank: Record<number, Record<PickSlot, number>>;
  /** value multiplier per season of distance from the next rookie draft */
  yearDiscount: number;
}

export const DEFAULT_PICK_CURVE: PickCurve = {
  equivRank: PICK_EQUIV_RANK_12,
  yearDiscount: PICK_YEAR_DISCOUNT,
};

/**
 * Football dynasty rookie pick equivalents (12-team baseline), calibrated
 * against live FantasyCalc superflex market data (Jul 2026 pull): each
 * round/slot's rank is the average overall market rank of that third of the
 * round's numbered picks (1.01-1.04 = early, .05-.08 = mid, .09-.12 = late)
 * for the next draft class, e.g. 2026 Pick 1.01 landed at market rank ~11,
 * a generic "2027 1st (Early)" (one year further out, so already carrying
 * the market's own proximity discount) at ~30 — in line with this table's
 * early-first ~34 before FanRanked's own `yearDiscount` is applied for
 * out-year picks. Football's replacement-level pool runs deeper than
 * baseball's (superflex rosters price 400+ players), so picks read as
 * relatively more valuable than the baseball table at the same round.
 */
export const FOOTBALL_PICK_EQUIV_RANK_12: Record<number, Record<PickSlot, number>> = {
  1: { early: 34, mid: 64, late: 81 },
  2: { early: 110, mid: 136, late: 157 },
  3: { early: 179, mid: 197, late: 207 },
  4: { early: 218, mid: 228, late: 237 },
};

/** Football picks hold value a bit better year-over-year than baseball's
 *  (dynasty rookie classes are deeper/more predictable) — same mechanic,
 *  slightly gentler decay. */
export const FOOTBALL_PICK_YEAR_DISCOUNT = 0.88;

export const DEFAULT_FOOTBALL_PICK_CURVE: PickCurve = {
  equivRank: FOOTBALL_PICK_EQUIV_RANK_12,
  yearDiscount: FOOTBALL_PICK_YEAR_DISCOUNT,
};

/** Uncertainty band on the equivalent rank — picks are lottery tickets, so the
 *  band is wide and asymmetric (more downside rank-slots than upside). */
export const PICK_BAND = { best: 0.7, worst: 1.4 } as const;

/** The next rookie draft class: most dynasty rookie drafts run in the window
 *  after the season (Dec–Apr), so from April onward "this year's" draft is
 *  done and the near class is next calendar year. */
export function nextRookieDraftYear(now: Date = new Date()): number {
  return now.getMonth() >= 3 ? now.getFullYear() + 1 : now.getFullYear();
}

/** Equivalent dynasty rank for a pick at a given league size. Deeper leagues
 *  push each round's picks later into the board — one extra team shifts a
 *  round-R pick by about R spots per team beyond 12. */
export function pickEquivalentRank(pick: TradePick, teams: number, curve: PickCurve = DEFAULT_PICK_CURVE): number {
  const base = curve.equivRank[pick.round]?.[pick.slot];
  if (base == null) return 400;
  const shift = ((teams || 12) - 12) * pick.round * 2;
  return Math.max(1, Math.round(base + shift));
}

/** Seasons of waiting before the pick conveys (0 = next draft). */
export function pickYearsOut(pick: TradePick, now: Date = new Date()): number {
  return Math.max(0, pick.year - nextRookieDraftYear(now));
}
