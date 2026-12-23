/**
 * Catching up on chat said while the bot was away. The gateway only delivers what happens while a
 * session is open, and every deploy starts a new one, so a message a member sent in those seconds never reached the
 * league. Each chat channel paired with a server channel keeps the id of the newest message read from it
 * (hosted_chat_channels.discord_seen_id); a fresh session reads each channel's history after that id and copies it in
 * through the same path a live message takes, which skips anything already copied. Edits and deletes made in the gap
 * are not replayed.
 *
 * A league connected before its channels were paired keeps one mark for the server's chat channel (`seen:chat` in the
 * connection's channels map). That mark still starts the main channel's first catch-up once it is paired.
 */
import { and, eq } from "drizzle-orm";
import { newerDiscordId, oldestFirst } from "../../shared/hosted/discordChat";
import { hostedDiscordGuilds } from "../../shared/models/hostedDiscord";
import { pairedChannels, saveChannelSeen } from "../hosted/chatChannels";
import type { HostedDb } from "../hosted/core/db";
import { getChannelMessages, thrownMessage, type ChannelMessage } from "./api";
import { copyMessageIn } from "./chatIn";
import { guildsReady, saveSeenChat, SEEN_CHAT, type ChannelMap } from "./guild";
import { notDemoLeague } from "../hosted/demoLeagues";

/** Most history read per channel in one catch-up: five pages of a hundred. A longer gap keeps the newest read mark and moves on. */
export const CATCH_UP_PAGES = 5;
const PAGE = 100;

export interface CatchUpDeps { page(after: string | undefined, limit: number): Promise<ChannelMessage[]>; copy(m: ChannelMessage): Promise<boolean> }

/**
 * One channel's catch-up. With no read mark yet (a channel paired before marks existed) nothing is copied: the
 * channel's newest message becomes the mark, so old history is never pulled in by accident. Otherwise the messages
 * after the mark are copied oldest first, a page at a time. Returns the new mark, or null when the channel is empty.
 */
export async function catchUpChannel(seen: string | null | undefined, deps: CatchUpDeps, maxPages: number = CATCH_UP_PAGES): Promise<{ newest: string | null; read: number; copied: number }> {
  if (!seen) {
    const [latest] = oldestFirst(await deps.page(undefined, 1)).reverse();
    return { newest: latest?.id ?? null, read: 0, copied: 0 };
  }
  let after = seen, read = 0, copied = 0;
  for (let p = 0; p < maxPages; p++) {
    const batch = oldestFirst(await deps.page(after, PAGE)).filter((m) => newerDiscordId(m.id, after));
    if (!batch.length) break;
    for (const m of batch) { read++; if (await deps.copy(m)) copied++; }
    after = batch[batch.length - 1].id;
    if (batch.length < PAGE) break;
  }
  return { newest: after, read, copied };
}

let running = false;

/** Every connected league's mirrored channels, caught up. One run at a time; a channel Discord refuses is logged and skipped. */
export async function catchUpChat(db: HostedDb): Promise<{ leagues: number; copied: number }> {
  if (running || !(await guildsReady(db))) return { leagues: 0, copied: 0 };
  running = true;
  let leagues = 0, copied = 0;
  try {
    // A demo league (server/hosted/demo) lives on its own 2026 clock: no catch-up copies Discord lines into it.
    const rows: { leagueId: string; guildId: string; channels: unknown }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId, guildId: hostedDiscordGuilds.guildId, channels: hostedDiscordGuilds.channels }).from(hostedDiscordGuilds).where(and(eq(hostedDiscordGuilds.status, "connected"), notDemoLeague(hostedDiscordGuilds.leagueId)));
    for (const row of rows) {
      const map = (row.channels ?? {}) as ChannelMap;
      const paired = (await pairedChannels(db, row.leagueId).catch(() => [])).filter((c) => c.discordChannelId);
      // Each paired channel from its own mark; the main channel's first run starts from the mark the connection kept.
      const todo: { channelId: string; seen: string | null | undefined; rowId: string | null }[] = paired.length
        ? paired.map((c) => ({ channelId: c.discordChannelId!, seen: c.discordSeenId ?? (c.discordChannelId === map.chat ? map[SEEN_CHAT] : null), rowId: c.id }))
        : map.chat ? [{ channelId: map.chat, seen: map[SEEN_CHAT], rowId: null }] : [];
      let got = 0;
      for (const ch of todo) {
        try {
          const r = await catchUpChannel(ch.seen, {
            page: (after, limit) => getChannelMessages(ch.channelId, { after, limit }),
            copy: async (m) => (await copyMessageIn(db, { ...m, guild_id: row.guildId }, { at: m.timestamp ? new Date(m.timestamp) : null })).copied,
          });
          if (r.newest) await saveMark(db, row.leagueId, ch.rowId, r.newest);
          got += r.copied;
        } catch (e) { console.warn("[discord-gw] catch-up skipped a channel:", row.leagueId, ch.channelId, thrownMessage(e)); }
      }
      if (got) { leagues++; copied += got; }
    }
  } finally { running = false; }
  return { leagues, copied };
}

// ── The read mark, as live messages arrive ───────────────────────────────────

/** How often a channel's read mark is written while chat is busy. A mark a few messages old only means a restart re-reads those and skips them. */
export const SEEN_WRITE_MS = 30_000;
const lastWrite = new Map<string, { id: string; at: number }>();

/** The mark's home: the chat channel's row, or the connection for a league whose channels are not paired yet. */
async function saveMark(db: HostedDb, leagueId: string, channelRowId: string | null, messageId: string, now: number = Date.now()): Promise<void> {
  lastWrite.set(channelRowId ?? leagueId, { id: messageId, at: now });
  if (channelRowId) await saveChannelSeen(db, channelRowId, messageId).catch((e: unknown) => console.warn("[discord-gw] read mark not saved:", thrownMessage(e)));
  else await saveSeenChat(db, leagueId, messageId);
}

/** Whether a newer message is worth a write now: the first one seen, or one that arrives after the last write has aged. Pure, for tests. */
export function seenWriteDue(last: { id: string; at: number } | undefined, messageId: string, now: number, everyMs: number = SEEN_WRITE_MS): boolean {
  if (!last) return true;
  return newerDiscordId(messageId, last.id) && now - last.at >= everyMs;
}

/**
 * A message was read from one of a league's mirrored channels: move that channel's read mark, at most once every
 * SEEN_WRITE_MS. `channelRowId` is the chat channel's row; null is a league whose channels are not paired yet.
 */
export async function markSeen(db: HostedDb, leagueId: string, messageId: string, channelRowId: string | null = null, now: number = Date.now()): Promise<void> {
  if (!seenWriteDue(lastWrite.get(channelRowId ?? leagueId), messageId, now)) return;
  await saveMark(db, leagueId, channelRowId, messageId, now);
}
