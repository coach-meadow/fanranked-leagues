import type { ValueView } from "./valueViews";

// Kept apart from valueViews.ts, which the site's entry bundle carries: only the league pages read a season this way
// (script/bundle-budget.ts, Nov 30 2026).

/**
 * One player's season in the three reads, with a rank for each among his side (hitters or pitchers) league-wide: the
 * off-season Team tab's Rank and $ columns. Gross is
 * `rank` and `dollars`; a projected season carries Gross only.
 */
export interface SeasonValueReads {
  rank: number | null; dollars: number | null;
  rate?: number | null; rateRank?: number | null;
  net?: number | null; netRank?: number | null;
  /** Hitters and pitchers together, by each read's dollars. */
  overallRank?: number | null; overallRateRank?: number | null; overallNetRank?: number | null;
}

/** The rank, overall rank and dollars a view reads from a player's season; Gross where the view has none. */
export function seasonValueRead(v: SeasonValueReads | null | undefined, view: ValueView): { rank: number | null; overall: number | null; dollars: number | null } {
  if (!v) return { rank: null, overall: null, dollars: null };
  if (view === "rate") return { rank: v.rateRank ?? null, overall: v.overallRateRank ?? null, dollars: v.rate ?? null };
  if (view === "net") return { rank: v.netRank ?? null, overall: v.overallNetRank ?? null, dollars: v.net ?? null };
  return { rank: v.rank, overall: v.overallRank ?? null, dollars: v.dollars };
}

/**
 * The read a Players board's Rank and $ follow: the one picked, or Gross where the board has no other (a points league
 * ranks by its points; a Playoff Draft board carries Gross only; a site that prices nobody ranks by stats). The desktop Players tab and the phone board both ask.
 */
export const boardValueRead = (picked: ValueView, o: { points: boolean; playoffDraft: boolean; noDollars?: boolean }): ValueView => (o.points || o.playoffDraft || o.noDollars ? "gross" : picked);
