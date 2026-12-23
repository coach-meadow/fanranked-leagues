/**
 * Draft Room Settings: the commissioner's saves. The rules (defaults, choices,
 * the check) are shared/hosted/draftRoomSettings.ts; the settings live in the draft's options bag (saveDraftOptions),
 * so no migration is needed. Show Last Pick Again stamps the pick for the TV to show once more.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { draftOptionsOf } from "../../shared/hosted/draftMath";
import { roomSettingsOf, roomSettingsPatch, type DraftRoomSettings } from "../../shared/hosted/draftRoomSettings";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { saveDraftOptions } from "./draftOptions";

/** Save the commissioner's changes; the settings as they stand after. */
export async function saveRoomSettings(db: HostedDb, draftId: string, body: unknown): Promise<DraftRoomSettings> {
  const checked = roomSettingsPatch(body);
  if ("error" in checked) throw new DraftEngineError("bad_settings", checked.error);
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
    if (!row) throw new DraftEngineError("not_found", "Draft not found");
    const room = { ...(draftOptionsOf(row).room ?? {}), ...checked.patch };
    await saveDraftOptions(tx, draftId, { room });
    return roomSettingsOf(room);
  });
}

/** Show Last Pick Again: the newest pick made at the draft (keepers left out) goes full screen on the TV once more. */
export async function replayLastPick(db: HostedDb, draftId: string, nowMs: number): Promise<{ pickNo: number }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
    if (!row) throw new DraftEngineError("not_found", "Draft not found");
    const [last] = await tx.select({ pickNo: hostedDraftSelections.pickNo }).from(hostedDraftSelections)
      .where(and(eq(hostedDraftSelections.draftId, draftId), ne(hostedDraftSelections.madeBy, "keeper")))
      .orderBy(desc(hostedDraftSelections.createdAt), desc(hostedDraftSelections.pickNo)).limit(1);
    if (!last) throw new DraftEngineError("no_pick", "No pick has been made yet.");
    await saveDraftOptions(tx, draftId, { room: { ...(draftOptionsOf(row).room ?? {}), replay: { pickNo: Number(last.pickNo), at: nowMs } } });
    return { pickNo: Number(last.pickNo) };
  });
}
