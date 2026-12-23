/**
 * The draft room's chat as a member reads it (GET /api/hosted/drafts/:id/chat in hosted.routes.ts): the draft's newest
 * 500 lines, oldest first, with the reader's blocked members left out, and the reactions on the room's messages and
 * picks. Moved out of the website route unchanged so the app's chat (server/mobile/appDraft.ts) reads the
 * same lines. Until Nov 8 2026 the read took the room's FIRST 500, so a long draft never showed its newest lines.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { hostedDraftChat, hostedDraftEvents } from "../../shared/models/hostedLeagues";
import type { ReactionMap } from "../../shared/hosted/draftReactions";
import { deletedUserName } from "@shared/account/deletedUser";
import { hiddenUsersFor, notHidden } from "./chatSafety";
import type { HostedDb } from "./core/db";
import { roomReactions } from "./draftReactions";

/** The most lines a read returns. */
export const DRAFT_CHAT_READ_MAX = 500;

/** A line as stored, plus `displayName` on a deleted person's lines (Deleted User): the table holds no name. */
export type DraftChatRow = typeof hostedDraftChat.$inferSelect & { displayName?: string };

export interface DraftChatRead {
  messages: DraftChatRow[];
  reactions: ReactionMap;
  /** Reactions are on (migration 0117 applied). */
  reactionsReady: boolean;
}

/** `readerUserId`: whose blocks apply (the member, or the seat an admin views as). */
export async function draftChatRead(db: HostedDb, draftId: string, readerUserId: string): Promise<DraftChatRead> {
  const hidden = await hiddenUsersFor(db, readerUserId);
  // The newest 500, read newest first, then turned back to oldest first as the room lists them.
  const newestFirst: DraftChatRow[] = await (db as any)
    .select()
    .from(hostedDraftChat)
    .where(and(eq(hostedDraftChat.draftId, draftId), notHidden(hostedDraftChat.userId, hidden)))
    .orderBy(desc(hostedDraftChat.createdAt))
    .limit(DRAFT_CHAT_READ_MAX);
  // Account deletion leaves a person's lines under the stand-in id (server/account/deleteAccount.ts); name them.
  const messages = newestFirst.reverse().map((m) => { const name = deletedUserName(m.userId); return name ? { ...m, displayName: name } : m; });
  // Room Chat: reactions on the messages and the picks, off until migration 0117 is applied.
  // A failed reactions read never costs the room its messages.
  const { ready, reactions } = await roomReactions(db, draftId).catch((e) => { console.warn("[hosted] draft reactions:", e?.message ?? e); return { ready: false, reactions: {} as ReactionMap }; });
  return { messages, reactions, reactionsReady: ready };
}

/** What a line's chat event holds that its row does not: the name it went out under and where it was written. */
export interface DraftChatLineMeta { displayName: string | null; source: "site" | "discord" }

/**
 * Each line's name and source from its chat event (draftEngine.postChatMessage writes both there; the row keeps neither).
 * A line a Discord member with no linked account sent from #draft is named only here, as the room's live feed names it.
 * A line with no chat event left (taken down) has no entry. For the app's read: the website's chat read is unchanged.
 */
export async function draftChatLineMeta(db: HostedDb, draftId: string, messageIds: readonly string[]): Promise<Map<string, DraftChatLineMeta>> {
  if (!messageIds.length) return new Map();
  const rows: { payload: any }[] = await (db as any).select({ payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "chat"), inArray(sql`${hostedDraftEvents.payload}->>'messageId'`, [...messageIds])));
  const out = new Map<string, DraftChatLineMeta>();
  for (const { payload: p } of rows) {
    if (!p?.messageId) continue;
    out.set(String(p.messageId), { displayName: typeof p.displayName === "string" && p.displayName ? p.displayName : null, source: p.source === "discord" ? "discord" : "site" });
  }
  return out;
}
