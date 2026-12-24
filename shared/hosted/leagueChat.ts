/**
 * League chat's rules (task B4, hardening plan 4.5), pure: what a message may hold, the six reactions and how one is
 * set, who an @mention reaches, and which lines are pictures. The I/O around them is server/hosted/leagueChat.ts; who
 * may report or block a line is shared/hosted/chatSafety.ts. Draft room chat keeps its own five reactions
 * (draftReactions.ts).
 */
import { isTeamManager, type ManagedTeam } from "./coManagers";

/**
 * The name a member's chat lines, board posts and reports go out under, in league chat and the draft room alike: the
 * acting team's, "Commissioner" for a commissioner with no team, else none.
 */
export const chatAuthorName = (m: { mine?: { name: string } | null; isCommissioner?: boolean }): string | null => m.mine?.name ?? (m.isCommissioner ? "Commissioner" : null);

/**
 * The author's team here: their only one, or, for a manager who runs several, the one the line was signed with. Null
 * for anyone with no team: a commissioner without one, a manager who left, or a Discord member with no linked
 * FanRanked account (`discord:<id>`). A linked Discord member who runs several teams speaks as themselves
 * (server/discord/chatIn.ts signs the line with their own name), so their line names no team.
 */
export function authorTeam(row: { userId: string; displayName?: string | null }, franchises: readonly (ManagedTeam & { id: string; name?: string | null })[]): string | null {
  const theirs = franchises.filter((f) => isTeamManager(f, row.userId)); // the owner's or a co-manager's line
  if (theirs.length <= 1) return theirs[0]?.id ?? null;
  return theirs.find((f) => f.name === row.displayName)?.id ?? null;
}

/** The longest message: the website's box stops here and the server cuts anything longer. */
export const CHAT_MAX = 500;

/** The six reactions on a league chat message, in the order the picker shows them. */
export const LEAGUE_CHAT_REACTIONS: readonly string[] = ["\u{1F44D}", "\u{1F525}", "\u{1F602}", "\u{1F62E}", "\u{1F622}", "\u{1F44E}"];
export const isLeagueChatReaction = (emoji: string): boolean => LEAGUE_CHAT_REACTIONS.includes(emoji);

/** A pasted picture is sent as a line of its own: "[image] /api/images/<id>" (or a full URL). */
export const CHAT_IMAGE = /^\[image\] (\/api\/images\/\S+|https?:\/\/\S+)$/;
/** The picture's address in a picture line, as stored (often site relative), or null for words. */
export const chatImagePath = (body: string): string | null => CHAT_IMAGE.exec(body)?.[1] ?? null;

/** The message as it is saved: trimmed and cut to CHAT_MAX. Empty means there is nothing to send. */
export const chatBody = (raw: unknown): string => String(raw ?? "").trim().slice(0, CHAT_MAX);

/** One message's reactions: emoji to the ids of the users behind it, in the order they reacted. */
export type ChatReactions = Record<string, string[]>;

/**
 * The reactions after one user sets an emoji on (true), off (false) or flips it ("toggle", the website's tap). A copy:
 * an emoji nobody holds any more drops out. Unchanged when the user's reaction already reads as asked.
 */
export function withReaction(cur: ChatReactions | null | undefined, emoji: string, userId: string, on: boolean | "toggle"): { reactions: ChatReactions; changed: boolean } {
  const out: ChatReactions = { ...(cur ?? {}) };
  const list = new Set(out[emoji] ?? []);
  const has = list.has(userId);
  const want = on === "toggle" ? !has : on;
  if (want === has) return { reactions: out, changed: false };
  if (want) list.add(userId); else list.delete(userId);
  if (list.size) out[emoji] = Array.from(list); else delete out[emoji];
  return { reactions: out, changed: true };
}

/** One emoji's chip: how many reacted and whether `me` did. */
export interface ChatReactionChip { emoji: string; count: number; mine: boolean }

/** A message's chips, the six in picker order and then anything else stored. Emoji nobody holds drop out. */
export function chatReactionChips(set: ChatReactions | null | undefined, me: string | null): ChatReactionChip[] {
  if (!set) return [];
  const order = [...LEAGUE_CHAT_REACTIONS, ...Object.keys(set).filter((e) => !LEAGUE_CHAT_REACTIONS.includes(e))];
  const out: ChatReactionChip[] = [];
  for (const emoji of order) {
    const ids = Array.isArray(set[emoji]) ? set[emoji] : [];
    if (ids.length) out.push({ emoji, count: ids.length, mine: !!me && ids.includes(me) });
  }
  return out;
}

/** A team name as an @mention compares it: trimmed, any case. */
export const mentionKey = (name: unknown): string => String(name ?? "").trim().toLowerCase();

/**
 * The one @mention matcher: "@everyone", or "@" and a team name, any case. Names go longest first, so where one name
 * starts another the longer wins ("@Bobcats" is never "@Bob" plus "cats"), and their special characters are escaped.
 * Group 1 is the team name as written; it is undefined for @everyone. Global, so read it with matchAll or replace.
 * Who a line notifies (mentionTargets), its Discord copy (discordChat.ts siteTextToDiscord) and its bold in the chat
 * (ChatPanel.tsx) all read lines through it.
 */
export function mentionPattern(names: readonly string[]): RegExp {
  const keys = Array.from(new Set(names.map(mentionKey).filter(Boolean))).sort((a, b) => b.length - a.length);
  const alts = keys.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`@(?:(${alts.length ? alts.join("|") : "(?!)"})|everyone\\b)`, "gi");
}

/**
 * Who an @mention reaches: @everyone is every manager, @<team name> that team's manager. Never the author. The caller
 * then leaves out anyone who blocked the author (server/hosted/chatSafety.ts blockersAmong).
 */
export function mentionTargets(body: string, franchises: readonly { userId?: string | null; name?: string | null }[], authorId: string): string[] {
  const targets = new Set<string>();
  const said = new Set<string>();
  let everyone = /@everyone\b/i.test(String(body ?? ""));
  for (const m of String(body ?? "").matchAll(mentionPattern(franchises.map((f) => String(f.name ?? ""))))) {
    if (m[1] === undefined) everyone = true;
    else said.add(mentionKey(m[1]));
  }
  for (const f of franchises) if (f.userId && (everyone || said.has(mentionKey(f.name)))) targets.add(f.userId);
  targets.delete(authorId);
  return Array.from(targets);
}

/** The chat_mention notice's words: who wrote and the start of the line. */
export const mentionText = (displayName: string | null, body: string): string => `${displayName ?? "A manager"}: ${body.slice(0, 140)}`;
