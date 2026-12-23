/** A chat line written into a draft's room, and one taken out. */
import { and, eq, sql } from "drizzle-orm";
import { CHAT_REMOVED_EVENT } from "@shared/hosted/chatSafety";
import { hostedDraftChat, hostedDraftEvents } from "../../shared/models/hostedLeagues";
import { assertMayPost } from "./chatSuspension";
import type { HostedDb } from "./core/db";
import { appendEvent, lockDraftRow } from "./draftEvents";

/** Chat message: persisted AND appended to the event stream so draft-room
 *  clients get one ordered feed (FR-SOC-1). A suspended member's line is refused first (403 suspended, chatSuspension.ts). */
export async function postChatMessage(db: HostedDb, draftId: string, userId: string, body: string, displayName: string | null, source: "site" | "discord" = "site") {
  await assertMayPost(db, userId);
  return db.transaction(async (tx) => {
    const [msg] = await tx.insert(hostedDraftChat).values({ draftId, userId, body }).returning();
    await appendEvent(tx, draftId, "chat", {
      messageId: msg.id,
      userId,
      displayName,
      body,
      source, // "discord" lines came from #draft and are not mirrored back
      at: msg.createdAt instanceof Date ? msg.createdAt.toISOString() : msg.createdAt,
    });
    return msg;
  });
}

/**
 * A commissioner or an admin takes a line out of the room. The event log loses the words too, or a replay would bring
 * them back: the old event becomes a chat_removed in place, keeping its number, and a new one tells the rooms already
 * past it. False when the draft has no such line.
 */
export async function removeChatMessage(db: HostedDb, draftId: string, messageId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockDraftRow(tx, draftId);
    const gone = await tx.delete(hostedDraftChat).where(and(eq(hostedDraftChat.id, messageId), eq(hostedDraftChat.draftId, draftId))).returning({ id: hostedDraftChat.id });
    if (!gone.length) return false;
    await tx.update(hostedDraftEvents).set({ type: CHAT_REMOVED_EVENT, payload: { messageId } })
      .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "chat"), sql`${hostedDraftEvents.payload}->>'messageId' = ${messageId}`));
    await appendEvent(tx, draftId, CHAT_REMOVED_EVENT, { messageId });
    return true;
  });
}
