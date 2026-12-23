/**
 * Draft room reactions (Room Chat, Nov 1 2026): the one-tap reactions on a pick or a message in a hosted draft's
 * Room Chat, and the key each target's reactions are stored, listed and streamed under. The five are the approved
 * board's (PhoneChat.dc.html), not league chat's six. The shape matches league chat's (migration 0074): emoji to
 * the ids of the users who reacted, toggled per user. Pure.
 */

export const DRAFT_REACTIONS = [
  { emoji: "\u{1F525}", label: "Fire" },
  { emoji: "\u{1F602}", label: "Laughing" },
  { emoji: "\u{1F62C}", label: "Grimace" },
  { emoji: "\u{1F44F}", label: "Clap" },
  { emoji: "\u{1F926}", label: "Facepalm" },
] as const;

export type DraftReactionKind = "message" | "pick";
/** One target's reactions: emoji to the user ids behind it. */
export type ReactionSet = Record<string, string[]>;
/** Every target in a draft: reactionKey to its set. */
export type ReactionMap = Record<string, ReactionSet>;

export const isDraftReaction = (emoji: unknown): emoji is string => DRAFT_REACTIONS.some((r) => r.emoji === emoji);
export const isReactionKind = (kind: unknown): kind is DraftReactionKind => kind === "message" || kind === "pick";

/** "pick:<selection id>" or "message:<chat message id>". */
export const reactionKey = (kind: DraftReactionKind, targetId: string): string => `${kind}:${targetId}`;

export interface ReactionChip { emoji: string; count: number; mine: boolean }

/** A target's chips in the set's order: how many reacted and whether `me` is one of them. Emoji nobody holds drop out. */
export function reactionChips(set: ReactionSet | null | undefined, me: string | null): ReactionChip[] {
  if (!set) return [];
  const out: ReactionChip[] = [];
  for (const { emoji } of DRAFT_REACTIONS) {
    const ids = set[emoji] ?? [];
    if (ids.length) out.push({ emoji, count: ids.length, mine: !!me && ids.includes(me) });
  }
  return out;
}

/** Rows (target, emoji, user) folded into a ReactionMap, in row order. */
export function foldReactionRows(rows: readonly { kind: string; targetId: string; emoji: string; userId: string }[]): ReactionMap {
  const out: ReactionMap = {};
  for (const r of rows) {
    if (!isReactionKind(r.kind)) continue;
    const set = (out[reactionKey(r.kind, r.targetId)] ??= {});
    const ids = (set[r.emoji] ??= []);
    if (!ids.includes(r.userId)) ids.push(r.userId);
  }
  return out;
}
