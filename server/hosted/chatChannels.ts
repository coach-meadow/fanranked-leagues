import { siteName } from "../../league-site/identity";
/**
 * League chat channels I/O, over the rules in shared/hosted/chatChannels.ts: whether this database has
 * channels (migration 0125, probed), a league's channels (a full-season league gets its default set the first time
 * they are read), which lines a read may show, where a member's line and a FanRanked line land, the list a member is
 * shown with its unread counts, and the commissioner's add, rename and archive. Saving the line itself stays with
 * server/hosted/leagueChat.ts, which calls in here for the channel.
 *
 * Until 0125 is applied every function answers as if no league had channels, so chat is the single stream it is today.
 */
import { and, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import {
  CHANNEL_MAX, DEFAULT_CHANNELS, UNREAD_CAP, channelGroup, channelSlug, channelTopic, chatChannelsForKind, feedChannelFor, feedLineFor, isChannelId,
  lastLineText, mainChannel, maySeeChannel, orderedChannels, type ChatChannel, type ChatChannelView,
} from "@shared/hosted/chatChannels";
import { SYSTEM_USER } from "@shared/hosted/chatSafety";
import { discordChatOn, discordForKind, discordPostingOn } from "@shared/hosted/discord";
import { discordChannelUrl, type ChannelPairPlan } from "@shared/hosted/discordChannels";
import { hostedChatChannels } from "@shared/models/hostedChatChannels";
import { hostedLeagueChat } from "@shared/models/hostedLeagueChat";
import { hostedLeagues } from "@shared/models/hostedLeagues";
import { guildConnection, guildUrl } from "../discord/guild";
import { ChatSafetyError, assertChatClean } from "./chatSafetyError";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { columnExists, tableExists } from "./schemaProbe";
import { rowsOf } from "./rows";

// Refusals with their own status and code, which the website's and the app's error mapping both send as they are.
const channelGone = () => new ChatSafetyError(404, { error: "That channel is not in this league", code: "channel_not_found" });
const replyGone = () => new ChatSafetyError(404, { error: "The message you are replying to is gone", code: "reply_not_found" });
const uuids = (ids: readonly string[]): SQL => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
/** hosted_league_chat.channel_id, which the Drizzle model leaves out until 0125 is confirmed in production. */
const CHANNEL_ID = sql`${hostedLeagueChat}.channel_id`;

/** Whether this database has channels: the table and the chat line's channel column (migration 0125). */
export async function channelsReady(db: HostedDb): Promise<boolean> {
  return (await tableExists(db, "hosted_chat_channels")) && (await columnExists(db, "hosted_league_chat", "channel_id"));
}

type LeagueRef = { id: string; kind?: string | null };

async function allChannels(db: HostedDb, leagueId: string): Promise<ChatChannel[]> {
  return db.select({
    id: hostedChatChannels.id, leagueId: hostedChatChannels.leagueId, slug: hostedChatChannels.slug, kind: hostedChatChannels.kind, feedKey: hostedChatChannels.feedKey,
    isMain: hostedChatChannels.isMain, isPrivate: hostedChatChannels.isPrivate, readOnly: hostedChatChannels.readOnly, topic: hostedChatChannels.topic,
    position: hostedChatChannels.position, archivedAt: hostedChatChannels.archivedAt, discordChannelId: hostedChatChannels.discordChannelId,
  }).from(hostedChatChannels).where(eq(hostedChatChannels.leagueId, leagueId)) as PromiseLike<ChatChannel[]>; // the kind column is a plain string in the model
}

/**
 * What runs when a league's channels were just made (server/discord/channelSync.ts registers the pairing with the
 * league's Discord server here). A hook, because the Discord side reads these rows and so cannot be imported from here.
 */
type ChannelsMadeHook = (db: HostedDb, leagueId: string) => Promise<unknown>;
let channelsMade: ChannelsMadeHook | null = null;
export function onChannelsMade(hook: ChannelsMadeHook | null): void { channelsMade = hook; }

/**
 * Every channel the league ever had, archived ones too, making the default set for a full-season league that has
 * none. `kind` undefined means it is looked up only if it is needed. Empty before 0125 and for a league kind without
 * channels.
 */
async function channelRows(db: HostedDb, league: { id: string; kind?: string | null | undefined }, kindKnown: boolean): Promise<ChatChannel[]> {
  if (!(await channelsReady(db))) return [];
  const rows = await allChannels(db, league.id);
  if (rows.length) return rows;
  let kind = league.kind;
  if (!kindKnown) {
    const [l] = await db.select({ kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
    if (!l) return [];
    kind = l.kind;
  }
  if (!chatChannelsForKind(kind)) return [];
  await ensureDefaultChannels(db, league.id);
  return allChannels(db, league.id);
}

/** The league's live channels in list order. */
export async function leagueChannels(db: HostedDb, league: LeagueRef): Promise<ChatChannel[]> {
  return orderedChannels(await channelRows(db, league, true));
}

/**
 * The default channels for a league that has none. Safe to call twice at once: the unique index on a live channel's
 * name keeps the second insert from making twins. The request that makes the main channel also sorts the league's
 * older FanRanked lines into the feed channels, so the conversation is not buried under them on day one.
 */
export async function ensureDefaultChannels(db: HostedDb, leagueId: string): Promise<{ created: number; sorted: number }> {
  const made: { id: string; isMain: boolean }[] = await db.insert(hostedChatChannels)
    .values(DEFAULT_CHANNELS.map((c, i) => ({ leagueId, slug: c.slug, kind: c.kind, feedKey: c.feedKey, isMain: c.isMain, isPrivate: c.isPrivate, readOnly: c.readOnly, topic: c.topic, position: i })))
    .onConflictDoNothing()
    .returning({ id: hostedChatChannels.id, isMain: hostedChatChannels.isMain });
  if (!made.some((c) => c.isMain)) return { created: made.length, sorted: 0 };
  const sorted = await sortOldSystemLines(db, leagueId, await allChannels(db, leagueId));
  // A league with a Discord server pairs its new channels with the server's (best effort; the next restart does it too).
  if (channelsMade) await channelsMade(db, leagueId).catch((e) => console.warn("[chat-channels] new channels not paired with Discord:", e?.message ?? e));
  return { created: made.length, sorted };
}

/** How many of a league's older FanRanked lines one pass sorts: the newest ones, which is what a reader scrolls. */
const SORT_LIMIT = 5000;

/** FanRanked lines written before the league had channels move from the main channel into the feed each belongs in. */
export async function sortOldSystemLines(db: HostedDb, leagueId: string, channels: readonly ChatChannel[]): Promise<number> {
  const old = rowsOf(await db.execute(sql`select id, body from hosted_league_chat where league_id = ${leagueId}::uuid and user_id = ${SYSTEM_USER} and channel_id is null order by created_at desc limit ${SORT_LIMIT}`));
  const byChannel = new Map<string, string[]>();
  for (const row of old) {
    const ch = feedChannelFor(channels, feedLineFor(String(row.body)).feedKey);
    if (!ch || ch.isMain) continue;
    byChannel.set(ch.id, [...(byChannel.get(ch.id) ?? []), String(row.id)]);
  }
  let moved = 0;
  for (const [channelId, ids] of byChannel) {
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      await db.execute(sql`update hosted_league_chat set channel_id = ${channelId}::uuid where id in (${uuids(part)}) and channel_id is null`);
      moved += part.length;
    }
  }
  return moved;
}

/** How many of a feed's newest FanRanked lines one re-sort reads. */
const RESORT_LIMIT = 2000;

/**
 * FanRanked lines that sit in the wrong feed move to the one they belong in. Idempotent: a line already in its feed is left alone, so it is safe on every run. Returns how many moved.
 */
export async function resortFeedLines(db: HostedDb, leagueId: string, channels?: readonly ChatChannel[]): Promise<number> {
  if (!(await channelsReady(db))) return 0;
  const all = channels ?? (await allChannels(db, leagueId));
  const feeds = all.filter((c) => !c.archivedAt && c.kind === "feed");
  if (!feeds.length) return 0;
  const lines = rowsOf(await db.execute(sql`select id, body, channel_id from hosted_league_chat where league_id = ${leagueId}::uuid and user_id = ${SYSTEM_USER} and channel_id in (${uuids(feeds.map((c) => c.id))}) order by created_at desc limit ${RESORT_LIMIT}`));
  let moved = 0;
  for (const row of lines) {
    const target = feedChannelFor(all, feedLineFor(String(row.body)).feedKey);
    if (!target || target.isMain || target.id === String(row.channel_id)) continue;
    await db.execute(sql`update hosted_league_chat set channel_id = ${target.id}::uuid where id = ${String(row.id)}::uuid and channel_id = ${String(row.channel_id)}::uuid`);
    moved++;
  }
  return moved;
}

// The re-sort runs once per league in each server process, in the background, the first time its channel list is read.
const resorted = new Set<string>();
function resortOnce(db: HostedDb, leagueId: string, channels: readonly ChatChannel[]): void {
  if (resorted.has(leagueId)) return;
  resorted.add(leagueId);
  resortFeedLines(db, leagueId, channels).catch((e) => { resorted.delete(leagueId); console.warn("[chat-channels] re-sort failed:", leagueId, e?.message ?? e); });
}

// ── What a read may show ─────────────────────────────────────────────────────

/** The reader as the channel rules need them. */
export type ChannelReader = { league: LeagueRef; isCommissioner: boolean };

export interface ChatScope {
  /** The channel asked for, null when the read is the whole chat. */
  channel: ChatChannel | null;
  /** The condition a chat read adds for this reader, undefined when there is nothing to add. */
  where: SQL | undefined;
}

/**
 * The lines one read may show. With no channel asked for it is every line the reader may see: everything except the
 * lines of a private channel when the reader is not a commissioner (so a cached client and the lobby's preview keep
 * the whole chat). With a channel it is that channel's lines; the main channel also holds every line with no channel.
 * A channel that is not this league's, is archived, or is private to someone else reads as not found (404
 * channel_not_found).
 */
export async function chatScope(db: HostedDb, m: ChannelReader, channelId?: unknown): Promise<ChatScope> {
  // Before 0125 there is one stream, whatever is asked for.
  if (!(await channelsReady(db))) return { channel: null, where: undefined };
  const rows = await channelRows(db, m.league, true);
  if (channelId == null || channelId === "") {
    const hidden = m.isCommissioner ? [] : rows.filter((c) => c.isPrivate).map((c) => c.id);
    return { channel: null, where: hidden.length ? sql`(${CHANNEL_ID} is null or ${CHANNEL_ID} not in (${uuids(hidden)}))` : undefined };
  }
  const channel = isChannelId(channelId) ? rows.find((c) => c.id === channelId.toLowerCase() && !c.archivedAt) : undefined;
  if (!channel || !maySeeChannel(channel, m.isCommissioner)) throw channelGone();
  return { channel, where: channel.isMain ? sql`(${CHANNEL_ID} is null or ${CHANNEL_ID} = ${channel.id}::uuid)` : sql`${CHANNEL_ID} = ${channel.id}::uuid` };
}

/**
 * The condition that leaves a commissioners' channel out of a count every member sees (the My Leagues row's new
 * lines, the app's chat badge), so a line there never lights a badge for someone who cannot read it. Undefined
 * before 0125.
 */
export async function notPrivateLines(db: HostedDb): Promise<SQL | undefined> {
  if (!(await channelsReady(db))) return undefined;
  return sql`(${CHANNEL_ID} is null or ${CHANNEL_ID} not in (select id from hosted_chat_channels where is_private))`;
}

/** Whether a line in `channelId` (null for the main channel) is one this reader may see. True before 0125. */
export async function maySeeLine(db: HostedDb, m: ChannelReader, channelId: string | null | undefined): Promise<boolean> {
  if (!channelId || m.isCommissioner) return true;
  const rows = await channelRows(db, m.league, true);
  return !rows.some((c) => c.id === channelId && c.isPrivate);
}

// ── Where a line lands ───────────────────────────────────────────────────────

export interface PostTarget {
  /** The channel the line is saved under: null for the main channel. */
  channelId: string | null;
  /** The line it answers, in the same channel, or null. */
  replyTo: string | null;
  /** It is a main channel line, the one the league's Discord gets a copy of. */
  main: boolean;
  /** Only commissioners may see it, so only they are told of an @mention in it. */
  isPrivate: boolean;
}

const MAIN_TARGET: PostTarget = { channelId: null, replyTo: null, main: true, isPrivate: false };

/**
 * Where a member's line goes. No channel asked for (or the main one) is the main channel. Refused: a channel that is
 * not this league's or is private to commissioners (404 channel_not_found), a read-only channel (403 read_only), and a
 * reply to a line that is gone or sits in another channel (404 reply_not_found). Before 0125 every line is a main channel line and both
 * asks are ignored.
 */
export async function postTarget(db: HostedDb, m: ChannelReader, input: { channelId?: unknown; replyTo?: unknown }): Promise<PostTarget> {
  const asksChannel = input.channelId != null && input.channelId !== "";
  const asksReply = input.replyTo != null && input.replyTo !== "";
  if ((!asksChannel && !asksReply) || !(await channelsReady(db))) return MAIN_TARGET;
  const rows = await channelRows(db, m.league, true);
  let channel: ChatChannel | null = null;
  if (asksChannel) {
    channel = (isChannelId(input.channelId) ? rows.find((c) => c.id === String(input.channelId).toLowerCase() && !c.archivedAt) : undefined) ?? null;
    if (!channel || !maySeeChannel(channel, m.isCommissioner)) throw channelGone();
    if (channel.readOnly) throw new ChatSafetyError(403, { error: `Only ${siteName()} posts in this channel`, code: "read_only" });
  }
  const channelId = channel && !channel.isMain ? channel.id : null;
  let replyTo: string | null = null;
  if (asksReply) {
    const parentId = isChannelId(input.replyTo) ? String(input.replyTo).toLowerCase() : null;
    const [parent] = parentId ? rowsOf(await db.execute(sql`select id, channel_id from hosted_league_chat where id = ${parentId}::uuid and league_id = ${m.league.id}::uuid`)) : [];
    const main = mainChannel(rows);
    const parentChannel = parent?.channel_id && parent.channel_id !== main?.id ? String(parent.channel_id) : null;
    if (!parent || parentChannel !== channelId) throw replyGone();
    replyTo = String(parent.id);
  }
  return { channelId, replyTo, main: channelId == null, isPrivate: !!channel?.isPrivate };
}

/**
 * The feed channel a FanRanked line belongs in, or null for the main channel: before 0125, in a league without
 * channels, or when no feed takes it.
 */
export async function feedChannelIdFor(db: HostedDb, leagueId: string, body: string): Promise<string | null> {
  const rows = await channelRows(db, { id: leagueId }, false);
  if (!rows.length) return null;
  const ch = feedChannelFor(rows, feedLineFor(body).feedKey);
  return ch && !ch.isMain ? ch.id : null;
}

// ── The list a member is shown ───────────────────────────────────────────────

export interface ChannelListInput {
  league: { id: string; kind?: string | null; settings?: any };
  isCommissioner: boolean;
  /** Whose lines do not count as unread: the reader. Null for a signed-out sample visitor. */
  readerId: string | null;
  /** When the reader's device last had each channel open (shared parseSeen). */
  seen: Readonly<Record<string, number>>;
  /** The seen time for a channel `seen` leaves out (shared parseSince); without it, every line in that channel counts. */
  since?: number | null;
  /** Users the reader blocked: their lines neither count nor preview. */
  hidden?: ReadonlySet<string>;
}

export interface ChannelList { channels: ChatChannelView[]; discord: { guildName: string | null; url: string } | null }

/** The league's channels as this member sees them, in list order, each with its unread count and newest line. */
export async function channelList(db: HostedDb, input: ChannelListInput): Promise<ChannelList> {
  const every = await leagueChannels(db, input.league);
  const live = every.filter((c) => maySeeChannel(c, input.isCommissioner));
  if (!live.length) return { channels: [], discord: null };
  resortOnce(db, input.league.id, every);
  const main = mainChannel(live);
  const mainId = main?.id ?? null;
  // A line with no channel is a main channel line.
  const key = mainId ? sql`coalesce(c.channel_id, ${mainId}::uuid)::text` : sql`c.channel_id::text`;
  const hidden = Array.from(input.hidden ?? []);
  const notHidden = hidden.length ? sql`and c.user_id not in (${sql.join(hidden.map((u) => sql`${u}`), sql`, `)})` : sql``;
  const notMine = input.readerId ? sql`and c.user_id <> ${input.readerId}` : sql``;
  const seenRows = live.filter((c) => input.seen[c.id]).map((c) => sql`(${c.id}::text, to_timestamp(${input.seen[c.id]}::double precision / 1000.0))`);
  const since = input.since && input.since > 0 ? sql`to_timestamp(${input.since}::double precision / 1000.0)` : sql`null::timestamptz`;
  const seenJoin = seenRows.length ? sql`left join (values ${sql.join(seenRows, sql`, `)}) as s(ch, at) on s.ch = k.ch` : sql`left join (select null::text as ch, null::timestamptz as at) s on false`;
  // A device's seen time is a line's time in whole milliseconds, while the database keeps microseconds, so a line is
  // compared at the millisecond: otherwise the newest line a reader has just seen would count as new forever.
  const counts = rowsOf(await db.execute(sql`
    select k.ch, count(*)::int as n
    from (select ${key} as ch, c.created_at from hosted_league_chat c where c.league_id = ${input.league.id}::uuid ${notMine} ${notHidden}) k
    ${seenJoin}
    where k.ch is not null and (coalesce(s.at, ${since}) is null or date_trunc('milliseconds', k.created_at) > coalesce(s.at, ${since}))
    group by k.ch`));
  const lasts = rowsOf(await db.execute(sql`
    select distinct on (k.ch) k.ch, k.user_id, k.display_name, k.body
    from (select ${key} as ch, c.user_id, c.display_name, c.body, c.created_at, c.id from hosted_league_chat c where c.league_id = ${input.league.id}::uuid ${notHidden}) k
    where k.ch is not null
    order by k.ch, k.created_at desc, k.id desc`));
  const unread = new Map<string, number>(counts.map((r) => [String(r.ch), Number(r.n)]));
  const last = new Map<string, any>(lasts.map((r) => [String(r.ch), r]));
  const conn = discordForKind(input.league.kind) ? await guildConnection(db, input.league.id).catch(() => null) : null;
  const connected = !!conn && conn.status === "connected";
  const chatMirrored = connected && discordPostingOn(input.league.settings) && discordChatOn(input.league.settings);
  // A channel is mirrored when it is paired with a channel of the server. A league connected before channels were
  // paired (no row paired yet) still mirrors its main channel through the server's chat channel.
  const anyPaired = live.some((c) => c.discordChannelId);
  const discordIdOf = (c: ChatChannel): string | null => (!connected ? null : c.discordChannelId ?? (c.isMain && !anyPaired ? conn!.channels.chat ?? null : null));
  return {
    channels: live.map((c) => {
      const l = last.get(c.id);
      const discordId = discordIdOf(c);
      return {
        id: c.id, slug: c.slug, kind: c.kind, topic: c.topic, isMain: c.isMain, isPrivate: c.isPrivate, readOnly: c.readOnly, group: channelGroup(c),
        mirrored: !!discordId && chatMirrored,
        discordUrl: discordId ? discordChannelUrl(conn!.guildId, discordId) : null,
        unread: Math.min(UNREAD_CAP, unread.get(c.id) ?? 0),
        lastLine: l ? lastLineText({ userId: String(l.user_id), displayName: l.display_name ?? null, body: String(l.body) }) : null,
      };
    }),
    discord: connected ? { guildName: conn!.guildName, url: guildUrl(conn!) } : null,
  };
}

// ── The commissioner's channels ──────────────────────────────────────────────

const cleanName = (raw: unknown): string => {
  const slug = channelSlug(raw);
  if (!slug) throw new DraftEngineError("bad_request", "Name the channel with letters or numbers");
  assertChatClean(slug.replace(/-/g, " "));
  return slug;
};
const cleanTopic = (raw: unknown): string | null => {
  const topic = channelTopic(raw);
  if (topic) assertChatClean(topic);
  return topic;
};
const taken = (err: unknown): boolean => { const e = err as { code?: unknown; cause?: { code?: unknown } } | null; return (e?.code ?? e?.cause?.code) === "23505"; };
const nameTaken = () => new DraftEngineError("bad_request", "This league already has a channel with that name");

async function requireChannels(db: HostedDb, league: LeagueRef): Promise<ChatChannel[]> {
  if (!(await channelsReady(db))) throw new DraftEngineError("not_ready", "Channels open once migration 0125 is applied");
  if (!chatChannelsForKind(league.kind)) throw new DraftEngineError("bad_request", "This league's chat has no channels");
  return leagueChannels(db, league);
}

/** A new talk channel, after the league's last one. */
export async function addChannel(db: HostedDb, league: LeagueRef, userId: string, body: { slug?: unknown; name?: unknown; topic?: unknown }): Promise<ChatChannel> {
  const live = await requireChannels(db, league);
  if (live.length >= CHANNEL_MAX) throw new DraftEngineError("bad_request", `A league can have up to ${CHANNEL_MAX} channels`);
  const slug = cleanName(body.slug ?? body.name);
  const topic = cleanTopic(body.topic);
  if (live.some((c) => c.slug === slug)) throw nameTaken();
  const position = live.reduce((max, c) => Math.max(max, c.position), -1) + 1;
  try {
    const [row] = await db.insert(hostedChatChannels).values({ leagueId: league.id, slug, kind: "talk", topic, position, createdBy: userId }).returning({ id: hostedChatChannels.id });
    return (await allChannels(db, league.id)).find((c) => c.id === row.id)!;
  } catch (err) {
    if (taken(err)) throw nameTaken();
    throw err;
  }
}

/** Rename a channel, change its topic or move it in the list. */
export async function updateChannel(db: HostedDb, league: LeagueRef, channelId: string, body: { slug?: unknown; name?: unknown; topic?: unknown; position?: unknown }): Promise<ChatChannel> {
  const live = await requireChannels(db, league);
  const channel = live.find((c) => c.id === String(channelId).toLowerCase());
  if (!channel) throw channelGone();
  const set: Record<string, unknown> = {};
  const rename = body.slug ?? body.name;
  if (rename !== undefined) {
    const slug = cleanName(rename);
    if (live.some((c) => c.slug === slug && c.id !== channel.id)) throw nameTaken();
    set.slug = slug;
  }
  if (body.topic !== undefined) set.topic = cleanTopic(body.topic);
  if (body.position !== undefined) {
    const position = Math.trunc(Number(body.position));
    if (!Number.isFinite(position) || position < 0 || position > 1000) throw new DraftEngineError("bad_request", "position must be a whole number from 0 to 1000");
    set.position = position;
  }
  if (!Object.keys(set).length) return channel;
  try {
    await db.update(hostedChatChannels).set(set).where(and(eq(hostedChatChannels.id, channel.id), eq(hostedChatChannels.leagueId, league.id)));
  } catch (err) {
    if (taken(err)) throw nameTaken();
    throw err;
  }
  return (await allChannels(db, league.id)).find((c) => c.id === channel.id)!;
}

/** Archive a channel: it leaves the list and frees its name; its lines stay saved. The main channel stays. */
export async function archiveChannel(db: HostedDb, league: LeagueRef, channelId: string): Promise<{ archived: boolean }> {
  const live = await requireChannels(db, league);
  const channel = live.find((c) => c.id === String(channelId).toLowerCase());
  if (!channel) throw channelGone();
  if (channel.isMain) throw new DraftEngineError("bad_request", "The main channel cannot be removed");
  // The server's channel is left alone; it only stops being this one's pair.
  await db.update(hostedChatChannels).set({ archivedAt: new Date(), ...UNPAIRED }).where(and(eq(hostedChatChannels.id, channel.id), eq(hostedChatChannels.leagueId, league.id)));
  return { archived: true };
}

// ── The channel of the league's Discord server each one is paired with ───────
// The plan is shared/hosted/discordChannels.ts; the Discord calls are server/discord/channelSync.ts. This is the rows.

const UNPAIRED = { discordChannelId: null, discordWebhookId: null, discordWebhookToken: null, discordSeenId: null };

/** A channel with what its pairing holds. The webhook token is stored as the caller encrypted it. */
export interface PairedChannel extends ChatChannel { discordChannelId: string | null; discordWebhookId: string | null; discordWebhookToken: string | null; discordSeenId: string | null }

const PAIR_COLUMNS = {
  id: hostedChatChannels.id, leagueId: hostedChatChannels.leagueId, slug: hostedChatChannels.slug, kind: hostedChatChannels.kind, feedKey: hostedChatChannels.feedKey,
  isMain: hostedChatChannels.isMain, isPrivate: hostedChatChannels.isPrivate, readOnly: hostedChatChannels.readOnly, topic: hostedChatChannels.topic,
  position: hostedChatChannels.position, archivedAt: hostedChatChannels.archivedAt, discordChannelId: hostedChatChannels.discordChannelId,
  discordWebhookId: hostedChatChannels.discordWebhookId, discordWebhookToken: hostedChatChannels.discordWebhookToken, discordSeenId: hostedChatChannels.discordSeenId,
};
const liveRow = sql`${hostedChatChannels.archivedAt} is null`;

/**
 * A league's live channels with their pairings, as they are: nothing is made here, so a league whose channels were
 * never read answers an empty list. Empty before 0125.
 */
export async function pairedChannels(db: HostedDb, leagueId: string): Promise<PairedChannel[]> {
  if (!(await channelsReady(db))) return [];
  return orderedChannels(await db.select(PAIR_COLUMNS).from(hostedChatChannels).where(and(eq(hostedChatChannels.leagueId, leagueId), liveRow)) as PairedChannel[]);
}

/** One live channel with its pairing: the one named, or the league's main channel for a line with no channel. Null when there is none. */
export async function channelPair(db: HostedDb, leagueId: string, channelId: string | null | undefined): Promise<PairedChannel | null> {
  if (!(await channelsReady(db))) return null;
  const which = channelId ? eq(hostedChatChannels.id, channelId) : eq(hostedChatChannels.isMain, true);
  const [row] = await db.select(PAIR_COLUMNS).from(hostedChatChannels).where(and(eq(hostedChatChannels.leagueId, leagueId), liveRow, which)).limit(1) as PairedChannel[];
  return row ?? null;
}

/** The live channel a server channel is paired with, in whichever league. Null when no channel is, and before 0125. */
export async function channelByDiscordId(db: HostedDb, discordChannelId: string): Promise<PairedChannel | null> {
  if (!discordChannelId || !(await channelsReady(db))) return null;
  const [row] = await db.select(PAIR_COLUMNS).from(hostedChatChannels).where(and(eq(hostedChatChannels.discordChannelId, discordChannelId), liveRow)).limit(1) as PairedChannel[];
  return row ?? null;
}

/**
 * Which of these server channels another league's live channel is paired with: a server channel
 * carries one league's chat, so the pairing never gives it to a second league (shared/hosted/discordChannels.ts
 * pairSkipReason). Empty before 0125.
 */
export async function pairedInOtherLeagues(db: HostedDb, leagueId: string, discordChannelIds: readonly string[]): Promise<Set<string>> {
  const ids = Array.from(new Set(discordChannelIds.filter(Boolean)));
  if (!ids.length || !(await channelsReady(db))) return new Set();
  const rows: { id: string | null }[] = await db.select({ id: hostedChatChannels.discordChannelId }).from(hostedChatChannels)
    .where(and(inArray(hostedChatChannels.discordChannelId, ids), ne(hostedChatChannels.leagueId, leagueId), liveRow));
  return new Set(rows.map((r) => r.id).filter((id): id is string => !!id));
}

/**
 * Write a pairing plan (shared/hosted/discordChannels.ts planChannelPairs): unpair first, then the renames, the new
 * pairs and the new talk channels. A rename or a new channel that loses a race for its name is left for the next run.
 */
export async function applyChannelPairs(db: HostedDb, leagueId: string, plan: ChannelPairPlan): Promise<{ paired: number; renamed: number; created: number; unpaired: number }> {
  const d = db;
  const mine = (id: string) => and(eq(hostedChatChannels.id, id), eq(hostedChatChannels.leagueId, leagueId));
  const out = { paired: 0, renamed: 0, created: 0, unpaired: 0 };
  for (const id of plan.unpair) { await d.update(hostedChatChannels).set(UNPAIRED).where(mine(id)); out.unpaired++; }
  for (const r of plan.rename) {
    try { await d.update(hostedChatChannels).set({ slug: r.slug }).where(mine(r.channelId)); out.renamed++; }
    catch (err) { if (!taken(err)) throw err; }
  }
  for (const p of plan.pair) {
    // A channel that changes its server channel starts over there: its old webhook and read mark belong to the old one.
    await d.update(hostedChatChannels).set({ ...UNPAIRED, discordChannelId: p.discordChannelId }).where(mine(p.channelId));
    out.paired++;
  }
  for (const c of plan.create) {
    try {
      await d.insert(hostedChatChannels).values({ leagueId, slug: c.slug, kind: "talk", position: c.position, discordChannelId: c.discordChannelId, createdBy: "discord", ...(c.isPrivate ? { isPrivate: true } : {}) });
      out.created++;
    } catch (err) { if (!taken(err)) throw err; }
  }
  // A channel that is private in the server is the commissioners' here as well.
  for (const id of plan.makePrivate ?? []) await d.update(hostedChatChannels).set({ isPrivate: true }).where(mine(id));
  return out;
}

/** Pair one channel with a server channel, or with none. */
export async function setChannelDiscord(db: HostedDb, channelId: string, discordChannelId: string | null): Promise<void> {
  await db.update(hostedChatChannels).set({ ...UNPAIRED, discordChannelId }).where(eq(hostedChatChannels.id, channelId));
}

/** The webhook a channel's lines go out through, the token already encrypted. */
export async function setChannelWebhook(db: HostedDb, channelId: string, webhookId: string | null, encryptedToken: string | null): Promise<void> {
  await db.update(hostedChatChannels).set({ discordWebhookId: webhookId, discordWebhookToken: encryptedToken }).where(eq(hostedChatChannels.id, channelId));
}

/** The newest Discord message read from a channel's pair. It only ever moves forward. */
export async function saveChannelSeen(db: HostedDb, channelId: string, messageId: string): Promise<void> {
  if (!/^\d{1,32}$/.test(messageId)) return;
  await db.execute(sql`update hosted_chat_channels set discord_seen_id = ${messageId} where id = ${channelId}::uuid and coalesce(discord_seen_id::numeric, 0) < ${messageId}::numeric`);
}

/**
 * A server channel was deleted. A talk channel paired with it is archived (its lines stay saved). The main channel and
 * a feed channel stay on the site, unpaired: the conversation and FanRanked's own lines do not vanish because a
 * Discord channel did. Returns what happened, for the caller to note.
 */
export async function discordChannelDeleted(db: HostedDb, discordChannelId: string): Promise<{ leagueId: string; slug: string; isMain: boolean; archived: boolean } | null> {
  const row = await channelByDiscordId(db, discordChannelId);
  if (!row) return null;
  const archive = !row.isMain && row.kind === "talk";
  await db.update(hostedChatChannels).set({ ...UNPAIRED, ...(archive ? { archivedAt: new Date() } : {}) }).where(eq(hostedChatChannels.id, row.id));
  return { leagueId: row.leagueId, slug: row.slug, isMain: row.isMain, archived: archive };
}
