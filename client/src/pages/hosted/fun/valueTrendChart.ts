/**
 * The drawing math of the player card's Value Trend chart (PlayerProfile.tsx): where the plot starts and ends,
 * which tier band covers which dollars, which labels have room, and which day a finger or the mouse is on.
 * No prices are worked out here; the dollars, ranks and tier cutoffs arrive from the server and are only placed.
 */

export type TrendTier = { rank: number; dollars: number };
export type TrendTiers = { kind: "H" | "P"; star: TrendTier; starter: TrendTier; bench: TrendTier };
export type TierKey = "star" | "starter" | "bench" | "below";

/** The tier a rank falls in, by the league's own cutoffs. No rank or no cutoffs reads as bench. */
export function tierOf(rank: number | null, tiers: TrendTiers | null): TierKey {
  if (rank == null || !tiers) return "bench";
  return rank <= tiers.star.rank ? "star" : rank <= tiers.starter.rank ? "starter" : rank <= tiers.bench.rank ? "bench" : "below";
}

/**
 * The dollars the plot covers: every point, every cutoff and the season value, with a little air above the high
 * and below the low so the two labels that sit there stay inside the plot.
 */
export function trendDomain(vals: number[], tiers: TrendTiers | null, seasonValue: number | null): { lo: number; hi: number } {
  const lo = Math.min(-2, ...vals, tiers ? tiers.bench.dollars - 2 : 0);
  const hi = Math.max(8, ...vals, tiers ? tiers.star.dollars + 4 : 0, seasonValue ?? 0);
  const span = hi - lo;
  return { lo: lo - span * 0.07, hi: hi + span * 0.04 };
}

export type TrendBand = { key: TierKey; top: number; bottom: number; cutoff: string };

/** The four bands from the top of the plot down, each with the line that says where it is cut. */
export function tierBands(tiers: TrendTiers | null, lo: number, hi: number): TrendBand[] {
  if (!tiers) return [];
  const bands: TrendBand[] = [
    { key: "star", top: hi, bottom: tiers.star.dollars, cutoff: `Top ${tiers.star.rank}` },
    { key: "starter", top: tiers.star.dollars, bottom: tiers.starter.dollars, cutoff: `Top ${tiers.starter.rank}` },
    { key: "bench", top: tiers.starter.dollars, bottom: tiers.bench.dollars, cutoff: `Top ${tiers.bench.rank}` },
    { key: "below", top: tiers.bench.dollars, bottom: lo, cutoff: `Rank ${tiers.bench.rank + 1}+` },
  ];
  return bands.filter((b) => b.top > b.bottom);
}

/** How much of a tier's label fits beside a band this many pixels tall: its name and cutoff, its name alone, or nothing. */
export function gutterLabelLines(bandHeight: number): 0 | 1 | 2 {
  return bandHeight >= 30 ? 2 : bandHeight >= 12 ? 1 : 0;
}

/** Axis values that have room: one closer than `minGap` pixels to the one kept before it is left out. */
export function spacedTicks(values: number[], y: (v: number) => number, minGap = 12): number[] {
  const kept: number[] = [];
  for (const v of Array.from(new Set(values)).sort((a, b) => b - a)) {
    if (kept.length === 0 || Math.abs(y(v) - y(kept[kept.length - 1])) >= minGap) kept.push(v);
  }
  return kept;
}

/** The point nearest a horizontal position inside the plot, for the readout under a finger or the mouse. */
export function nearestPoint(px: number, x0: number, x1: number, count: number): number {
  if (count < 2 || x1 <= x0) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(((px - x0) / (x1 - x0)) * (count - 1))));
}

/** Where a label hangs off a point: clear of the plot's left and right edges. */
export function labelAnchor(x: number, x0: number, x1: number, room = 26): "start" | "middle" | "end" {
  return x - x0 < room ? "start" : x1 - x < room ? "end" : "middle";
}

/** Room a year needs under its point: four digits, or two with an apostrophe. The first and last labels hang off their
 *  points toward the middle, so each needs about half a label more than its width. */
const YEAR_FULL_PX = 44, YEAR_SHORT_PX = 26;

/**
 * The year under each Career point, given the pixels between two points: "2024" where there is room, "'24" where
 * there is less, and on a long career on a phone only every second or third year, counted back from the newest so
 * the latest season always has its label. A season left without one reads null.
 */
export function careerYearLabels(seasons: readonly string[], stepPx: number): (string | null)[] {
  if (stepPx >= YEAR_FULL_PX) return [...seasons];
  const every = Math.max(1, Math.ceil(YEAR_SHORT_PX / Math.max(1, stepPx)));
  const last = seasons.length - 1;
  return seasons.map((s, i) => ((last - i) % every === 0 ? `'${s.slice(2)}` : null));
}

/** The panel's views: the last 7, 15 or 30 games, the season to date, or one point a season of his career. */
export type TrendMode = "7" | "15" | "30" | "season" | "career";

/** The views in the order the panel lists them, with their names. */
export const TREND_MODES: readonly (readonly [TrendMode, string])[] = [["7", "Rolling 7"], ["15", "Rolling 15"], ["30", "Rolling 30"], ["season", "Season to Date"], ["career", "Career"]];

/** One game of a season's trend as the server sends it: each window's value and rank, and the season to date's. */
export interface TrendRow {
  date: string;
  v7?: number | null; v15?: number | null; v30?: number | null; vs?: number | null;
  r7?: number | null; r15?: number | null; r30?: number | null; rs?: number | null;
}
export interface TrendPoint { date: string; v: number; r: number | null }

/** The points one view draws from a season's rows: the games that view has a value for, in order. */
export function trendPoints(rows: readonly TrendRow[], mode: Exclude<TrendMode, "career">): TrendPoint[] {
  const [vk, rk] = mode === "season" ? (["vs", "rs"] as const) : ([`v${mode}`, `r${mode}`] as const);
  const out: TrendPoint[] = [];
  for (const row of rows) {
    const v = row[vk];
    if (v != null) out.push({ date: row.date, v, r: row[rk] ?? null });
  }
  return out;
}

/**
 * The view the panel opens on: Rolling 15 while it has a line to draw, else the nightly season value, else his
 * career. A league whose season has no games yet has neither in-season line, and the panel used to open on "Not
 * enough games yet for a rolling window" with no past season offered.
 */
export function trendOpensOn(rolling: readonly TrendRow[], seasonPoints: number): TrendMode {
  if (rolling.filter((r) => r.v15 != null).length >= 2) return "15";
  return seasonPoints >= 2 ? "season" : "career";
}

/**
 * The season the panel shows: the one picked; else the league's own
 * while it has games to draw; else his newest season, so a league in its offseason opens the year he just played.
 * Null until one of them is known.
 */
export function trendYear(picked: number | null, leagueYear: number | null, leagueHasGames: boolean, newest: number | null): number | null {
  if (picked != null) return picked;
  return leagueHasGames ? leagueYear : newest ?? leagueYear;
}

/** The years the picker lists, newest first: his seasons, with the league's own and the one showing always among them. */
export function trendYearOptions(seasons: readonly number[], leagueYear: number | null, showing: number | null): number[] {
  const all = new Set<number>(seasons);
  for (const y of [leagueYear, showing]) if (y != null) all.add(y);
  return Array.from(all).sort((a, b) => b - a);
}
