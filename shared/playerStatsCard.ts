/**
 * Pure pieces of the player stats card (client/src/components/rankings/
 * PlayerStatsCard.tsx), shared with the ChatGPT app's Player card
 * (widgets/src/player.tsx) so both draw the same stats, bell curves and rank
 * history from the same math. No React, no DOM.
 *
 * Units: /api/players/:id/stats and the league-distribution endpoint read the
 * same tables, so K% / BB% / K-BB% / LOB% arrive as fractions and Barrel% etc.
 * as percents. The formatters below handle each.
 */

export type StatSeason = Record<string, number | string | null | undefined> & { season?: number; team?: string; age?: number };
export interface StatDistribution { n: number; avg: number; lo: number; hi: number; bins: number[] }

/* ------------------------------------------------------------ formatting ---- */

export const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
export const fmt = {
  a3: (v: unknown) => { const n = num(v); return n == null ? "-" : n.toFixed(3).replace(/^0/, ""); },
  f1: (v: unknown) => { const n = num(v); return n == null ? "-" : n.toFixed(1); },
  f2: (v: unknown) => { const n = num(v); return n == null ? "-" : n.toFixed(2); },
  i: (v: unknown) => { const n = num(v); return n == null ? "-" : Math.round(n).toString(); },
  pct: (v: unknown) => { const n = num(v); return n == null ? "-" : `${n.toFixed(1)}%`; },
  frac: (v: unknown) => { const n = num(v); return n == null ? "-" : `${(n * 100).toFixed(1)}%`; },
  mph: (v: unknown) => { const n = num(v); return n == null ? "-" : `${n.toFixed(1)} mph`; },
  /** Signed, one decimal: +0.4, -1.6. */
  sf1: (v: unknown) => { const n = num(v); return n == null ? "-" : `${n > 0 ? "+" : ""}${n.toFixed(1)}`; },
  /** Innings held as a decimal in thirds (6.333) shown in box-score notation (6.1). */
  ip: (v: unknown) => {
    const n = num(v);
    if (n == null) return "-";
    const outs = Math.round(n * 3);
    return `${Math.floor(outs / 3)}.${outs % 3}`;
  },
};

export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const shortDate = (iso: string) => { const [, m, d] = iso.split("-"); return `${MON[Number(m) - 1]} ${Number(d)}`; };

/* ------------------------------------------------------------- stat sets ---- */

/**
 * Lower is better: being below average counts as good (shades the right side of a
 * curve, and a low value earns a green percentile band in the stats table).
 * Reviewed column by column for every curve and banded stat.
 * Hitters: strikeouts, chasing, whiffing and grounders hurt. Pitchers: runs,
 * walks, homers and contact allowed hurt; fly balls (HR risk) too.
 */
export const LOWER_IS_BETTER: Record<"hitter" | "pitcher", Set<string>> = {
  hitter: new Set(["kPct", "chaseRate", "whiffPct", "so", "groundBallPct"]),
  pitcher: new Set([
    "bbPct", "xera", "era", "whip", "fip", "xfip", "siera", "losses", "bb", "bb9", "hr9",
    "babip", "xba", "xwoba", "flyBallPct", "hrFbRate", "barrelPct", "hardHitPct",
  ]),
};

/* ------------------------------------------------------------ bell curve ---- */

/** First season the league distributions cover (the Statcast era). */
export const DISTRIBUTION_FIRST_SEASON = 2015;

/**
 * A league distribution from values sorted ascending: the 1st to 99th
 * percentile range cut into `bins` equal buckets (outliers counted in the end
 * buckets), with the caller's average. Used by the league distributions and
 * the player page Pitch Arsenal curves.
 */
export function histogramDistribution(sorted: readonly number[], avg: number, bins = 40): StatDistribution {
  const lo = sorted[Math.floor(sorted.length * 0.01)];
  const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
  const counts = new Array<number>(bins).fill(0);
  const span = hi - lo || 1;
  for (const v of sorted) {
    const i = Math.min(bins - 1, Math.max(0, Math.floor(((v - lo) / span) * bins)));
    counts[i] += 1;
  }
  return { n: sorted.length, avg, lo, hi, bins: counts };
}

/** Share of qualified players he beats (0-100), read off the histogram. */
export function beatenPct(dist: StatDistribution, value: number, lowerIsBetter: boolean): number {
  const binW = (dist.hi - dist.lo) / dist.bins.length;
  let below = 0;
  dist.bins.forEach((c, i) => {
    const a = dist.lo + binW * i, b = a + binW;
    if (value >= b) below += c;
    else if (value > a) below += (c * (value - a)) / (binW || 1);
  });
  const share = below / (dist.n || 1);
  return Math.round((lowerIsBetter ? 1 - share : share) * 100);
}

/** Percentile at or above which a stat reads as good, and at or below which it reads as bad. */
export const PERCENTILE_GOOD = 70;
export const PERCENTILE_BAD = 30;

/** Tone for a "beats N%" figure: good, bad, or null for the middle of the league. */
export function percentileTone(pct: number | null | undefined): "good" | "bad" | null {
  if (pct == null || !Number.isFinite(pct)) return null;
  if (pct >= PERCENTILE_GOOD) return "good";
  if (pct <= PERCENTILE_BAD) return "bad";
  return null;
}

/* ------------------------------------------------------ percentile bands ---- */

/**
 * The stats-table columns shaded by where a season ranks in the league
 * (/api/players/:id/stat-percentiles). Every MLB stat column except:
 * - playing time (PA, IP);
 * - role counts (SV, HLD): a starter's zero is not a weakness;
 * - counts where more is worse (hitter SO, pitcher BB and L): against a pool
 *   that includes part-timers they grow with workload, so an ace with a 2.00
 *   ERA would paint red for pitching 190 innings. K %, BB % and BB/9 carry it;
 * - Launch Angle: the best angle is a band, not an extreme.
 * Units match the stats payload and the league distribution, so values
 * compare directly.
 */
export const BANDED_STATS: Record<"hitter" | "pitcher", readonly string[]> = {
  hitter: [
    // Standard
    "hits", "doubles", "hr", "runs", "rbi", "sb", "bb", "avg", "obp", "slg", "ops",
    // Advanced
    "woba", "wrcPlus", "iso", "babip", "kPct", "bbPct", "warFangraphs",
    // Statcast
    "xwoba", "xba", "xslg", "exitVelocity", "barrelPct", "hardHitPct", "sweetSpotPct", "chaseRate", "whiffPct", "sprintSpeed", "batSpeed",
    // Batted ball
    "groundBallPct", "lineDrivePct", "flyBallPct", "hrFbRate",
  ],
  pitcher: [
    // Standard
    "wins", "era", "whip", "so", "k9",
    // Advanced
    "fip", "xfip", "siera", "kPct", "bbPct", "kBbPct", "bb9", "hr9", "babip", "lobPct", "warFangraphs",
    // Statcast
    "xera", "xba", "xwoba", "avgFastballVelocity", "maxFastballVelocity", "avgSpinRate",
    "stuffPlus", "locationPlus", "pitchingPlus", "cswPct", "whiffPct", "chaseRate",
    // Batted balls against (migration 0117): a dash until the season's rows carry them.
    "barrelPct", "hardHitPct",
    // Batted ball
    "groundBallPct", "flyBallPct", "hrFbRate",
  ],
};

/** A season row needs this much playing time before its cells are shaded (tiny samples are not painted). */
export const BAND_MIN_SAMPLE: Record<"hitter" | "pitcher", { key: string; min: number; unit: "PA" | "IP" }> = {
  hitter: { key: "pa", min: 50, unit: "PA" },
  pitcher: { key: "ip", min: 20, unit: "IP" },
};

/** Band cut points: top 20 / 10 / 5 % green, bottom 20 / 10 / 5 % red. */
export const BAND_GOOD = [80, 90, 95] as const;
export const BAND_BAD = [20, 10, 5] as const;
export type PercentileBand = "g1" | "g2" | "g3" | "r1" | "r2" | "r3";

/** Stats-table shade for a league percentile (0-100, already flipped for lower-is-better). */
export function percentileBand(pct: number | null | undefined): PercentileBand | null {
  if (pct == null || !Number.isFinite(pct)) return null;
  if (pct >= BAND_GOOD[2]) return "g3";
  if (pct >= BAND_GOOD[1]) return "g2";
  if (pct >= BAND_GOOD[0]) return "g1";
  if (pct <= BAND_BAD[2]) return "r3";
  if (pct <= BAND_BAD[1]) return "r2";
  if (pct <= BAND_BAD[0]) return "r1";
  return null;
}

/**
 * League percentile (beatenPct) of every banded stat in one season row, against
 * that season's qualified distributions. Empty when the row is below
 * BAND_MIN_SAMPLE; a stat with no value or no distribution is left out.
 */
export function seasonPercentiles(
  kind: "hitter" | "pitcher",
  row: StatSeason,
  dists: Record<string, StatDistribution>,
): Record<string, number> {
  const sample = BAND_MIN_SAMPLE[kind];
  const out: Record<string, number> = {};
  if ((num(row[sample.key]) ?? 0) < sample.min) return out;
  for (const key of BANDED_STATS[kind]) {
    const v = num(row[key]);
    const d = dists[key];
    if (v == null || !d || d.n <= 0) continue;
    out[key] = beatenPct(d, v, LOWER_IS_BETTER[kind].has(key));
  }
  return out;
}
