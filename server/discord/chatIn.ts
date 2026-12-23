/**
 * Chat from Discord into the league (integration phase 2, Sep 22 2026). A
 * message in a connected server's chat channel becomes league chat under the
 * sender's team name (or their Discord name until they link), marked source =
 * discord with the Discord message id (migration 0086, probed). Deletes and
 * edits in Discord follow. Messages our own webhook or any bot posted are
 * ignored, which is what stops the mirror looping. A suspended member's line, linked or not
 * (hosted/chatSuspension.ts), is not copied in, and an edit of one copied before the suspension leaves the copy as it was.
 *
 * Nov 9 2026: the rows are written by the chat's owner (hosted/leagueChat.ts), so a line from Discord sends the same
 * @mention notices as one from the site. Mentions, channels, roles and custom emoji read as names instead of ids, a
 * long message runs over several lines instead of being cut, each picture is a line of its own, and a reaction with
 * one of the site's six emoji lands on the chat row (shared/hosted/discordChat.ts has the rules).
 *
 * Later the same day: every chat channel paired with a channel of the server is copied, not only the chat channel
 * (server/hosted/chatChannels.ts holds the pairs), each message into the channel it was said in, and a Discord reply
 * to a line the league knows is saved as a reply to it.
 */
import { and, eq, sql } from "drizzle-orm";
import { managedTeamsWhere } from "../hosted/teamManagers";
import { chatLanguageProblem } from "../../shared/hosted/profanity";
import { discordMessageLines, siteReactionFor, type DiscordNames } from "../../shared/hosted/discordChat";
import { hostedDiscordGuilds } from "../../shared/models/hostedDiscord";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "../hosted/core/db";
import { isSuspended } from "../hosted/chatSuspension";
import { channelByDiscordId, pairedChannels } from "../hosted/chatChannels";
import { saveDiscordChat, editDiscordChat, removeDiscordChat, discordChatRows, discordChatRow, reactToLeagueChat, carryReactionToDiscord } from "../hosted/leagueChat";
import { discordConfig, thrownMessage } from "./api";
import { CHANNEL_KEYS, guildConnection, type GuildConnection } from "./guild";
import { linkForDiscordUser } from "./link";
import { matchedTeamName } from "./memberMatch";
import { cardForThread, chatRowForCopy } from "./post";

interface MentionedUser { id: string; username?: string; global_name?: string | null; member?: { nick?: string | null } | null }

export interface GatewayMessage {
  id: string; channel_id: string; guild_id?: string; content?: string; webhook_id?: string; timestamp?: string;
  author?: { id: string; username: string; global_name?: string | null; bot?: boolean };
  member?: { nick?: string | null } | null;
  attachments?: { url: string; content_type?: string | null }[];
  mentions?: MentionedUser[]; mention_roles?: string[]; mention_everyone?: boolean;
  /** Set on a Discord reply: the message it answers. */
  message_reference?: { message_id?: string; channel_id?: string } | null;
}

const isMember = (m: GatewayMessage): boolean => !!m.author && !m.author.bot && !m.webhook_id;
const nameOf = (m: GatewayMessage): string => (m.member?.nick || m.author?.global_name || m.author?.username || "Discord member").slice(0, 60);
const imagesOf = (m: GatewayMessage): string[] => (m.attachments ?? []).filter((a) => a.url && (!a.content_type || a.content_type.startsWith("image/"))).map((a) => a.url);

/** The chat line a Discord message becomes in the draft room or a board thread, or null when it is not ours to copy: a bot, nothing to say, or words the site would refuse. Pure, for tests. */
export function chatLineFrom(m: GatewayMessage): { body: string; discordUserId: string; discordName: string } | null {
  if (!isMember(m)) return null;
  const text = String(m.content ?? "").trim();
  const body = [text, ...imagesOf(m).map((u) => `[image] ${u}`)].filter(Boolean).join("\n").slice(0, 500);
  if (!body || chatLanguageProblem(text)) return null;
  return { body, discordUserId: m.author!.id, discordName: nameOf(m) };
}

const NO_NAMES: DiscordNames = { users: {}, channels: {}, roles: {} };

/**
 * A Discord message as league chat: its lines (words with names for ids, split when long, then a line per picture),
 * who said it, and whether Discord let them ping everyone (a real @everyone, or the league's Managers role). Null for
 * a bot, a message with nothing to show, or words the site would refuse. Pure, for tests.
 */
export function chatMessageFrom(m: GatewayMessage, names: DiscordNames = NO_NAMES): { lines: string[]; discordUserId: string; discordName: string; everyone: boolean } | null {
  if (!isMember(m)) return null;
  const text = String(m.content ?? "").trim();
  if (chatLanguageProblem(text)) return null;
  const lines = discordMessageLines(text, imagesOf(m), names);
  if (!lines.length) return null;
  const everyone = !!m.mention_everyone || (m.mention_roles ?? []).some((id) => names.roles[id] === "everyone");
  return { lines, discordUserId: m.author!.id, discordName: nameOf(m), everyone };
}

/** The names a league gives its server's roles and channels: the Managers role reads as "everyone", each league channel by its key. Pure, for tests. */
export function leagueNames(conn: Pick<GuildConnection, "roleId" | "channels"> | null): Pick<DiscordNames, "channels" | "roles"> {
  const roles: Record<string, string> = {}, channels: Record<string, string> = {};
  if (conn?.roleId) roles[conn.roleId] = "everyone";
  const commish = conn?.channels["role:commissioner"];
  if (commish) roles[commish] = "Commissioner";
  for (const k of CHANNEL_KEYS) { const id = conn?.channels[k]; if (id) channels[id] = k; }
  return { roles, channels };
}

/**
 * Who a Discord member speaks as in a league: their team when they linked an account and run exactly one; else the
 * team the commissioner matched them to (memberMatch.ts), still under their Discord id; else their own name.
 */
async function speakerFor(db: HostedDb, leagueId: string, discordUserId: string, discordName: string): Promise<{ userId: string; displayName: string }> {
  const link = await linkForDiscordUser(db, discordUserId);
  if (!link) {
    const team = await matchedTeamName(db, leagueId, discordUserId).catch(() => null);
    return { userId: `discord:${discordUserId}`, displayName: (team ?? discordName).slice(0, 60) };
  }
  // A member who runs several teams speaks as themselves, not as whichever team came back first.
  const teams = await db.select({ name: hostedFranchises.name }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, leagueId), await managedTeamsWhere(db, link.userId))).limit(2);
  const f = teams.length === 1 ? teams[0] : null;
  return { userId: link.userId, displayName: (f?.name ?? link.globalName ?? link.username ?? discordName).slice(0, 60) };
}

/** Every name a message's markup needs: each mentioned member as the league knows them, plus the league's roles and channels. */
async function namesFor(db: HostedDb, leagueId: string, m: GatewayMessage): Promise<DiscordNames> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  // A channel the league mirrors reads by the name both sides show it under.
  const paired: Record<string, string> = {};
  for (const c of await pairedChannels(db, leagueId).catch(() => [])) if (c.discordChannelId) paired[c.discordChannelId] = c.slug;
  const users: Record<string, string> = {};
  for (const u of (m.mentions ?? []).slice(0, 25)) {
    const fallback = (u.member?.nick || u.global_name || u.username || "member").slice(0, 60);
    users[u.id] = (await speakerFor(db, leagueId, u.id, fallback).catch(() => null))?.displayName ?? fallback;
  }
  const names = leagueNames(conn);
  return { users, roles: names.roles, channels: { ...names.channels, ...paired } };
}

async function leagueForChatChannel(db: HostedDb, channelId: string): Promise<string | null> {
  const [row] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds)
    .where(and(eq(hostedDiscordGuilds.status, "connected"), sql`${hostedDiscordGuilds.channels}->>'chat' = ${channelId}`)).limit(1);
  return row?.leagueId ?? null;
}

/** Where a message said in a server channel lands: the league, its chat channel (null for the main one), and that channel's rules. */
interface ChatTarget {
  leagueId: string; channelId: string | null;
  /** The chat channel's row, whose read mark the message moves; null for a league whose channels are not paired yet. */
  rowId: string | null;
  isPrivate: boolean; readOnly: boolean;
}

/**
 * The chat channel a server channel is paired with, in a league whose server is still connected. A league connected
 * before its channels were paired is found by the server's chat channel, as it always was, and lands in the main channel.
 */
async function chatTargetFor(db: HostedDb, discordChannelId: string): Promise<ChatTarget | null> {
  const row = await channelByDiscordId(db, discordChannelId).catch(() => null);
  if (row) {
    const [g] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(and(eq(hostedDiscordGuilds.leagueId, row.leagueId), eq(hostedDiscordGuilds.status, "connected"))).limit(1);
    return g ? { leagueId: row.leagueId, channelId: row.isMain ? null : row.id, rowId: row.id, isPrivate: row.isPrivate, readOnly: row.readOnly } : null;
  }
  const leagueId = await leagueForChatChannel(db, discordChannelId);
  if (!leagueId) return null;
  // Once any of the league's channels is paired, the pairs are the whole answer: a chat channel that lost its pair
  // (deleted, or age-restricted now) is not mirrored through the connection's old key.
  if ((await pairedChannels(db, leagueId).catch(() => [])).some((c) => c.discordChannelId)) return null;
  return { leagueId, channelId: null, rowId: null, isPrivate: false, readOnly: false };
}

/**
 * Whether an event came from the server a league has connected now. A server the commissioner
 * disconnected or replaced keeps its old card threads and copied lines, and the bot can still be in it: a thread reply,
 * an edit or a reaction said there writes nothing into the league any more.
 */
async function fromLeagueServer(db: HostedDb, leagueId: string, guildId: string | null | undefined): Promise<boolean> {
  if (!guildId) return false;
  const [g] = await db.select({ guildId: hostedDiscordGuilds.guildId }).from(hostedDiscordGuilds)
    .where(and(eq(hostedDiscordGuilds.leagueId, leagueId), eq(hostedDiscordGuilds.status, "connected"))).limit(1).catch(() => []);
  return !!g && g.guildId === String(guildId);
}

/** The chat line a Discord reply answers: the line the answered message became, or the site line it is our copy of. */
async function answeredLine(db: HostedDb, m: GatewayMessage): Promise<string | null> {
  const id = m.message_reference?.message_id;
  if (!id) return null;
  return (await discordChatRow(db, id))?.id ?? (await chatRowForCopy(db, id))?.chatId ?? null;
}

/** A message in a league's #draft goes to the draft room's chat. */
async function leagueForDraftChannel(db: HostedDb, channelId: string): Promise<string | null> {
  const [row] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds)
    .where(and(eq(hostedDiscordGuilds.status, "connected"), sql`${hostedDiscordGuilds.channels}->>'draft' = ${channelId}`)).limit(1);
  return row?.leagueId ?? null;
}

export async function copyDraftMessageIn(db: HostedDb, m: GatewayMessage): Promise<ChatInResult> {
  const line = chatLineFrom(m);
  if (!line) return { copied: false, reason: "skipped" };
  const leagueId = await leagueForDraftChannel(db, m.channel_id);
  if (!leagueId) return { copied: false, reason: "not_chat" };
  const { hostedDrafts } = await import("../../shared/models/hostedLeagues");
  const { desc } = await import("drizzle-orm");
  const drafts: { id: string; status: string }[] = await db.select({ id: hostedDrafts.id, status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, leagueId)).orderBy(desc(hostedDrafts.createdAt));
  const draft = drafts.find((d) => d.status === "active" || d.status === "paused") ?? drafts.find((d) => d.status === "scheduled");
  if (!draft) return { copied: false, reason: "not_chat" };
  const { userId, displayName } = await speakerFor(db, leagueId, line.discordUserId, line.discordName);
  if (await isSuspended(db, userId)) return { copied: false, reason: "suspended" };
  const { postChatMessage } = await import("../hosted/draftEngine");
  await postChatMessage(db, draft.id, userId, line.body, displayName, "discord");
  return { copied: true };
}

/**
 * `leagueId` is set whenever the message was in one of a league's mirrored channels, copied or not, so the caller can
 * mark it read; `channelRowId` is that chat channel's row (null for a league whose channels are not paired yet).
 */
export interface ChatInResult { copied: boolean; reason?: "not_chat" | "skipped" | "duplicate" | "not_ready" | "suspended"; leagueId?: string; channelRowId?: string | null }

// A restart's catch-up and the live gateway can hand over the same message at once; one copy at a time per message
// keeps the already-copied check honest.
const inFlight = new Map<string, Promise<unknown>>();
function oneAtATime<T>(messageId: string, run: () => Promise<T>): Promise<T> {
  const next = (inFlight.get(messageId) ?? Promise.resolve()).catch(() => undefined).then(run);
  inFlight.set(messageId, next);
  return next.finally(() => { if (inFlight.get(messageId) === next) inFlight.delete(messageId); });
}

/**
 * MESSAGE_CREATE: copy a member's message from a mirrored server channel into the chat channel it is paired with.
 * `at` is when it was said, for a message read from history after a restart. A channel only FanRanked posts in on the
 * site (the rules) takes no member's line from Discord either. `quiet` is a past message an import brings in: it is
 * saved like any other, and nobody is told of an @mention in it.
 */
export async function copyMessageIn(db: HostedDb, m: GatewayMessage, opts: { at?: Date | null; quiet?: boolean } = {}): Promise<ChatInResult> {
  if (!isMember(m)) return { copied: false, reason: "skipped" };
  const target = await chatTargetFor(db, m.channel_id);
  if (!target) return { copied: false, reason: "not_chat" };
  const { leagueId } = target;
  const where = { leagueId, channelRowId: target.rowId };
  if (target.readOnly) return { copied: false, reason: "skipped", ...where };
  return oneAtATime(m.id, async (): Promise<ChatInResult> => {
    const msg = chatMessageFrom(m, await namesFor(db, leagueId, m));
    if (!msg) return { copied: false, reason: "skipped", ...where };
    const { userId, displayName } = await speakerFor(db, leagueId, msg.discordUserId, msg.discordName);
    if (await isSuspended(db, userId)) return { copied: false, reason: "suspended", ...where };
    const r = await saveDiscordChat(db, { leagueId, userId, displayName, discordMessageId: m.id, lines: msg.lines, everyone: msg.everyone, at: opts.at ?? null, channelId: target.channelId, replyTo: await answeredLine(db, m), commissionersOnly: target.isPrivate, quiet: opts.quiet });
    if (r.saved) return { copied: true, ...where };
    return { copied: false, reason: r.reason === "empty" ? "skipped" : r.reason, ...where };
  });
}

/** MESSAGE_DELETE: the copy goes too, every line of it. */
export async function removeMessageIn(db: HostedDb, messageId: string): Promise<boolean> {
  if (!messageId) return false;
  return oneAtATime(messageId, () => removeDiscordChat(db, messageId));
}

/** MESSAGE_UPDATE: an edit in Discord edits the copy. An update with no words in it (Discord adding a link preview) changes nothing. */
export async function editMessageIn(db: HostedDb, m: GatewayMessage): Promise<boolean> {
  if (m.content === undefined || !isMember(m)) return false;
  return oneAtATime(m.id, async () => {
    const [first] = await discordChatRows(db, m.id);
    if (!first || !(await fromLeagueServer(db, first.leagueId, m.guild_id))) return false;
    if (await isSuspended(db, first.userId)) return false;
    const msg = chatMessageFrom(m, await namesFor(db, first.leagueId, m));
    if (!msg) return false;
    return editDiscordChat(db, m.id, msg.lines);
  });
}

export interface GatewayReaction { user_id?: string; channel_id?: string; message_id?: string; guild_id?: string; emoji?: { id?: string | null; name?: string | null } }

/**
 * MESSAGE_REACTION_ADD / REMOVE: one of the site's six emoji on a mirrored chat message is that member's reaction on
 * the chat row, whether the message was written in Discord or is our copy of a site line. The bot's own reactions
 * (it holds one for the site's reactors) and every other emoji are ignored.
 */
export async function reactionIn(db: HostedDb, r: GatewayReaction, on: boolean): Promise<{ set: boolean }> {
  const emoji = siteReactionFor(r.emoji);
  if (!emoji || !r.guild_id || !r.user_id || !r.message_id) return { set: false };
  if (r.user_id === discordConfig()?.clientId) return { set: false };
  const row = (await discordChatRow(db, r.message_id)) ?? (await chatRowForCopy(db, r.message_id).then((c) => (c ? { id: c.chatId, leagueId: c.leagueId } : null)));
  if (!row || !(await fromLeagueServer(db, row.leagueId, r.guild_id))) return { set: false };
  const link = await linkForDiscordUser(db, r.user_id);
  const userId = link ? link.userId : `discord:${r.user_id}`;
  try {
    const out = await reactToLeagueChat(db, { leagueId: row.leagueId, messageId: row.id, userId, emoji, on, via: "discord" });
    // A linked manager who had already reacted on the site is now counted in Discord too: the bot may let go of its own.
    if (on && !out.changed && link) await carryReactionToDiscord(db, row.leagueId, row.id, emoji).catch(() => {});
    return { set: out.changed };
  } catch (e) {
    console.warn("[discord-gw] reaction not saved:", thrownMessage(e));
    return { set: false };
  }
}

/** MESSAGE_CREATE in a thread: if the thread hangs off a board card, the line becomes a reply on the site's board. Trade threads stay Discord-only talk. */
export async function copyThreadMessageIn(db: HostedDb, m: GatewayMessage): Promise<ChatInResult> {
  const line = chatLineFrom(m);
  if (!line) return { copied: false, reason: "skipped" };
  const card = await cardForThread(db, m.channel_id);
  if (!card || card.kind !== "board" || !card.refId || !(await fromLeagueServer(db, card.leagueId, m.guild_id))) return { copied: false, reason: "not_chat" };
  const { userId, displayName } = await speakerFor(db, card.leagueId, line.discordUserId, line.discordName);
  if (await isSuspended(db, userId)) return { copied: false, reason: "suspended" };
  const { reply } = await import("../hosted/board");
  await reply(db, card.leagueId, card.refId, { userId, displayName, isCommissioner: false }, { body: line.body });
  return { copied: true };
}
