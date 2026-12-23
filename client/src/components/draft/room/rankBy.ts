/**
 * Rank By: which ranking a manager's own Rk column and player list read. Pure. It is one person's view
 * of the room, kept per draft on their device: it never reaches the server's draft, so autopick still takes that
 * manager's queue and then the league's board, and nobody else's room changes. There is no commissioner version.
 *
 * The consensus boards come from GET /api/hosted/drafts/:id/rank-boards, each one's place over this draft's pool, the
 * same numbering as the room's own rank. My Rankings is the manager's default board for this kind of draft
 * (shared/hosted/preDraft.ts boardModeForDraft), numbered as they ranked it.
 *
 * Live Draft offers the same menu over a synced league's dynasty board: the room's board (Blended), FR
 * Rank (the staff dynasty board) and Expert Consensus, each its place over this draft's pool, and My Rankings (the
 * member's default dynasty board, numbered as they ranked it). It changes only the member's list and Rk; the odds, the
 * plan and the CPU picks stay on the room's board, which is how the other managers are modeled to draft.
 *
 * A dynasty mock offers the same menu. Over a league's board, in Live Draft and in that league's mock,
 * the list reads FR Rank until the member picks another ranking ("I would stick with the staff rankings"), and the choice
 * is kept per league, so it carries between the two. A custom dynasty mock reads its own board until changed.
 */
import { DYNASTY_BOARD_COPY, poolRanks, type DynastyBoard } from "@shared/mockDraft/boards";
import type { PoolPlayer } from "@shared/mockDraft/types";
import { DYNASTY_RANK_HEADERS } from "@/lib/mockDraft/dynastyView";
import { chosenRankBy, rankByOptions, ranksFor, ROOM_DEFAULT_RANK_BY, type RankBoards, type RankBy, type RankByOption } from "@shared/hosted/draftRankBy";

export { chosenRankBy, rankByOptions, ranksFor, ROOM_DEFAULT_RANK_BY, type RankBoards, type RankBy, type RankByOption };

/** The manager's Rank By, as the room reads it. */
export interface RoomRankBy {
  options: RankByOption[];
  value: RankBy;
  onChange: (r: RankBy) => void;
  /** The chosen ranking by player id; null for the league's board, and until the chosen one has loaded. */
  ranks: ReadonlyMap<string, number> | null;
  loading: boolean;
}

/** A league's dynasty board reads FR Rank (the staff dynasty board) until the member picks another ranking. */
export const LEAGUE_DYNASTY_RANK_BY: RankBy = "staff";

/** Live Draft's and a dynasty mock's menu over a dynasty board: the room's board leads and names itself (when known), then
 *  the pool's two rank columns (FR Rank only when the pool carries it), then My Rankings once the member has a dynasty
 *  board. */
export function followRankByOptions(board: DynastyBoard | null, o: { myBoard: boolean; staff?: boolean }): RankByOption[] {
  return [
    { key: "league", label: board ? `Board (${DYNASTY_BOARD_COPY[board].label})` : "Room Board", short: "Board" },
    ...(o.staff === false ? [] : [{ key: "staff" as const, label: DYNASTY_RANK_HEADERS.fr, short: DYNASTY_RANK_HEADERS.fr }]),
    { key: "consensus", label: DYNASTY_RANK_HEADERS.consensus, short: "Consensus" },
    ...(o.myBoard ? [{ key: "mine" as const, label: "My Rankings", short: "Mine" }] : []),
  ];
}

/** Live Draft's ranks for a choice: FR Rank and Expert Consensus as each one's place over the pool (drafted players
 *  counted, like the room's own Rk), My Rankings as ranked; null for the room's board, or while My Rankings loads. */
export function followRanksFor(value: RankBy, pool: readonly Pick<PoolPlayer, "id" | "frRank" | "expertRank">[], mine: ReadonlyMap<string, number> | null | undefined): ReadonlyMap<string, number> | null {
  if (value === "mine") return mine?.size ? mine : null;
  if (value !== "staff" && value !== "consensus") return null;
  return poolRanks(pool.map((p) => ({ id: p.id, ranks: { staff: p.frRank ?? null, consensus: p.expertRank ?? null } })), value);
}
