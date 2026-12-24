/**
 * League chat I/O (task B4, hardening plan 4.5), over the rules in shared/hosted/leagueChat.ts: which chat columns this
 * database has, saving a message (the word filter, the Discord mirror and the @mention notices that push sends), and
 * setting a reaction. The website's routes (hosted.routes.ts) and the iPhone app's (appApiChat.routes.ts) both call
 * these, so a message reads and lands the same from either. Reports, blocks and taking a line down are chatSafety.ts.
 * Lines copied in from a league's Discord are saved, edited and removed here too (server/discord/chatIn.ts calls), so
 * they send the same @mention notices; a reaction set on either side is carried to the other from here.
 * Which channel a line is in, and who may see it, is server/hosted/chatChannels.ts (migration 0125).
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { leagueNoticePath } from "@shared/hosted/funRules";
import { authorTeam, chatAuthorName, chatBody, chatImagePath, mentionTargets, mentionText, withReaction, isLeagueChatReaction, type ChatReactions } from "@shared/hosted/leagueChat";
import { hostedLeagueChat } from "@shared/models/hostedLeagueChat";
import { hostedFranchises, hostedLeagues, hostedNotifications } from "@shared/models/hostedLeagues";
import { commissionerUserIds } from "@shared/hosted/commissioners";
import { assertChatClean, blockersAmong, notHidden } from "./chatSafety";
import { channelsReady, chatScope, maySeeLine, postTarget, type ChannelReader } from "./chatChannels";
import { assertMayPost } from "./chatSuspension";
import { discordInBackground, mirrorChat, mirrorChatReaction } from "./discord";
import { savedMatches, unmatchedAuthors } from "../discord/memberMatch";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import type { Membership } from "./membership";
import { columnExists } from "./schemaProbe";
import { rowsOf } from "./rows";

/**
 * Every chat column this database has: reactions (0074) may be missing in production, and so may source (0086) and
 * the channel and the line a reply answers (0125).
 */
export async function chatColumns(db: HostedDb) {
  const cols: Record<string, any> = { id: hostedLeagueChat.id, leagueId: hostedLeagueChat.leagueId, userId: hostedLeagueChat.userId, displayName: hostedLeagueChat.displayName, body: hostedLeagueChat.body, createdAt: hostedLeagueChat.createdAt };
  if (await columnExists(db, "hosted_league_chat", "reactions")) cols.reactions = hostedLeagueChat.reactions;
  if (await columnExists(db, "hosted_league_chat", "source")) cols.source = sql<string>`${hostedLeagueChat}.source`.as("source");
  if (await channelsReady(db)) {
    cols.channelId = sql<string | null>`${hostedLeagueChat}.channel_id`.as("channel_id");
    cols.replyToId = sql<string | null>`${hostedLeagueChat}.reply_to`.as("reply_to");
  }
  return cols;
}

/** The line a reply answers, as the reply shows it: who said it and the start of what they said. */
export interface ChatReplyTo { id: string; displayName: string | null; body: string }

/**
 * A message as the chat reads it. `reactions` and `source` only where the database has them; `channelId` (null for a
 * main channel line) and `replyToId` after migration 0125. `replyTo` is filled by withReplies.
 */
export interface ChatRow { id: string; leagueId: string; userId: string; displayName: string | null; body: string; createdAt: Date; reactions?: ChatReactions; source?: string | null; channelId?: string | null; replyToId?: string | null; replyTo?: ChatReplyTo | null; /** Written in Discord by a member nobody has matched to a team (server/discord/memberMatch.ts). */ unmatched?: boolean; /** The author's team, where the read was given the league's teams (withAuthorTeams); null for anyone with none. */ franchiseId?: string | null }

/** How many lines one read of the website's chat returns: the newest ones. */
export const CHAT_READ_LIMIT = 200;

/**
 * The website's read: the newest CHAT_READ_LIMIT lines this member may see, oldest first, without the lines of anyone
 * in `hidden` (the reader's blocks), each reply carrying the line it answers. `channelId` narrows it to one channel
 * (chatChannels.ts chatScope); without one it is the whole chat, as it was before channels. Read with the league's
 * teams, each line names its author's team, so the chat can show the team's picture.
 */
export async function leagueChatRead(db: HostedDb, m: ChannelReader & { franchises?: Membership["franchises"] }, opts: { channelId?: unknown; hidden?: ReadonlySet<string> } = {}): Promise<ChatRow[]> {
  const hidden = opts.hidden ?? new Set<string>();
  const scope = await chatScope(db, m, opts.channelId);
  const rows: ChatRow[] = await (db as any)
    .select(await chatColumns(db))
    .from(hostedLeagueChat)
    .where(and(eq(hostedLeagueChat.leagueId, m.league.id), notHidden(hostedLeagueChat.userId, hidden), scope.where))
    .orderBy(desc(hostedLeagueChat.createdAt))
    .limit(CHAT_READ_LIMIT);
  rows.reverse();
  await markUnmatched(db, m.league.id, rows);
  if (m.franchises) await withAuthorTeams(db, m.league.id, rows, m.franchises);
  return rows.some((r) => r.replyToId) ? withReplies(db, m, rows, hidden) : rows;
}

/**
 * Mark the lines written in Discord by a member with no linked account and no team matched to them, so the chat can
 * say "Not Matched to a Team". Nothing is marked before migration 0126, where nobody can be matched.
 */
export async function markUnmatched<T extends ChatRow>(db: HostedDb, leagueId: string, rows: T[]): Promise<T[]> {
  const fromDiscord = rows.filter((r) => r.source === "discord" && r.userId.startsWith("discord:"));
  if (!fromDiscord.length) return rows;
  const loose = await unmatchedAuthors(db, leagueId, fromDiscord.map((r) => r.userId)).catch(() => new Set<string>());
  for (const r of fromDiscord) if (loose.has(r.userId)) r.unmatched = true;
  return rows;
}

/** Name each line's team: the author's (authorTeam), or the one the commissioner matched a Discord member to. FanRanked's lines have none. */
async function withAuthorTeams(db: HostedDb, leagueId: string, rows: ChatRow[], franchises: Membership["franchises"]): Promise<void> {
  const matches = rows.some((r) => r.userId.startsWith("discord:")) ? await savedMatches(db, leagueId).catch(() => null) : null;
  const inLeague = new Set(franchises.map((f) => f.id));
  for (const r of rows) {
    const match = r.userId.startsWith("discord:") ? matches?.get(r.userId.slice("discord:".length)) : null;
    r.franchiseId = authorTeam(r, franchises) ?? (match?.franchiseId && !match.notInLeague && inLeague.has(match.franchiseId) ? match.franchiseId : null);
  }
}

/** How much of the answered line a reply quotes. */
export const REPLY_QUOTE_MAX = 120;

/**
 * The same rows with `replyTo` filled for each reply whose answered line is still there and is one this reader may
 * see: not in a channel private to others, and not written by someone the reader blocked. Any other row reads null.
 */
export async function withReplies<T extends ChatRow>(db: HostedDb, m: ChannelReader, rows: T[], hidden: ReadonlySet<string> = new Set()): Promise<(T & { replyTo: ChatReplyTo | null })[]> {
  const ids = Array.from(new Set(rows.map((r) => r.replyToId).filter((id): id is string => !!id)));
  const parents = new Map<string, ChatReplyTo>();
  if (ids.length) {
    const found: { id: string; userId: string; displayName: string | null; body: string; channelId: string | null }[] = await (db as any)
      .select({ id: hostedLeagueChat.id, userId: hostedLeagueChat.userId, displayName: hostedLeagueChat.displayName, body: hostedLeagueChat.body, channelId: sql<string | null>`${hostedLeagueChat}.channel_id`.as("channel_id") })
      .from(hostedLeagueChat).where(and(eq(hostedLeagueChat.leagueId, m.league.id), inArray(hostedLeagueChat.id, ids)));
    for (const p of found) {
      if (hidden.has(p.userId) || !(await maySeeLine(db, m, p.channelId))) continue;
      parents.set(String(p.id), { id: String(p.id), displayName: p.displayName ?? null, body: (chatImagePath(p.body) ? "a picture" : p.body).slice(0, REPLY_QUOTE_MAX) });
    }
  }
  return rows.map((r) => ({ ...r, replyTo: (r.replyToId && parents.get(String(r.replyToId))) || null }));
}

/** One message in this league, with every column chatColumns reads, or null. An id from another league reads as not there. */
export async function chatMessage(db: HostedDb, leagueId: string, messageId: string): Promise<ChatRow | null> {
  const [row] = await (db as any).select(await chatColumns(db)).from(hostedLeagueChat)
    .where(and(eq(hostedLeagueChat.id, messageId), eq(hostedLeagueChat.leagueId, leagueId)));
  return row ?? null;
}

/**
 * A member's message: trimmed and cut to 500, refused when empty (bad_request), from a suspended member (403 suspended,
 * chatSuspension.ts) or when the word filter catches it (422 chat_refused). It is signed with the member's team name, or
 * "Commissioner". Then the league's Discord gets a copy,
 * and @everyone and @<team> reach the managers named as a chat_mention notice (the push channel sends those), never
 * one who blocked the author. `id`: the message id to save under, for a caller that dedupes its own retries.
 *
 * `channelId` and `replyTo` (migration 0125, chatChannels.ts postTarget): the channel the line goes in and the line it
 * answers. With neither, or before 0125, it is a main channel line saved exactly as it always was. A line is copied to
 * the league's Discord when its channel is paired with a channel of the server (a league connected before channels
 * were paired still copies its main channel), and an @mention in a commissioners' channel reaches commissioners only.
 */
export async function postLeagueChat(db: HostedDb, m: Membership, userId: string, raw: unknown, opts: { id?: string; channelId?: unknown; replyTo?: unknown } = {}) {
  const d = db as any;
  const body = chatBody(raw);
  if (!body) throw new DraftEngineError("bad_request", "empty message");
  await assertMayPost(db, userId);
  assertChatClean(body);
  const target = await postTarget(db, m, { channelId: opts.channelId, replyTo: opts.replyTo });
  const displayName = chatAuthorName(m);
  let msg: { id: string; leagueId: string; userId: string; displayName: string | null; body: string; createdAt: Date; channelId?: string | null; replyToId?: string | null };
  if (target.channelId || target.replyTo) {
    // The channel and reply columns are not in the Drizzle model (AGENTS.md: not before 0125 is confirmed in production).
    const r = await d.execute(sql`insert into hosted_league_chat (id, league_id, user_id, display_name, body, channel_id, reply_to)
      values (coalesce(${opts.id ?? null}::uuid, gen_random_uuid()), ${m.league.id}::uuid, ${userId}, ${displayName}, ${body}, ${target.channelId}::uuid, ${target.replyTo}::uuid)
      returning id, league_id, user_id, display_name, body, created_at`);
    const row = rowsOf(r)[0];
    msg = { id: String(row.id), leagueId: String(row.league_id), userId: String(row.user_id), displayName: row.display_name ?? null, body: String(row.body), createdAt: new Date(row.created_at), channelId: target.channelId, replyToId: target.replyTo };
  } else {
    [msg] = await d
      .insert(hostedLeagueChat)
      .values({ ...(opts.id ? { id: opts.id } : {}), leagueId: m.league.id, userId, displayName, body })
      .returning({ id: hostedLeagueChat.id, leagueId: hostedLeagueChat.leagueId, userId: hostedLeagueChat.userId, displayName: hostedLeagueChat.displayName, body: hostedLeagueChat.body, createdAt: hostedLeagueChat.createdAt });
  }
  // The league's Discord gets a copy when the line's channel is paired with one of the server's (mirrorChat finds the
  // pair; an unpaired channel sends nothing). A reply's copy opens with a quote of the line it answers.
  const answered = target.replyTo ? await chatMessage(db, m.league.id, target.replyTo).catch(() => null) : null;
  discordInBackground(mirrorChat(db, m.league.id, displayName, body, {
    franchiseId: m.mine?.id ?? null, userId, chatId: msg.id, franchises: m.franchises, channelId: target.channelId, channelPrivate: target.isPrivate,
    replyTo: answered ? { displayName: answered.displayName, body: chatImagePath(answered.body) ? "" : answered.body } : null,
  }));
  const commissioners = target.isPrivate ? new Set(commissionerUserIds(m.league)) : null;
  const reach = commissioners ? m.franchises.filter((f) => f.userId && commissioners.has(f.userId)) : m.franchises;
  await noticeMentions(db, { leagueId: m.league.id, authorId: userId, displayName, body, messageId: msg.id, franchises: reach });
  return { message: msg };
}

/**
 * The chat_mention notices one line sends: @everyone and @<team> reach the managers named, never the author and never
 * one who blocked the author. `scan` is the text the names are looked for in when it is not the line itself (a Discord
 * member who may not ping everyone); `fromDiscord` marks a notice whose line was written in Discord, where Discord has
 * already pinged a linked manager, so the Discord DM channel leaves it alone (discordDm.ts).
 */
async function noticeMentions(db: HostedDb, input: { leagueId: string; authorId: string; displayName: string | null; body: string; scan?: string; messageId: string; franchises: readonly { userId?: string | null; name?: string | null }[]; fromDiscord?: boolean }): Promise<number> {
  const named = mentionTargets(input.scan ?? input.body, input.franchises, input.authorId);
  const blockers = new Set(await blockersAmong(db, input.authorId, named));
  const targets = named.filter((id) => !blockers.has(id));
  if (!targets.length) return 0;
  await (db as any).insert(hostedNotifications).values(targets.map((target) => ({
    userId: target, leagueId: input.leagueId, type: "chat_mention",
    payload: { text: mentionText(input.displayName, input.body), by: input.displayName ?? null, messageId: input.messageId, url: leagueNoticePath(input.leagueId, "chat"), ...(input.fromDiscord ? { fromDiscord: true } : {}) },
  }))).catch(() => {});
  return targets.length;
}

// ── Lines copied in from the league's Discord (source = discord, migration 0086) ─────────────────────────────────

/** Whether this database can hold Discord lines: the source and discord_message_id columns (migration 0086). */
export async function discordChatReady(db: HostedDb): Promise<boolean> {
  return (await columnExists(db, "hosted_league_chat", "source")) && (await columnExists(db, "hosted_league_chat", "discord_message_id"));
}


/** A Discord message's chat rows, in the order its lines read. One message is several rows when it has pictures or runs long. */
export async function discordChatRows(db: HostedDb, discordMessageId: string): Promise<{ id: string; leagueId: string; userId: string; body: string }[]> {
  if (!(await discordChatReady(db))) return [];
  const r = await (db as any).execute(sql`select id, league_id, user_id, body from hosted_league_chat where discord_message_id = ${discordMessageId} order by created_at, id`);
  return rowsOf(r).map((x) => ({ id: String(x.id), leagueId: String(x.league_id), userId: String(x.user_id), body: String(x.body) }));
}

/** The "@everyone" a Discord member typed without the right to ping everyone names nobody on the site either. */
export const mentionScan = (said: string, everyone: boolean): string => (everyone ? said : said.replace(/@everyone\b/gi, ""));

/**
 * Save a Discord member's message as league chat: one row per line, all under the message's Discord id, in order
 * (each a millisecond after the last, so a read sorts them as written). `at` is when it was said, for a message
 * caught up after a restart; live ones take the clock. Refused (`not_ready`) before migration 0086 and (`duplicate`)
 * for a message already copied. The managers its words @mention get the same chat_mention notice a site line sends;
 * `everyone` false means Discord did not let the author ping everyone.
 *
 * `channelId` is the chat channel the message's server channel is paired with (null for the main channel) and
 * `replyTo` the line a Discord reply answers; a line in another league or another channel is not an answer here and is
 * dropped. `commissionersOnly`: the channel is private, so only commissioners are told of an @mention in it. All three
 * are ignored before migration 0125.
 */
export async function saveDiscordChat(db: HostedDb, input: { leagueId: string; userId: string; displayName: string; discordMessageId: string; lines: readonly string[]; everyone: boolean; at?: Date | null; channelId?: string | null; replyTo?: string | null; commissionersOnly?: boolean; /** A past message brought in by an import: nobody is told of an @mention in it. */ quiet?: boolean }): Promise<{ saved: number; reason?: "not_ready" | "duplicate" | "empty" }> {
  const d = db as any;
  const lines = input.lines.map(chatBody).filter(Boolean);
  if (!lines.length) return { saved: 0, reason: "empty" };
  if (!(await discordChatReady(db))) return { saved: 0, reason: "not_ready" };
  if ((await discordChatRows(db, input.discordMessageId)).length) return { saved: 0, reason: "duplicate" };
  const at = input.at ? input.at.toISOString() : null;
  const channels = await channelsReady(db);
  const channelId = channels ? input.channelId ?? null : null;
  const replyTo = channels && input.replyTo ? await sameChannelLine(db, input.leagueId, input.replyTo, channelId) : null;
  const ids: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    // The channel and reply columns are not in the Drizzle model; the reply rides on the message's first line.
    const r = channelId || replyTo
      ? await d.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body, source, discord_message_id, created_at, channel_id, reply_to)
          values (${input.leagueId}::uuid, ${input.userId}, ${input.displayName.slice(0, 60)}, ${lines[i]}, 'discord', ${input.discordMessageId}, coalesce(${at}::timestamptz, now()) + (${i} * interval '1 millisecond'), ${channelId}::uuid, ${i === 0 ? replyTo : null}::uuid) returning id`)
      : await d.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body, source, discord_message_id, created_at)
          values (${input.leagueId}::uuid, ${input.userId}, ${input.displayName.slice(0, 60)}, ${lines[i]}, 'discord', ${input.discordMessageId}, coalesce(${at}::timestamptz, now()) + (${i} * interval '1 millisecond')) returning id`);
    ids.push(String(rowsOf(r)[0]?.id));
  }
  const words = input.quiet ? [] : lines.filter((l) => !chatImagePath(l));
  if (words.length) {
    let franchises: { userId: string | null; name: string }[] = await d.select({ userId: hostedFranchises.userId, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, input.leagueId));
    if (input.commissionersOnly) {
      const [league] = await d.select({ commissionerUserId: hostedLeagues.commissionerUserId, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, input.leagueId));
      const commissioners = new Set(league ? commissionerUserIds(league) : []);
      franchises = franchises.filter((f) => f.userId && commissioners.has(f.userId));
    }
    const said = words.join(" ");
    await noticeMentions(db, { leagueId: input.leagueId, authorId: input.userId, displayName: input.displayName, body: said, scan: mentionScan(said, input.everyone), messageId: ids[0], franchises, fromDiscord: true });
  }
  return { saved: ids.length };
}

/** `lineId` when it is a line of this league in this channel (null is the main channel, however the line was saved), else null. */
async function sameChannelLine(db: HostedDb, leagueId: string, lineId: string, channelId: string | null): Promise<string | null> {
  const [line] = rowsOf(await (db as any).execute(sql`select c.id, c.channel_id, h.is_main from hosted_league_chat c left join hosted_chat_channels h on h.id = c.channel_id where c.id = ${lineId}::uuid and c.league_id = ${leagueId}::uuid`));
  if (!line) return null;
  const lineChannel = line.channel_id && !line.is_main ? String(line.channel_id) : null;
  return lineChannel === channelId ? String(line.id) : null;
}

/**
 * An edit in Discord: the message's rows take the new lines in order. A line that did not change is left alone (its
 * reactions stay), extra lines are added after the last row, and rows the edit no longer needs are removed. False
 * when the message was never copied in.
 */
export async function editDiscordChat(db: HostedDb, discordMessageId: string, newLines: readonly string[]): Promise<boolean> {
  const d = db as any;
  const rows = await discordChatRows(db, discordMessageId);
  const lines = newLines.map(chatBody).filter(Boolean);
  if (!rows.length || !lines.length) return false;
  for (let i = 0; i < Math.min(rows.length, lines.length); i++) {
    if (rows[i].body !== lines[i]) await d.execute(sql`update hosted_league_chat set body = ${lines[i]} where id = ${rows[i].id}::uuid`);
  }
  const last = rows[rows.length - 1];
  const channels = await channelsReady(db);
  for (let i = rows.length; i < lines.length; i++) {
    // A new line stays in the channel the message's other lines are in.
    if (channels) await d.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body, source, discord_message_id, created_at, channel_id)
      select league_id, user_id, display_name, ${lines[i]}, 'discord', ${discordMessageId}, created_at + (${i - rows.length + 1} * interval '1 millisecond'), channel_id from hosted_league_chat where id = ${last.id}::uuid`);
    else await d.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body, source, discord_message_id, created_at)
      select league_id, user_id, display_name, ${lines[i]}, 'discord', ${discordMessageId}, created_at + (${i - rows.length + 1} * interval '1 millisecond') from hosted_league_chat where id = ${last.id}::uuid`);
  }
  await dropChatRows(db, rows.slice(lines.length).map((r) => r.id));
  return true;
}

/** A delete in Discord: every row of the message goes, with any @mention notice carrying its words. */
export async function removeDiscordChat(db: HostedDb, discordMessageId: string): Promise<boolean> {
  const rows = await discordChatRows(db, discordMessageId);
  await dropChatRows(db, rows.map((r) => r.id));
  return rows.length > 0;
}

async function dropChatRows(db: HostedDb, ids: string[]): Promise<void> {
  const d = db as any;
  for (const id of ids) {
    await d.delete(hostedLeagueChat).where(eq(hostedLeagueChat.id, id));
    await d.delete(hostedNotifications).where(and(eq(hostedNotifications.type, "chat_mention"), sql`${hostedNotifications.payload}->>'messageId' = ${id}`)).catch(() => {});
  }
}

/** The chat row a Discord message's reactions land on: its first line. Null when the message was never copied in. */
export async function discordChatRow(db: HostedDb, discordMessageId: string): Promise<{ id: string; leagueId: string } | null> {
  const [first] = await discordChatRows(db, discordMessageId);
  return first ? { id: first.id, leagueId: first.leagueId } : null;
}

/**
 * Carry one emoji's state on a chat line over to its Discord copy: the bot holds one reaction there for the members
 * who reacted on the site (shared/hosted/discordChat.ts botReactionWanted). In the background and best effort: a
 * league with no server, or a line with no copy, is a no-op.
 */
export async function carryReactionToDiscord(db: HostedDb, leagueId: string, messageId: string, emoji: string): Promise<void> {
  const d = db as any;
  if (!(await columnExists(db, "hosted_league_chat", "reactions"))) return;
  const [msg] = await d.select({ id: hostedLeagueChat.id, reactions: hostedLeagueChat.reactions }).from(hostedLeagueChat)
    .where(and(eq(hostedLeagueChat.id, messageId), eq(hostedLeagueChat.leagueId, leagueId)));
  if (!msg) return;
  let discordMessageId: string | null = null;
  if (await discordChatReady(db)) {
    const r = await d.execute(sql`select discord_message_id from hosted_league_chat where id = ${messageId}::uuid`);
    discordMessageId = rowsOf(r)[0]?.discord_message_id ?? null;
  }
  const reactors = ((msg.reactions as ChatReactions) ?? {})[emoji] ?? [];
  discordInBackground(mirrorChatReaction(db, leagueId, { chatId: messageId, discordMessageId, emoji, reactors }));
}

/** How many times a set re-reads a message whose reactions changed under it before giving up. */
const SET_TRIES = 5;

/**
 * One member's reaction on a message in this league: one of the six, on, off, or flipped ("toggle", the website's tap).
 * Refused for another emoji (bad_request), before migration 0074 (not_ready) and for a message that is not in this
 * league (not_found). The toggle writes as the website always has. A set writes only over the reactions it read, so two
 * members reacting at once both land, and a set already in place writes nothing (`changed: false`). `via: "discord"`
 * is a reaction a member set in the league's Discord (chatIn.ts): it is saved the same and not sent back.
 */
export async function reactToLeagueChat(db: HostedDb, input: { leagueId: string; messageId: string; userId: string; emoji: unknown; on: boolean | "toggle"; via?: "discord"; reader?: ChannelReader }): Promise<{ reactions: ChatReactions; changed: boolean }> {
  // `reader`: the member reacting on the site or in the app. A line in a channel they may not see is not there for them.
  if (input.reader && !input.reader.isCommissioner && (await channelsReady(db))) {
    const [line] = await (db as any).select({ channelId: sql<string | null>`${hostedLeagueChat}.channel_id`.as("channel_id") }).from(hostedLeagueChat)
      .where(and(eq(hostedLeagueChat.id, input.messageId), eq(hostedLeagueChat.leagueId, input.leagueId)));
    if (line && !(await maySeeLine(db, input.reader, line.channelId))) throw new DraftEngineError("not_found", "message not found");
  }
  const out = await setReaction(db, input);
  // A reaction set on the site or in the app shows in the league's Discord; one that came from Discord is already there.
  if (out.changed && input.via !== "discord") void carryReactionToDiscord(db, input.leagueId, input.messageId, String(input.emoji)).catch(() => {});
  return out;
}

async function setReaction(db: HostedDb, input: { leagueId: string; messageId: string; userId: string; emoji: unknown; on: boolean | "toggle" }): Promise<{ reactions: ChatReactions; changed: boolean }> {
  const d = db as any;
  const emoji = String(input.emoji ?? "");
  if (!isLeagueChatReaction(emoji)) throw new DraftEngineError("bad_request", "That reaction is not one of the six");
  if (!(await columnExists(db, "hosted_league_chat", "reactions"))) throw new DraftEngineError("not_ready", "Reactions open once migration 0074 is applied");
  for (let attempt = 1; ; attempt++) {
    const [msg] = await d.select({ id: hostedLeagueChat.id, reactions: hostedLeagueChat.reactions }).from(hostedLeagueChat)
      .where(and(eq(hostedLeagueChat.id, input.messageId), eq(hostedLeagueChat.leagueId, input.leagueId)));
    if (!msg) throw new DraftEngineError("not_found", "message not found");
    const read: ChatReactions = (msg.reactions as ChatReactions) ?? {};
    const next = withReaction(read, emoji, input.userId, input.on);
    if (input.on === "toggle") {
      await d.update(hostedLeagueChat).set({ reactions: next.reactions }).where(eq(hostedLeagueChat.id, msg.id));
      return next;
    }
    if (!next.changed) return next;
    const done = await d.update(hostedLeagueChat).set({ reactions: next.reactions })
      .where(and(eq(hostedLeagueChat.id, msg.id), sql`${hostedLeagueChat.reactions} = ${JSON.stringify(read)}::jsonb`))
      .returning({ id: hostedLeagueChat.id });
    if (done.length) return next;
    if (attempt >= SET_TRIES) throw new DraftEngineError("busy", "Reactions on that message are changing fast. Try again in a moment.");
  }
}

/**
 * Take many Discord messages' lines out of a league at once (the past messages an import brought in, removed again
 * by the commissioner). Nothing is sent to Discord: the messages stay where they were written. Returns how many
 * lines went.
 */
export async function removeDiscordChatMany(db: HostedDb, leagueId: string, discordMessageIds: readonly string[]): Promise<number> {
  const ids = discordMessageIds.filter((id) => /^\d{1,32}$/.test(id));
  if (!ids.length || !(await discordChatReady(db))) return 0;
  let gone = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const r = await (db as any).execute(sql`delete from hosted_league_chat where league_id = ${leagueId}::uuid and discord_message_id in (${sql.join(part.map((id) => sql`${id}`), sql`, `)}) returning id`);
    gone += rowsOf(r).length;
  }
  return gone;
}
