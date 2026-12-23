/**
 * A draft queue from one of the manager's boards. The board's order, kept to the players this draft can take, becomes the manager's
 * queue for the draft, its first QUEUE_MAX. It is a copy: editing the board later leaves the queue alone until the
 * board is used again. The watch list and the switches stay as they were.
 */
import { boardRankMap, listUserBoards } from "../storage/userBoards.storage";
import { setQueue } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { resolveDraftPool, type PoolFilter } from "./pool";

/** The longest queue a manager keeps (the queue route's cap). */
export const QUEUE_MAX = 200;

/** The board's players in its order, kept to the ones `inPool` says this draft can take, at most QUEUE_MAX. */
export function boardQueueIds(boardOrder: Iterable<string>, inPool: (id: string) => boolean): { ids: string[]; outside: number } {
  const ids: string[] = [];
  let outside = 0;
  for (const id of boardOrder) {
    if (!inPool(id)) { outside++; continue; }
    if (ids.length < QUEUE_MAX) ids.push(id);
  }
  return { ids, outside };
}

export async function queueFromBoard(
  db: HostedDb,
  draft: { id: string; leagueId: string; poolFilter: unknown },
  franchiseId: string,
  userId: string,
  boardId: string,
): Promise<{ queued: number; board: string; outside: number }> {
  const board = (await listUserBoards(userId)).find((b) => b.id === boardId);
  if (!board) throw new DraftEngineError("not_found", "Board not found");
  const [order, pool] = await Promise.all([
    boardRankMap(board.id),
    resolveDraftPool(draft.poolFilter as PoolFilter, { leagueId: draft.leagueId }),
  ]);
  const { ids, outside } = boardQueueIds(order.keys(), (id) => pool.has(id));
  // The queue alone: setQueue keeps the saved watch list and switches when they are left undefined.
  await setQueue(db, draft.id, franchiseId, ids, undefined, undefined);
  return { queued: ids.length, board: board.name, outside };
}
