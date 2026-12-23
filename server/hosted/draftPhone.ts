/**
 * A manager's phone in a draft held in a room: the read behind it. The TV's own feed (one read for the
 * board, the clock, the open spots and the best available), plus the manager's team, the phone pick waiting for the
 * commissioner's OK (named only for that team and the commissioner), and Draft Setup's pick rules where they are set.
 */
import { inArray } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { draftOptionsOf } from "../../shared/hosted/draftMath";
import { pendingPickOf } from "../../shared/hosted/draftRoomSettings";
import type { DraftPhoneRead } from "../../shared/hosted/draftPhone";
import type { HostedDb } from "./core/db";
import { loadDraftTvBoard } from "./draftTvBoard";

export async function draftPhoneRead(db: HostedDb, dm: { draft: any; mine?: { id: string } | null; isCommissioner?: boolean }, nowMs: number): Promise<DraftPhoneRead | null> {
  // The manager's own keepers show where the league hides the others' until the deadline; the commissioner sees all.
  const board = await loadDraftTvBoard(db, dm.draft.id, nowMs, { franchiseId: dm.mine?.id ?? null, isCommissioner: !!dm.isCommissioner });
  if (!board || board.kind !== "board") return null;
  const options = draftOptionsOf(dm.draft) as ReturnType<typeof draftOptionsOf> & { placeInSlot?: boolean; passEnds?: boolean };
  const mine = dm.mine?.id ?? null;
  const p = pendingPickOf(options.room, dm.draft);
  let pending: DraftPhoneRead["pending"] = null;
  if (p) {
    const named = dm.isCommissioner || p.franchiseId === mine;
    const [row] = named ? await (db as any).select({ name: players.name }).from(players).where(inArray(players.id, [p.playerId])) : [];
    pending = { pickNo: p.pickNo, franchiseId: p.franchiseId, player: named ? (row?.name ?? p.playerId) : null };
  }
  return { board, mine, pending, placeInSlot: !!options.placeInSlot, passEnds: !!options.passEnds };
}
