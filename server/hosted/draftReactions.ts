/**
 * Room Chat reactions (draft room overhaul, Nov 1 2026): a member's one-tap reaction on a pick or a message in a
 * hosted draft's room. A toggle writes the row and appends a "reaction" event carrying the target's whole set, so
 * every open room updates from the draft stream without a refetch. Until migration 0117 is applied the room reads
 * reactions as off and the toggle refuses with not_ready. Storage: server/storage/draftReactions.storage.ts.
 */
import { appendEvent, lockDraftRow } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { draftReactionMap, draftReactionsReady, reactionTargetExists, targetReactionSet, toggleReactionRow } from "../storage/draftReactions.storage";
import { isDraftReaction, isReactionKind, reactionKey, type ReactionMap, type ReactionSet } from "@shared/hosted/draftReactions";

export const REACTIONS_NOT_READY = "Reactions open once migration 0117 is applied";

/** The draft's reactions for the room, and whether reactions are on at all. */
export async function roomReactions(db: HostedDb, draftId: string): Promise<{ ready: boolean; reactions: ReactionMap }> {
  if (!(await draftReactionsReady(db))) return { ready: false, reactions: {} };
  return { ready: true, reactions: await draftReactionMap(db, draftId) };
}

export async function toggleDraftReaction(db: HostedDb, input: { draftId: string; kind: unknown; targetId: unknown; emoji: unknown; userId: string }): Promise<{ key: string; reactions: ReactionSet }> {
  const { draftId, kind, emoji, userId } = input;
  const targetId = String(input.targetId ?? "");
  if (!isReactionKind(kind)) throw new DraftEngineError("bad_request", "React to a pick or a message");
  if (!isDraftReaction(emoji)) throw new DraftEngineError("bad_request", "That reaction is not one of the five");
  if (!(await draftReactionsReady(db))) throw new DraftEngineError("not_ready", REACTIONS_NOT_READY);
  return db.transaction(async (tx) => {
    // The draft's row lock first, as every draft write takes it: two reactions on one target land one after the
    // other, so each event carries the set with the earlier one in it.
    await lockDraftRow(tx, draftId);
    if (!(await reactionTargetExists(tx, draftId, kind, targetId))) throw new DraftEngineError("not_found", kind === "pick" ? "That pick is not in this draft" : "That message is not in this draft");
    await toggleReactionRow(tx, { draftId, kind, targetId, emoji, userId });
    const reactions = await targetReactionSet(tx, draftId, kind, targetId);
    const key = reactionKey(kind, targetId);
    await appendEvent(tx, draftId, "reaction", { key, reactions });
    return { key, reactions };
  });
}
