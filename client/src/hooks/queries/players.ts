/**
 * Query hooks for `/api/players*`: the ones a league's player card and FanRanked's player page both make (the rest
 * are in `./playerSiteQueries`).
 *
 * Thin wrappers over `useQuery` + the key factories in `./players.keys`. Same rules as `./leagues.ts`: exact pre-existing URLs, every
 * option passed through, no defaults added, generic on the payload type.
 */
import { useQuery } from "@tanstack/react-query";
import type { BoardHistory, BoardMoves, PlayerGameLog } from "@shared/baseball/playerPage";
import { playerKeys, type PlayerIdArg } from "./players.keys";
import { withQueryFn, type QueryHookOptions } from "./shared";

export { playerKeys, playerUrls, playerKeyPredicates } from "./players.keys";
export type { PlayerIdArg } from "./players.keys";

/** `GET /api/players/:id/board-moves?mode=<mode>` — each live board then vs now (since his IL date, else 30 days). */
export function usePlayerBoardMoves<T = BoardMoves>(id: PlayerIdArg, mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.boardMoves(id, mode), options));
}

/** `GET /api/players/:id/board-history?mode=<mode>` — this season's weekly band, median and average plus every board's line. */
export function usePlayerBoardHistory<T = BoardHistory>(id: PlayerIdArg, mode: string, options?: QueryHookOptions<T>) {
  return useQuery(withQueryFn<T>(playerKeys.boardHistory(id, mode), options));
}

/** `GET /api/players/:id/game-log?season=<season>[&group=]` — newest first, with last-10 / last-30 / season totals. */
export function usePlayerGameLog<T = PlayerGameLog>(
  id: PlayerIdArg,
  season: number | string,
  group?: "hitting" | "pitching",
  options?: QueryHookOptions<T>,
) {
  return useQuery(withQueryFn<T>(playerKeys.gameLog(id, season, group), options));
}
