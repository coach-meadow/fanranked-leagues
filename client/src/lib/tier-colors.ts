/**
 * Shared "how good is this rank" gradient used across the league dashboard's
 * rank-quality visuals: emerald (best) -> cyan -> blue -> amber -> red
 * (worst). Every consumer below only ever needed a subset of these five
 * stops in its own exact styling (chip vs cell vs dot vs solid legend
 * swatch) — the stops and per-style class strings are centralized here so
 * they all read from the same palette instead of five near-identical copies
 * drifting apart. Values are unchanged from what each file rendered before;
 * this is a dedup, not a re-theme.
 */

export const TIER_HEX = {
  emerald: "#10b981",
  cyan: "#06b6d4",
  blue: "#3b82f6",
  amber: "#f59e0b",
  red: "#ef4444",
} as const;

export type TierColorName = keyof typeof TIER_HEX;

/** Tailwind text-color classes (600 light / 400 dark) per stop. */
export const TIER_TEXT_CLASS: Record<TierColorName, string> = {
  emerald: "text-emerald-600 dark:text-emerald-400",
  cyan: "text-cyan-600 dark:text-cyan-400",
  blue: "text-blue-600 dark:text-blue-400",
  amber: "text-amber-600 dark:text-amber-400",
  red: "text-red-600 dark:text-red-400",
};

/** Absolute-rank 5-stop tier: Top 25 / Top 50 / Top 100 / Top 200 / else. */
export function absoluteRankTier(rank: number): TierColorName {
  if (rank <= 25) return "emerald";
  if (rank <= 50) return "cyan";
  if (rank <= 100) return "blue";
  if (rank <= 200) return "amber";
  return "red";
}

/** The same tier's text on a 12% tint of itself: the Team page's Ranks cells (Team Page Views, Oct 29 2026). */
const TIER_TINT_CLASS: Record<TierColorName, string> = {
  emerald: "bg-emerald-600/[0.12] dark:bg-emerald-400/[0.12]",
  cyan: "bg-cyan-600/[0.12] dark:bg-cyan-400/[0.12]",
  blue: "bg-blue-600/[0.12] dark:bg-blue-400/[0.12]",
  amber: "bg-amber-600/[0.12] dark:bg-amber-400/[0.12]",
  red: "bg-red-600/[0.12] dark:bg-red-400/[0.12]",
};
export function absoluteRankTintClass(rank: number): string {
  const t = absoluteRankTier(rank);
  return `${TIER_TEXT_CLASS[t]} ${TIER_TINT_CLASS[t]}`;
}
