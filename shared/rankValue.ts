/**
 * The canonical rank→trade-value curve used across the League Hub and Trade
 * Feed: top-heavy so a #5 asset is worth far more than a #150 one, with a
 * token value for players outside the boards. Dynasty values price off the
 * STAFF dynasty board first, falling back to consensus dynasty rank.
 *
 * Shared by the team assessment engine, retro trade grades, the community
 * trade feed, the real-trade tape, and the client trade cards so "value"
 * means one thing everywhere (client and server import this same module).
 */

/** Rank used when a player appears on no board at all. */
const UNRANKED_RANK = 600;

export function rankValue(rank: number | null | undefined): number {
  if (rank == null) return 1000 / (UNRANKED_RANK + 25);
  return 1000 / (rank + 25);
}

/** Staff board first, consensus dynasty as the fallback price. */
export function dynastyTradeRank(
  staffRank: number | null | undefined,
  dynastyRank: number | null | undefined,
): number | null {
  return staffRank ?? dynastyRank ?? null;
}

/**
 * Which lens prices the trade: dynasty (staff board, dynasty-consensus
 * fallback) or redraft (season-long consensus).
 */
export type ValueBasis = "dynasty" | "redraft";

export function basisRank(
  basis: ValueBasis,
  staffRank: number | null | undefined,
  dynRank: number | null | undefined,
  seasonRank?: number | null,
): number | null {
  if (basis === "redraft") return seasonRank ?? null;
  return dynastyTradeRank(staffRank, dynRank);
}
