/**
 * hosted_draft_reactions (migration 0117): Room Chat reactions on a draft's messages and picks, one row per user,
 * emoji and target. Before then the
 * room reads as "reactions off" and the toggle refuses. The emoji set and the key format live in
 * shared/hosted/draftReactions.ts; the toggle with its stream event in server/hosted/draftReactions.ts.
 */
import { and, eq, sql } from "drizzle-orm";
import { tableExists } from "../hosted/schemaProbe";
import type { HostedDb } from "../hosted/core/db";
import { hostedDraftChat, hostedDraftSelections } from "@shared/models/hostedLeagues";
import { foldReactionRows, reactionKey, type DraftReactionKind, type ReactionMap, type ReactionSet } from "@shared/hosted/draftReactions";

const TABLE = "hosted_draft_reactions";
const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];

export const draftReactionsReady = (db: HostedDb): Promise<boolean> => tableExists(db, TABLE);

const fold = (rows: any[]) => foldReactionRows(rows.map((r) => ({ kind: String(r.target_kind), targetId: String(r.target_id), emoji: String(r.emoji), userId: String(r.user_id) })));

/** Every reaction in the draft, by target. Call draftReactionsReady first. */
export async function draftReactionMap(db: HostedDb, draftId: string): Promise<ReactionMap> {
  const r = await (db as any).execute(sql`select target_kind, target_id, emoji, user_id from hosted_draft_reactions
    where draft_id = ${draftId}::uuid order by created_at, user_id`);
  return fold(rowsOf(r));
}

/** One target's reactions. */
export async function targetReactionSet(tx: any, draftId: string, kind: DraftReactionKind, targetId: string): Promise<ReactionSet> {
  const r = await tx.execute(sql`select target_kind, target_id, emoji, user_id from hosted_draft_reactions
    where draft_id = ${draftId}::uuid and target_kind = ${kind} and target_id = ${targetId} order by created_at, user_id`);
  return fold(rowsOf(r))[reactionKey(kind, targetId)] ?? {};
}

/** Adds the user's reaction, or takes it back when it is already there. True when it is on afterwards. */
export async function toggleReactionRow(tx: any, input: { draftId: string; kind: DraftReactionKind; targetId: string; emoji: string; userId: string }): Promise<boolean> {
  const { draftId, kind, targetId, emoji, userId } = input;
  const gone = rowsOf(await tx.execute(sql`delete from hosted_draft_reactions
    where draft_id = ${draftId}::uuid and target_kind = ${kind} and target_id = ${targetId} and emoji = ${emoji} and user_id = ${userId}
    returning id`));
  if (gone.length) return false;
  await tx.execute(sql`insert into hosted_draft_reactions (draft_id, target_kind, target_id, emoji, user_id)
    values (${draftId}::uuid, ${kind}, ${targetId}, ${emoji}, ${userId}) on conflict do nothing`);
  return true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The target is this draft's: one of its chat messages, or one of its made picks. */
export async function reactionTargetExists(tx: any, draftId: string, kind: DraftReactionKind, targetId: string): Promise<boolean> {
  if (!UUID.test(targetId)) return false;
  const rows = kind === "message"
    ? await tx.select({ id: hostedDraftChat.id }).from(hostedDraftChat).where(and(eq(hostedDraftChat.id, targetId), eq(hostedDraftChat.draftId, draftId))).limit(1)
    : await tx.select({ id: hostedDraftSelections.id }).from(hostedDraftSelections).where(and(eq(hostedDraftSelections.id, targetId), eq(hostedDraftSelections.draftId, draftId))).limit(1);
  return rows.length > 0;
}
