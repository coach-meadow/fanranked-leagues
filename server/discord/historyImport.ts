import { siteName } from "../../league-site/identity";
/**
 * Past messages from a league's Discord server (Connect a Discord Server, step 4, Nov 10 2026). The commissioner
 * decides whether any come in; when they do, each mirrored channel's history is read backwards from the moment the
 * server was connected to the cutoff they chose, a hundred messages a call, one call at a time with a short pause,
 * and each message is saved through the same path a live one takes (so it lands under the right team, in the right
 * channel, and a message already copied is skipped). An imported message tells nobody of an @mention and sends
 * nothing back to Discord.
 *
 * The import runs in the bot's process, not on a schedule: the connect starts it, and a fresh gateway session picks
 * it up again from the progress kept on the connection (the `import` key of the channels map), so a deploy in the
 * middle loses nothing. Each imported message is remembered in hosted_discord_messages (kind "import"), which is
 * what "Remove Imported Messages" takes out again: exactly those, never a line that was mirrored live.
 */
import { and, eq } from "drizzle-orm";
import { historyCutoff, importView, parseImportState, snowflakeAt, snowflakeTime, type HistoryChoice, type ImportState, type ImportView } from "../../shared/hosted/discordSetup";
import { oldestFirst } from "../../shared/hosted/discordChat";
import { fieldAt } from "../../shared/hosted/jsonRead";
import { hostedDiscordGuilds, hostedDiscordMessages } from "../../shared/models/hostedDiscord";
import { pairedChannels } from "../hosted/chatChannels";
import type { HostedDb } from "../hosted/core/db";
import { removeDiscordChatMany } from "../hosted/leagueChat";
import { DiscordApiError, getChannelMessages, thrownMessage, type ChannelMessage } from "./api";
import { copyMessageIn } from "./chatIn";
import { guildConnection, guildsReady, saveChannelKey } from "./guild";

export const IMPORT_KIND = "import";
const IMPORT_KEY = "import";
const PAGE = 100;
/** The pause between two pages of one import, so a long history never crowds the bot's other calls. */
export const IMPORT_PAUSE_MS = 400;

export interface ImportDeps {
  page(channelId: string, before: string, limit: number): Promise<ChannelMessage[]>;
  copy(m: ChannelMessage): Promise<boolean>;
  pause(ms: number): Promise<void>;
  /** Checked before every page: false stops the run where it is (the server went away, or the commissioner stopped it). */
  goOn(): Promise<boolean>;
  save(state: ImportState): Promise<void>;
}

/**
 * Run an import from its stored state until every channel is done, something stops it, or Discord refuses. Returns
 * the state as it ended. A channel Discord will not let the bot read (403, 404) is closed with a note and the rest go
 * on; any other failure leaves the state as it was saved last, for the next run to continue. Pure of I/O but `deps`.
 */
export async function runImportState(state: ImportState, deps: ImportDeps): Promise<ImportState> {
  const cutoff = state.cutoff ? new Date(state.cutoff).getTime() : null;
  for (const [channelId, ch] of Object.entries(state.channels)) {
    while (!ch.done) {
      if (!(await deps.goOn())) return state;
      let batch: ChannelMessage[];
      try { batch = await deps.page(channelId, ch.oldest ?? state.before, PAGE); }
      catch (e) {
        if (e instanceof DiscordApiError && (e.status === 403 || e.status === 404)) { ch.done = true; ch.note = e.status === 403 ? `${siteName()} may not read this channel's history.` : "The channel is gone."; await deps.save(state); break; }
        throw e;
      }
      // Newest first within a page, so the read moves steadily backwards and a stop loses at most one page.
      const page = oldestFirst(batch).reverse();
      let reachedCutoff = false;
      for (const m of page) {
        const at = m.timestamp ? new Date(m.timestamp).getTime() : snowflakeTime(m.id).getTime();
        if (cutoff != null && at < cutoff) { reachedCutoff = true; break; }
        ch.read++;
        if (await deps.copy(m)) ch.saved++;
        ch.oldest = m.id;
      }
      if (reachedCutoff || batch.length < PAGE) ch.done = true;
      await deps.save(state);
      if (!ch.done) await deps.pause(IMPORT_PAUSE_MS);
    }
  }
  state.done = Object.values(state.channels).every((c) => c.done);
  await deps.save(state);
  return state;
}

const running = new Set<string>();
const stopping = new Set<string>();

async function stateOf(db: HostedDb, leagueId: string): Promise<ImportState | null> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  return conn ? parseImportState(conn.channels.import) : null;
}

/** Where a league's import stands, or null when it never ran one. */
export async function importProgress(db: HostedDb, leagueId: string): Promise<ImportView | null> {
  const state = await stateOf(db, leagueId);
  return state ? importView(state, running.has(leagueId)) : null;
}

/**
 * Start an import for a connected league: the channels paired right now, read back from this moment to the choice's
 * cutoff. "none" starts nothing. An import already running for the league is left alone. The run itself goes on in the
 * background; the caller gets the first view of it.
 */
export async function startImport(db: HostedDb, leagueId: string, choice: HistoryChoice, opts: { now?: Date; seasonStart: string; wait?: boolean }): Promise<ImportView | null> {
  const now = opts.now ?? new Date();
  const cutoff = historyCutoff(choice, now, opts.seasonStart);
  if (cutoff === undefined) return null;
  if (running.has(leagueId)) return importProgress(db, leagueId);
  const conn = await guildConnection(db, leagueId);
  if (!conn || conn.status !== "connected") return null;
  // Read-only channels (the rules) take no member's line, so there is nothing of theirs to bring in.
  const channels = (await pairedChannels(db, leagueId)).filter((c) => c.discordChannelId && !c.readOnly);
  if (!channels.length) return null;
  const state: ImportState = {
    choice, cutoff: cutoff ? cutoff.toISOString() : null, before: snowflakeAt(now), startedAt: now.toISOString(), done: false,
    channels: Object.fromEntries(channels.map((c) => [c.discordChannelId!, { oldest: null, read: 0, saved: 0, done: false }])),
  };
  await saveChannelKey(db, leagueId, IMPORT_KEY, JSON.stringify(state));
  stopping.delete(leagueId);
  const run = runImport(db, leagueId);
  if (opts.wait) await run; else run.catch((e: unknown) => console.warn("[discord-import] stopped early:", leagueId, thrownMessage(e)));
  return importProgress(db, leagueId);
}

/** Carry on with a league's stored import. A league with none, a finished one, or one already running is a no-op. */
export async function runImport(db: HostedDb, leagueId: string, pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<ImportState | null> {
  if (running.has(leagueId)) return null;
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const state = conn ? parseImportState(conn.channels.import) : null;
  if (!conn || !state || state.done || state.stopped) return state;
  running.add(leagueId);
  try {
    const guildId = conn.guildId;
    const out = await runImportState(state, {
      page: (channelId, before, limit) => getChannelMessages(channelId, { before, limit }),
      copy: async (m) => {
        const r = await copyMessageIn(db, { ...m, guild_id: guildId }, { at: m.timestamp ? new Date(m.timestamp) : snowflakeTime(m.id), quiet: true });
        if (r.copied) await db.insert(hostedDiscordMessages).values({ leagueId, kind: IMPORT_KIND, refId: null, channelId: m.channel_id, messageId: m.id }).catch(() => {});
        return r.copied;
      },
      pause,
      goOn: async () => {
        if (stopping.has(leagueId)) return false;
        const now = await guildConnection(db, leagueId).catch(() => null);
        return !!now && now.status === "connected" && now.guildId === guildId;
      },
      save: (s) => saveChannelKey(db, leagueId, IMPORT_KEY, JSON.stringify(s)),
    });
    if (stopping.has(leagueId) && !out.done) { out.stopped = true; await saveChannelKey(db, leagueId, IMPORT_KEY, JSON.stringify(out)); }
    if (out.done) console.log(`[discord-import] league ${leagueId}: ${Object.values(out.channels).reduce((n, c) => n + c.saved, 0)} past messages imported`);
    return out;
  } finally { running.delete(leagueId); stopping.delete(leagueId); }
}

/** After a restart: every connected league whose import was cut short carries on. One at a time; a failure is logged. */
export async function resumeImports(db: HostedDb): Promise<number> {
  if (!(await guildsReady(db))) return 0;
  const rows: { leagueId: string; channels: unknown }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId, channels: hostedDiscordGuilds.channels }).from(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.status, "connected"));
  let n = 0;
  for (const row of rows) {
    const state = parseImportState(fieldAt(row.channels, "import"));
    if (!state || state.done || state.stopped) continue;
    n++;
    await runImport(db, row.leagueId).catch((e: unknown) => console.warn("[discord-import] resume failed:", row.leagueId, thrownMessage(e)));
  }
  return n;
}

/** Stop a league's import where it is (the bot was removed from the server, or the commissioner is removing what came in). */
export function stopImport(leagueId: string): void {
  if (running.has(leagueId)) stopping.add(leagueId);
}

/**
 * Take every imported message back out of the league and forget the import. A run in progress is stopped first.
 * Only messages an import brought in go; a line mirrored live, before or since, stays. Returns how many lines went.
 */
export async function removeImported(db: HostedDb, leagueId: string): Promise<{ removed: number }> {
  stopImport(leagueId);
  for (let i = 0; i < 50 && running.has(leagueId); i++) await new Promise((r) => setTimeout(r, 100));
  const marks: { messageId: string }[] = await db.select({ messageId: hostedDiscordMessages.messageId }).from(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, IMPORT_KIND))).catch(() => []);
  const removed = await removeDiscordChatMany(db, leagueId, marks.map((m) => m.messageId));
  await db.delete(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, IMPORT_KIND))).catch(() => {});
  await saveChannelKey(db, leagueId, IMPORT_KEY, null).catch(() => {});
  return { removed };
}
