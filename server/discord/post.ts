import { siteName } from "../../league-site/identity";
/**
 * Posting into a connected server (integration phase 1b, Sep 21 2026). Cards go
 * through the bot into the channel their kind belongs to and are remembered in
 * hosted_discord_messages so a later status change can edit the card in place.
 * Chat lines go through the bot-owned webhook so they carry the sender's name.
 * A 403/404 from Discord marks the league disconnected; nothing here throws.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { hostedDiscordMessages } from "../../shared/models/hostedDiscord";
import type { HostedDb } from "../hosted/core/db";
import { botReactionWanted, discordText as md, type ChatPings } from "../../shared/hosted/discordChat";
import { channelByDiscordId, channelPair, channelsReady, pairedChannels, setChannelWebhook, type PairedChannel } from "../hosted/chatChannels";
import { decryptToken, encryptToken } from "../crypto";
import { sendMessage, editMessage, executeWebhook, startThread, deleteMessage, deleteWebhookMessage, addOwnReaction, removeOwnReaction, getReactionUsers, createWebhook, discordConfig, DiscordApiError, thrownMessage, thrownText, type MessagePayload } from "./api";
import { fieldAt } from "../../shared/hosted/jsonRead";
import { guildConnection, channelFor, noteGuildPost, markGuildGone, type ChannelKey, type GuildConnection } from "./guild";
import { discordIdsForUsers } from "./link";

export interface CardResult { sent: boolean; messageId?: string; reason?: string }

async function deliver(db: HostedDb, conn: GuildConnection, run: () => Promise<{ id: string; channel_id?: string }>, remember?: { kind: string; refId: string | null; channelId: string }): Promise<CardResult> {
  try {
    const m = await run();
    await noteGuildPost(db, conn.leagueId, true);
    if (remember) await db.insert(hostedDiscordMessages).values({ leagueId: conn.leagueId, kind: remember.kind.slice(0, 24), refId: remember.refId ? remember.refId.slice(0, 64) : null, channelId: m.channel_id ?? remember.channelId, messageId: m.id }).catch(() => {});
    return { sent: true, messageId: m.id };
  } catch (e) {
    const msg = thrownText(e);
    if (e instanceof DiscordApiError && e.gone) await markGuildGone(db, conn.leagueId, e.status === 404 ? "Discord no longer has that channel. Connect the server again." : "The app lost access to that server. Add it again and reconnect.");
    else await noteGuildPost(db, conn.leagueId, false, msg);
    return { sent: false, reason: msg };
  }
}

/** One card in the channel for `key`; `kind` + `refId` let it be edited later; `threadName` opens a discussion thread under it. */
export async function postCard(db: HostedDb, leagueId: string, key: ChannelKey, payload: MessagePayload, remember?: { kind: string; refId: string | null }, conn?: GuildConnection | null, threadName?: string): Promise<CardResult> {
  const c = conn === undefined ? await guildConnection(db, leagueId) : conn;
  if (!c || c.status !== "connected") return { sent: false, reason: "not_connected" };
  const channelId = channelFor(c, key);
  if (!channelId) return { sent: false, reason: "no_channel" };
  const r = await deliver(db, c, () => sendMessage(channelId, payload), remember ? { ...remember, channelId } : undefined);
  if (r.sent && r.messageId && threadName) await startThread(channelId, r.messageId, threadName).catch((e: unknown) => console.warn("[discord] thread not opened:", thrownMessage(e)));
  return r;
}

/** The card a thread hangs off: a thread's id is its root message's id. */
export async function cardForThread(db: HostedDb, threadId: string): Promise<{ leagueId: string; kind: string; refId: string | null } | null> {
  const [m] = await db.select({ leagueId: hostedDiscordMessages.leagueId, kind: hostedDiscordMessages.kind, refId: hostedDiscordMessages.refId }).from(hostedDiscordMessages).where(eq(hostedDiscordMessages.messageId, threadId)).limit(1).catch(() => []);
  return m ?? null;
}

/** A line into the thread under a remembered card (site reply -> Discord). */
export async function postIntoThread(db: HostedDb, leagueId: string, kind: string, refId: string, content: string): Promise<boolean> {
  const c = await guildConnection(db, leagueId);
  if (!c || c.status !== "connected") return false;
  const [m] = await db.select({ messageId: hostedDiscordMessages.messageId }).from(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, kind), eq(hostedDiscordMessages.refId, refId))).orderBy(desc(hostedDiscordMessages.createdAt)).limit(1);
  if (!m) return false;
  const r = await deliver(db, c, () => sendMessage(m.messageId, { content: content.slice(0, 1900), allowed_mentions: { parse: [] } }));
  return r.sent;
}

/** Edit the latest card remembered under kind + refId; false when there is none. */
export async function editCard(db: HostedDb, leagueId: string, kind: string, refId: string, payload: MessagePayload): Promise<boolean> {
  const c = await guildConnection(db, leagueId);
  if (!c || c.status !== "connected") return false;
  const [m] = await db.select().from(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, kind), eq(hostedDiscordMessages.refId, refId))).orderBy(desc(hostedDiscordMessages.createdAt)).limit(1);
  if (!m) return false;
  try { await editMessage(m.channelId, m.messageId, payload); return true; }
  catch (e) { await noteGuildPost(db, leagueId, false, thrownText(e)); return false; }
}

/** The kind a league chat line's Discord copy is remembered under; its refId is the chat row's id. */
export const CHAT_COPY_KIND = "chat";

/**
 * A chat line under the sender's name, through the webhook; falls back to a bot post when the webhook is gone.
 * `pings` are the members and the role the line may notify (nobody without it); `remember` ties the copy to its chat
 * row, so a takedown or a reaction on the site finds it later.
 */
export async function postChatLine(db: HostedDb, leagueId: string, author: { name: string; avatarUrl?: string | null }, content: string, conn?: GuildConnection | null, opts: { pings?: ChatPings; remember?: { kind: string; refId: string }; /** The line's chat channel; null or absent is the main one. */ chatChannelId?: string | null } = {}): Promise<CardResult> {
  const c = conn === undefined ? await guildConnection(db, leagueId) : conn;
  if (!c || c.status !== "connected") return { sent: false, reason: "not_connected" };
  const body = content.slice(0, 1900);
  const dest = await chatDestination(db, c, opts.chatChannelId ?? null);
  if (!dest) return { sent: false, reason: opts.chatChannelId ? "not_paired" : "no_channel" };
  const remember = opts.remember ? { ...opts.remember, channelId: dest.channelId } : undefined;
  const allowed_mentions = opts.pings ?? { parse: [] };
  const line = { content: body, username: author.name.slice(0, 80) || "League chat", avatar_url: author.avatarUrl ?? undefined, allowed_mentions };
  if (dest.webhook && dest.pairId) {
    // A paired channel's own webhook: when Discord no longer knows it, forget it and let the bot post the line.
    const hook = dest.webhook;
    try {
      const m = await executeWebhook(hook.id, hook.token, line);
      return deliver(db, c, async () => m, remember);
    } catch (e) {
      if (e instanceof DiscordApiError && (e.status === 404 || e.status === 401)) await setChannelWebhook(db, dest.pairId, null, null).catch(() => undefined);
      else console.warn("[discord] channel webhook did not take the line, the bot posts it:", thrownMessage(e));
    }
  } else if (dest.webhook) {
    const hook = dest.webhook;
    const r = await deliver(db, c, () => executeWebhook(hook.id, hook.token, line), remember);
    if (r.sent || c.status !== "connected") return r;
  }
  return deliver(db, c, () => sendMessage(dest.channelId, { content: `**${md(author.name.slice(0, 80))}**: ${body}`, allowed_mentions }), remember);
}

// ── Where a chat channel lives in the server ────────────────────

interface ChatWebhook { id: string; token: string }
/** A chat channel's server channel and the webhook that posts its lines. `pairId` is set when the webhook is the chat channel's own. */
interface ChatDestination { channelId: string; webhook: ChatWebhook | null; pairId: string | null }

const webhookOfPair = (row: Pick<PairedChannel, "discordWebhookId" | "discordWebhookToken">): ChatWebhook | null => {
  if (!row.discordWebhookId || !row.discordWebhookToken) return null;
  try { return { id: row.discordWebhookId, token: decryptToken(row.discordWebhookToken) }; } catch { return null; }
};
const webhookOfConn = (c: GuildConnection): ChatWebhook | null => (c.webhookId && c.webhookToken ? { id: c.webhookId, token: c.webhookToken } : null);

/**
 * The server channel a chat channel's lines post to. A paired channel posts through its own webhook, made the first
 * time it is needed (the server's chat channel keeps the webhook the connection made); when one cannot be made the
 * bot posts the line under its own name. A channel with no pair sends nothing. A league connected before its channels
 * were paired (none is yet) posts its main channel to the server's chat channel, as it always did.
 */
async function chatDestination(db: HostedDb, c: GuildConnection, chatChannelId: string | null): Promise<ChatDestination | null> {
  const pair = await channelPair(db, c.leagueId, chatChannelId).catch(() => null);
  if (pair?.discordChannelId) {
    const own = webhookOfPair(pair);
    if (own) return { channelId: pair.discordChannelId, webhook: own, pairId: pair.id };
    if (pair.discordChannelId === c.channels.chat && webhookOfConn(c)) return { channelId: pair.discordChannelId, webhook: webhookOfConn(c), pairId: null };
    try {
      const made = await createWebhook(pair.discordChannelId, `${siteName()}`);
      await setChannelWebhook(db, pair.id, made.id, encryptToken(made.token));
      return { channelId: pair.discordChannelId, webhook: { id: made.id, token: made.token }, pairId: pair.id };
    } catch (e) {
      console.warn("[discord] no webhook for a chat channel, the bot posts its lines:", thrownMessage(e));
      return { channelId: pair.discordChannelId, webhook: null, pairId: null };
    }
  }
  if (chatChannelId && !pair?.isMain) return null;
  if ((await pairedChannels(db, c.leagueId).catch(() => [])).some((x) => x.discordChannelId)) return null; // the main channel lost its pair
  const legacy = channelFor(c, "chat");
  return legacy ? { channelId: legacy, webhook: webhookOfConn(c), pairId: null } : null;
}

/** The webhook that posts into a server channel: the paired chat channel's own, or the connection's for the server's chat channel. */
async function webhookForServerChannel(db: HostedDb, c: GuildConnection, discordChannelId: string): Promise<ChatWebhook | null> {
  const pair = await channelByDiscordId(db, discordChannelId).catch(() => null);
  return (pair && pair.leagueId === c.leagueId ? webhookOfPair(pair) : null) ?? (discordChannelId === c.channels.chat ? webhookOfConn(c) : null);
}

/** The server channel a line written in Discord sits in: its chat channel's pair, else the server's chat channel. */
async function serverChannelOfLine(db: HostedDb, c: GuildConnection, line: { chatId: string; channelId?: string | null }): Promise<string | null> {
  let chatChannelId = line.channelId;
  if (chatChannelId === undefined && (await channelsReady(db))) {
    const r: unknown = await db.execute(sql`select channel_id from hosted_league_chat where id = ${line.chatId}::uuid`).catch(() => null);
    const rows = (fieldAt(r, "rows") ?? r ?? []) as { channel_id?: string | null }[];
    chatChannelId = rows[0]?.channel_id ?? null;
  }
  const pair = await channelPair(db, c.leagueId, chatChannelId ?? null).catch(() => null);
  return pair?.discordChannelId ?? c.channels.chat ?? null;
}

// ── A chat line's copy, after it was posted ─────────────────────

/**
 * A chat line, for finding it in Discord. `channelId` is its chat channel (null for the main one); leave it out and it
 * is read from the line's row, which a caller that already deleted the row cannot do.
 */
export interface ChatLineRef { chatId: string; discordMessageId?: string | null; channelId?: string | null }

/** Where a chat line lives in Discord: a Discord member's own message in its channel's pair, or the copy we posted. */
async function chatCopyOf(db: HostedDb, c: GuildConnection, line: ChatLineRef): Promise<{ channelId: string; messageId: string; ours: boolean } | null> {
  if (line.discordMessageId) {
    const channelId = await serverChannelOfLine(db, c, line);
    return channelId ? { channelId, messageId: line.discordMessageId, ours: false } : null;
  }
  const [m] = await db.select({ channelId: hostedDiscordMessages.channelId, messageId: hostedDiscordMessages.messageId }).from(hostedDiscordMessages)
    .where(and(eq(hostedDiscordMessages.leagueId, c.leagueId), eq(hostedDiscordMessages.kind, CHAT_COPY_KIND), eq(hostedDiscordMessages.refId, line.chatId))).orderBy(desc(hostedDiscordMessages.createdAt)).limit(1).catch(() => []);
  return m ? { channelId: m.channelId, messageId: m.messageId, ours: true } : null;
}

/** The chat row a Discord message is our copy of (a line written on the site or in the app), or null. */
export async function chatRowForCopy(db: HostedDb, messageId: string): Promise<{ leagueId: string; chatId: string } | null> {
  const [m] = await db.select({ leagueId: hostedDiscordMessages.leagueId, refId: hostedDiscordMessages.refId }).from(hostedDiscordMessages)
    .where(and(eq(hostedDiscordMessages.messageId, messageId), eq(hostedDiscordMessages.kind, CHAT_COPY_KIND))).limit(1).catch(() => []);
  return m?.refId ? { leagueId: m.leagueId, chatId: m.refId } : null;
}

/**
 * A follow-up on a message that is already in Discord (a delete, a reaction). Unlike a post, a refusal here never
 * marks the server gone: a 403 is a server that added the app before it asked for Add Reactions and Manage Messages,
 * and a 404 is a message somebody already removed. The refusal is noted on the connection for the settings panel.
 */
async function followUp(db: HostedDb, c: GuildConnection, what: string, run: () => Promise<unknown>): Promise<CardResult> {
  try { await run(); return { sent: true }; }
  catch (e) {
    if (e instanceof DiscordApiError && e.status === 404) return { sent: false, reason: "gone" };
    const msg = e instanceof DiscordApiError && e.status === 403 ? `Discord refused to ${what}. Add the site's Discord app to the server again so it gets the new permissions.` : `Could not ${what}: ${thrownMessage(e)}`;
    await noteGuildPost(db, c.leagueId, false, msg);
    return { sent: false, reason: msg };
  }
}

/**
 * A league chat line came down on the site: remove it from Discord too. Our own copy goes through the webhook that
 * posted it (no permission needed), then as a bot delete if that webhook is gone; a Discord member's own message
 * needs Manage Messages. Never throws.
 */
export async function deleteChatCopy(db: HostedDb, leagueId: string, line: ChatLineRef): Promise<CardResult> {
  try {
    const c = await guildConnection(db, leagueId);
    if (!c || c.status !== "connected") return { sent: false, reason: "not_connected" };
    const copy = await chatCopyOf(db, c, line);
    if (!copy) return { sent: false, reason: "no_copy" };
    let r: CardResult = { sent: false };
    const hook = copy.ours ? await webhookForServerChannel(db, c, copy.channelId) : null;
    if (hook) {
      try { await deleteWebhookMessage(hook.id, hook.token, copy.messageId); r = { sent: true }; }
      catch { r = { sent: false }; } // a copy an older webhook posted: the bot delete below takes it
    }
    if (!r.sent) r = await followUp(db, c, "remove a chat message", () => deleteMessage(copy.channelId, copy.messageId));
    if (copy.ours) await db.delete(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, CHAT_COPY_KIND), eq(hostedDiscordMessages.refId, line.chatId))).catch(() => {});
    return r;
  } catch (e) { return { sent: false, reason: thrownText(e) }; }
}

/**
 * Make the bot's reaction on a chat line's Discord copy match the site: it holds the emoji while someone reacted on
 * the site and not in Discord, and lets go when nobody like that is left. `reactors` are the site's user ids for the
 * emoji. Reads who reacted in Discord first, so the two sides count the same people once. Never throws.
 */
export async function syncChatReaction(db: HostedDb, leagueId: string, line: ChatLineRef & { emoji: string; reactors: readonly string[] }): Promise<CardResult> {
  try {
    const cfg = discordConfig();
    const c = await guildConnection(db, leagueId);
    if (!cfg || !c || c.status !== "connected") return { sent: false, reason: "not_connected" };
    const copy = await chatCopyOf(db, c, line);
    if (!copy) return { sent: false, reason: "no_copy" };
    let inDiscord: string[] = [];
    const read = await followUp(db, c, "read a message's reactions", async () => { inDiscord = (await getReactionUsers(copy.channelId, copy.messageId, line.emoji)).map((u) => u.id); });
    if (!read.sent) return read;
    const has = inDiscord.includes(cfg.clientId); // the bot's user id is the application's id
    const want = botReactionWanted(line.reactors, inDiscord.filter((id) => id !== cfg.clientId), await discordIdsForUsers(db, line.reactors));
    if (want === has) return { sent: true };
    return followUp(db, c, want ? "add a reaction" : "remove a reaction", () => (want ? addOwnReaction(copy.channelId, copy.messageId, line.emoji) : removeOwnReaction(copy.channelId, copy.messageId, line.emoji)));
  } catch (e) { return { sent: false, reason: thrownText(e) }; }
}

/** Whether a card was already posted under kind + refId (dedupe for daily jobs). */
export async function cardExists(db: HostedDb, leagueId: string, kind: string, refId: string): Promise<boolean> {
  const [m] = await db.select({ id: hostedDiscordMessages.id }).from(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, kind), eq(hostedDiscordMessages.refId, refId))).limit(1).catch(() => []);
  return !!m;
}
