import { rankValue } from "../rankValue";

/**
 * Per-player value horizon for baseball dynasty mocks (Mock Draft Machine
 * Phase 2). Pure and RNG-free, but called ONLY on the server
 * (server/baseball/dynastyMockPool.ts) when the dynasty mock pool is built:
 * the mock draft API never ships Frank's raw seven-year dollars. The public pool ships just the finished numbers per player
 * (`PlayerHorizon`): the 1, 3 and 5-season values and the three Dynasty
 * Window season values, rounded. The client only sorts and renders them
 * (shared/mockDraft/horizon.ts).
 *
 * Season value, season s (s = firstSeason .. firstSeason + 4):
 *   MLB player     Frank's seven-year expected dollars for s.
 *   prospect       the RANK-BASED value until his ETA season, then Frank's
 *                  dollars from the ETA season on. Unknown
 *                  ETA = two seasons out; an ETA already past counts as this
 *                  season. Hand-off guard: Frank's line often has a prospect
 *                  arriving later than the listed ETA (Leodalis De Vries, ETA
 *                  2027, reads about $0 for three seasons), so the prospect
 *                  keeps his rank value from the ETA season on until Frank's
 *                  line first reaches it, and reads Frank from then on.
 *   no line        the rank-based value every season (no aging).
 *
 * Rank-based value in dollars: `rankValue` (shared/rankValue.ts, about 38 at
 * #1 down to 1.6 unranked) is on a different scale from Frank's dollars, so
 * it is multiplied by a calibration fit on the same pool build: least squares
 * through the origin of MLB players' year-one Frank dollars on rankValue of
 * their dynasty value rank (`fitRankDollarScale`).
 *
 * Horizon value = the mean of the first N season values.
 * Dynasty Window seasons = the first three season values, except a prospect
 * counts 0 in any season before his ETA season, so a
 * prospect-heavy roster reads "later", not "win now".
 */

/** Frank's expected auction dollars per season: `dollars[i]` is season `from + i`. Server-only input. */
export interface SevenYearDollars {
  from: number;
  dollars: number[];
}

/** What the public pool ships per player: finished values only, rounded to 0.1. */
export interface PlayerHorizon {
  /** The season the values start at (the draft season they were built for). */
  season: number;
  h1: number;
  h3: number;
  h5: number;
  /** Season values for the Dynasty Window: season, season + 1, season + 2
   *  (0 for a prospect before his ETA season). */
  window: number[];
}

export const HORIZON_SEASONS = 5;
export const WINDOW_SEASON_COUNT = 3;
export const UNKNOWN_ETA_YEARS = 2;

/** Calibration guard rails: too few MLB lines (a test pool, a broken load)
 *  falls back to 1 (rankValue read as dollars); the fit is clamped. */
export const MIN_CALIBRATION_POINTS = 30;
export const SCALE_BOUNDS = { min: 0.25, max: 4 } as const;

const round1 = (v: number) => Math.round(v * 10) / 10;

export interface CalibrationPoint {
  /** Dynasty value rank (staff board first, consensus fallback). */
  rank: number;
  /** Frank's dollars for the first season. */
  dollars: number;
}

/**
 * Dollars per unit of rankValue: least squares through the origin,
 * k = sum(x * y) / sum(x * x), x = rankValue(rank), y = Frank's year-one
 * dollars (floored at 0). Fit on MLB players only (prospects are what it
 * prices). Returns 1 with too few points, clamped to SCALE_BOUNDS.
 */
export function fitRankDollarScale(points: readonly CalibrationPoint[]): number {
  let xy = 0;
  let xx = 0;
  let n = 0;
  for (const p of points) {
    if (!Number.isFinite(p.rank) || p.rank <= 0 || !Number.isFinite(p.dollars)) continue;
    const x = rankValue(p.rank);
    xy += x * Math.max(0, p.dollars);
    xx += x * x;
    n++;
  }
  if (n < MIN_CALIBRATION_POINTS || xx <= 0) return 1;
  const k = xy / xx;
  return Math.min(SCALE_BOUNDS.max, Math.max(SCALE_BOUNDS.min, Math.round(k * 1000) / 1000));
}

/** The calibration for one pool build: MLB players (not prospects) with a
 *  dynasty value rank and a Frank line covering `firstSeason`. */
export function rankDollarScaleFor(
  players: ReadonlyArray<{ prospect: boolean; rank: number | null; line: SevenYearDollars | null | undefined }>,
  firstSeason: number,
): number {
  const points: CalibrationPoint[] = [];
  for (const p of players) {
    if (p.prospect || p.rank == null) continue;
    const year1 = lineSeasons(p.line, firstSeason, 1);
    if (year1) points.push({ rank: p.rank, dollars: year1[0] });
  }
  return fitRankDollarScale(points);
}

/** Frank's dollars for `seasons` seasons from `firstSeason`, or null when the
 *  line is missing or does not cover them. Never below zero. */
export function lineSeasons(line: SevenYearDollars | null | undefined, firstSeason: number, seasons: number): number[] | null {
  if (!line || !line.dollars.length) return null;
  const start = firstSeason - line.from;
  if (start < 0 || start + seasons > line.dollars.length) return null;
  return line.dollars.slice(start, start + seasons).map((d) => Math.max(0, Number(d) || 0));
}

export interface HorizonInput {
  prospect?: boolean;
  eta?: number | null;
  dynastyValueRank?: number | null;
}

/** The season a prospect arrives: his ETA, an unknown ETA = two seasons out,
 *  an ETA already past = this season. Null for a non-prospect. */
export function etaSeason(p: HorizonInput, firstSeason: number): number | null {
  if (!p.prospect) return null;
  return Math.max(firstSeason, p.eta ?? firstSeason + UNKNOWN_ETA_YEARS);
}

/**
 * Dynasty Window season values (win now vs later): the season values with a
 * prospect counted as 0 in every season before his ETA season. The 1/3/5 horizon values keep the full rank-based value.
 */
export function windowSeasonValues(p: HorizonInput, seasonValues: readonly number[], firstSeason: number): number[] {
  const eta = etaSeason(p, firstSeason);
  return seasonValues.slice(0, WINDOW_SEASON_COUNT).map((v, k) => (eta != null && firstSeason + k < eta ? 0 : v));
}

/** Season values for the next `seasons` seasons (unrounded). */
export function playerSeasonValues(
  p: HorizonInput,
  line: SevenYearDollars | null | undefined,
  firstSeason: number,
  scale: number,
  seasons = HORIZON_SEASONS,
): number[] {
  const rank = scale * rankValue(p.dynastyValueRank ?? null);
  const frank = lineSeasons(line, firstSeason, seasons);
  if (!frank) return Array.from({ length: seasons }, () => rank);
  if (!p.prospect) return frank;
  const eta = etaSeason(p, firstSeason) ?? firstSeason;
  const out: number[] = [];
  let handedOff = false;
  for (let k = 0; k < seasons; k++) {
    if (firstSeason + k < eta) { out.push(rank); continue; }
    if (!handedOff && frank[k] >= rank) handedOff = true;
    out.push(handedOff ? frank[k] : rank);
  }
  return out;
}

const mean = (vals: number[], n: number) => vals.slice(0, n).reduce((a, b) => a + b, 0) / n;

/** The finished numbers the pool ships for one player. */
export function playerHorizon(
  p: HorizonInput,
  line: SevenYearDollars | null | undefined,
  firstSeason: number,
  scale: number,
): PlayerHorizon {
  const v = playerSeasonValues(p, line, firstSeason, scale, HORIZON_SEASONS);
  return {
    season: firstSeason,
    h1: round1(mean(v, 1)),
    h3: round1(mean(v, 3)),
    h5: round1(mean(v, 5)),
    window: windowSeasonValues(p, v, firstSeason).map(round1),
  };
}
