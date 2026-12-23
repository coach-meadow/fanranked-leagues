import { useMemo } from "react";
import type { RankingMode } from "@shared/schema";
import { listedDefaultOff } from "@shared/boards/userBoards";
import { useMyBoards, useMyBoardDetail } from "./use-my-board";

/**
 * The user's default board for a mode (the server marks it: the one he chose,
 * else his oldest board of that mode) plus a playerId -> rank lookup over its
 * entries. Everything is null/empty while signed out, boardless, or when he
 * turned the mode's default off (`off`: he has boards of the mode and chose
 * None), so call sites can render-nothing cheaply.
 */
export function useMyBoardRanks(mode: RankingMode, { enabled = true, withRanks = true }: { enabled?: boolean; /** False: only whether the board exists, without loading its entries. */ withRanks?: boolean } = {}) {
  const { boards, isLoading: listLoading } = useMyBoards({ enabled });
  const board = useMemo(() => (enabled ? boards.find((b) => b.mode === mode && b.isDefault) ?? null : null), [enabled, boards, mode]);
  const detail = useMyBoardDetail(withRanks ? board?.id ?? null : null);

  const ranks = useMemo(
    () => new Map((detail.data?.entries ?? []).map((e) => [e.playerId, e.rank])),
    [detail.data],
  );

  const off = useMemo(() => enabled && listedDefaultOff(boards, mode), [enabled, boards, mode]);

  return { board, ranks, off, isLoading: listLoading || (!!board && detail.isLoading) };
}
