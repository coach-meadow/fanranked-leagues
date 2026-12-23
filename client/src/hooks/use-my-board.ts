import { useQuery } from "@tanstack/react-query";
import { HAS_BOARD_PAGES } from "@/lib/sitePages";
import { useAuth } from "@/hooks/use-auth";
import type { RankingMode } from "@shared/schema";

/**
 * Client-side access to the logged-in user's boards. Every "your rank" surface on the site reads
 * through these hooks as a SEPARATE authenticated request merged client-side
 * by playerId — never joined into cached public endpoints (the perf
 * guardrail in the plan doc).
 *
 * Query keys match the MyBoards editor page exactly, so the editor, the
 * player-page chip, the league-hub column, and the trade calculator all share
 * one cache entry per board.
 */

export interface MyBoardSummary {
  id: string;
  name: string;
  slug: string | null;
  mode: RankingMode | null;
  visibility: "private" | "unlisted" | "public";
  entryCount: number;
  updatedAt: string | null;
  createdAt: string | null;
  /** Every feature on the site reads this board for its mode (shared/boards/userBoards.ts pickDefaultBoard). A
   *  mode whose boards are all false is one the member turned off ("None" on My Boards). */
  isDefault: boolean;
  /** The board's first five players in rank order (the list endpoint only; My HQ's board cards). */
  top?: { rank: number; playerId: string; playerName: string; team: string; positions: string[]; staffRank: number | null; staffGap: number | null }[];
}

export interface MyBoardEntry {
  entryId: string;
  rank: number;
  tier: number | null;
  notes: string | null;
  playerId: string;
  playerName: string;
  team: string;
  positions: string[];
  age: number | null;
  isProspect: boolean;
  /** The staff board's and the expert consensus's rank for this player in the board's mode (null when unranked). */
  staffRank: number | null;
  consensusRank: number | null;
  /** Rank spots the member is above (+) or below (-) the staff / consensus (shared/boards/boardImport.ts rankGap). */
  staffGap: number | null;
  consensusGap: number | null;
}

/** GET /api/user/boards/:id: the board, its entries and the staff comparison. */
export interface MyBoardDetail {
  board: MyBoardSummary;
  entries: MyBoardEntry[];
  /** False when no staff board covers the mode (then staffRank is null everywhere). */
  hasStaffBoard: boolean;
  /** The players ranked furthest above (higher) and below (lower) the staff, biggest gap first, five each. */
  disagreements: { higher: (MyBoardEntry & { gap: number })[]; lower: (MyBoardEntry & { gap: number })[] };
  /** The staff board's best players this board leaves off (up to ten). */
  missing: { playerId: string; playerName: string; team: string; positions: string[]; staffRank: number }[];
}

/** The user's board list. Disabled (returns nothing) when signed out or `enabled` is false. */
export function useMyBoards({ enabled = true }: { enabled?: boolean } = {}) {
  const { isAuthenticated } = useAuth();
  const query = useQuery<{ boards: MyBoardSummary[] }>({
    queryKey: ["/api/user/boards"],
    enabled: HAS_BOARD_PAGES && enabled && isAuthenticated,
  });
  return { ...query, boards: query.data?.boards ?? [] };
}

/** Full entries for one board. Pass null to disable. `fresh` refetches on mount (the editor, which must not edit a
 *  stale cached copy). */
export function useMyBoardDetail(boardId: string | null, opts: { fresh?: boolean } = {}) {
  const { isAuthenticated } = useAuth();
  return useQuery<MyBoardDetail>({
    queryKey: [`/api/user/boards/${boardId}`],
    enabled: isAuthenticated && !!boardId,
    ...(opts.fresh ? { refetchOnMount: "always" as const } : {}),
  });
}
