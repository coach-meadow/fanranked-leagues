/**
 * The Team tab's Board view: each
 * roster row's FanRanked staff board rank and its 30-day move, his dynasty and redraft consensus ranks and the range
 * across dynasty sources, his $ Earned in this league and his age. The server reads the public staff board
 * (server/lib/publicStaffBoard.ts), the dynasty consensus pool and Player Values; this only lays the cells out. Pure.
 */
import type { ViewCells } from "./teamViewCells";

/** The columns, keyed the way the cells are; never a category's key, so the strip never lands on one. */
export const BOARD_KEY = { board: "BOARD_RANK", dynasty: "BOARD_DYN", redraft: "BOARD_RED", move: "BOARD_MOVE", range: "BOARD_RANGE", earned: "BOARD_DOL", age: "BOARD_AGE" } as const;

/** His row on the published staff board: the rank and the move since the snapshot about 30 days back (null without one). */
export interface BoardEntryIn { rank: number; delta30d: number | null }
/** His row in the dynasty consensus pool (PlayerWithRankings): the ranks, the source range and his decimal age. */
export interface BoardPoolIn { dynastyRank?: number | null; seasonLongRank?: number | null; rankRange?: { min: number; max: number } | null; age?: number | null }

/** "46 to 148", or one number when every source agrees. */
export function sourceRangeText(r: { min: number; max: number } | null | undefined): string | null {
  if (!r || !Number.isFinite(r.min) || !Number.isFinite(r.max)) return null;
  return r.min === r.max ? String(r.min) : `${r.min} to ${r.max}`;
}

/** One row's cells. Off the board he has no board rank or move; outside the pool, no consensus ranks or range. */
export function boardCells(entry: BoardEntryIn | null | undefined, pool: BoardPoolIn | null | undefined, dollars: number | null | undefined): ViewCells {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const age = n(pool?.age);
  return {
    [BOARD_KEY.board]: n(entry?.rank),
    [BOARD_KEY.dynasty]: n(pool?.dynastyRank),
    [BOARD_KEY.redraft]: n(pool?.seasonLongRank),
    [BOARD_KEY.move]: entry ? n(entry.delta30d) : null,
    [BOARD_KEY.range]: sourceRangeText(pool?.rankRange),
    [BOARD_KEY.earned]: n(dollars),
    // Whole years, as the board and the player page say them.
    [BOARD_KEY.age]: age == null ? null : Math.floor(age),
  };
}
