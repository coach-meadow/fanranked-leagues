/**
 * A league's chat channels kept in step with the channels of its Discord server. The plan is pure
 * (shared/hosted/discordChannels.ts), the rows are the chat channels' own (server/hosted/chatChannels.ts); this is the
 * Discord side: reading the server, reacting to a channel made, renamed or deleted there, and carrying a channel the
 * commissioner adds or renames on the site into the server.
 *
 * The sync runs when a server connects, on every fresh gateway session, when a league's channels are first made, and
 * a moment after any channel change in the server. It is idempotent, so the two directions cannot loop: a channel the
 * site made in Discord comes back as an event whose sync finds it already paired.
 */
import { and, eq } from "drizzle-orm";
import { channelSlug } from "../../shared/hosted/chatChannels";
import { mirrorChoices, mirrorSkipReason, pairSkipReason, planChannelPairs, planIsEmpty, DISCORD_TEXT_CHANNEL, type ChannelPairPlan, type PairRules, type ServerChannel } from "../../shared/hosted/discordChannels";
import { hostedDiscordGuilds } from "../../shared/models/hostedDiscord";
import { applyChannelPairs, channelByDiscordId, discordChannelDeleted, onChannelsMade, pairedChannels, pairedInOtherLeagues, setChannelDiscord } from "../hosted/chatChannels";
import type { HostedDb } from "../hosted/core/db";
import { bumpLeague } from "../hosted/leagueReadCache";
import { createGuildChannel, getGuildChannels, getGuildRoles, modifyChannel, thrownMessage } from "./api";
import { guildConnection, guildsReady, noteGuildPost } from "./guild";

export interface ChannelSyncResult { paired: number; renamed: number; created: number; unpaired: number; skipped: ChannelPairPlan["skipped"] }

/**
 * What a pairing in this league's server is checked against (shared/hosted/discordChannels.ts pairSkipReason): the
 * @everyone role's permissions (without them a channel counts as visible, Discord's default), the commissioner's
 * switches from setup.ts (off stays off, a private one switched on mirrors), and the server's channels another league
 * has paired already.
 */
async function pairRules(db: HostedDb, leagueId: string, conn: { guildId: string; channels: unknown }, server: readonly ServerChannel[]): Promise<PairRules> {
  // The @everyone role carries the server's id.
  const everyone = (await getGuildRoles(conn.guildId).catch(() => [])).find((r) => r.id === conn.guildId)?.permissions ?? null;
  const taken = await pairedInOtherLeagues(db, leagueId, server.map((c) => c.id));
  return { everyonePermissions: everyone, ...mirrorChoices(conn.channels as Record<string, string | undefined>), taken };
}

/**
 * Make one league's chat channels match its connected server. Null when there is nothing to do it with: no connected
 * server, or the league's channels were never made (they pair when they are). Throws what Discord refuses; callers log.
 */
export async function syncLeagueChannels(db: HostedDb, leagueId: string): Promise<ChannelSyncResult | null> {
  const conn = await guildConnection(db, leagueId);
  if (!conn || conn.status !== "connected") return null;
  const site = await pairedChannels(db, leagueId);
  if (!site.length) return null;
  const server: ServerChannel[] = await getGuildChannels(conn.guildId);
  const plan = planChannelPairs(site, server, conn.channels as Record<string, string | undefined>, conn.guildId, await pairRules(db, leagueId, conn, server));
  const capped = plan.skipped.filter((s) => s.reason === "cap");
  if (capped.length) console.warn(`[discord-channels] league ${leagueId}: ${capped.length} server channels are past the channel limit and are not mirrored: ${capped.map((s) => `#${s.name}`).join(", ")}`);
  if (planIsEmpty(plan)) return { paired: 0, renamed: 0, created: 0, unpaired: 0, skipped: plan.skipped };
  const out = await applyChannelPairs(db, leagueId, plan);
  bumpLeague(leagueId);
  console.log(`[discord-channels] league ${leagueId}: ${out.paired} paired, ${out.renamed} renamed, ${out.created} new, ${out.unpaired} unpaired`);
  return { ...out, skipped: plan.skipped };
}

// The chat channels' owner cannot import this module (this one reads its rows), so the pairing is handed to it.
onChannelsMade((db, leagueId) => syncLeagueChannels(db, leagueId));

/** Every connected league, synced. A league Discord refuses is logged and skipped. */
export async function syncAllLeagueChannels(db: HostedDb): Promise<{ leagues: number; changed: number }> {
  if (!(await guildsReady(db))) return { leagues: 0, changed: 0 };
  const rows: { leagueId: string }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.status, "connected"));
  let changed = 0;
  for (const row of rows) {
    try { const r = await syncLeagueChannels(db, row.leagueId); if (r && r.paired + r.renamed + r.created + r.unpaired > 0) changed++; }
    catch (e) { console.warn("[discord-channels] sync skipped a league:", row.leagueId, thrownMessage(e)); }
  }
  return { leagues: rows.length, changed };
}

/** For callers on a request path or in the gateway loop: log and move on. */
export function syncChannelsInBackground(db: HostedDb, leagueId: string): void {
  syncLeagueChannels(db, leagueId).catch((e: unknown) => console.warn("[discord-channels] sync failed:", leagueId, thrownMessage(e)));
}

// ── A channel changed in the server (gateway CHANNEL_CREATE / UPDATE / DELETE) ─────────────────────────────────────

/** How long a server's channel changes settle before its league is synced: a reorder sends one event per channel. */
export const CHANNEL_SYNC_DELAY_MS = 2_000;
const pending = new Map<string, ReturnType<typeof setTimeout>>();

async function leaguesOfGuild(db: HostedDb, guildId: string): Promise<string[]> {
  if (!guildId || !(await guildsReady(db))) return [];
  const rows: { leagueId: string }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(and(eq(hostedDiscordGuilds.guildId, guildId), eq(hostedDiscordGuilds.status, "connected")));
  return rows.map((r) => r.leagueId);
}

/**
 * A channel was made, changed or deleted in a server. A delete is handled from the event itself: a talk channel paired
 * with it is archived, and the main channel or a feed only loses its pair (noted on the connection for the main one).
 * A create or an update syncs the server's league after `delayMs`; 0 does it now and waits, for tests.
 */
export async function channelEventIn(db: HostedDb, event: "CHANNEL_CREATE" | "CHANNEL_UPDATE" | "CHANNEL_DELETE", d: { id?: string; guild_id?: string; type?: number } | null | undefined, delayMs: number = CHANNEL_SYNC_DELAY_MS): Promise<void> {
  const guildId = String(d?.guild_id ?? ""), channelId = String(d?.id ?? "");
  if (!guildId || !channelId) return;
  if (event === "CHANNEL_DELETE") {
    const gone = await discordChannelDeleted(db, channelId);
    if (!gone) return;
    bumpLeague(gone.leagueId);
    if (gone.isMain) await noteGuildPost(db, gone.leagueId, false, "The server's chat channel was deleted, so league chat is not mirrored any more. Connect the server again to set it up.");
    console.log(`[discord-channels] #${gone.slug} lost its server channel${gone.archived ? " and was archived" : ""}`);
    return;
  }
  // Threads arrive as their own events; a thread is never a chat channel.
  if (d?.type !== undefined && d.type !== DISCORD_TEXT_CHANNEL && !(await channelByDiscordId(db, channelId))) return;
  for (const leagueId of await leaguesOfGuild(db, guildId)) {
    if (delayMs <= 0) { await syncLeagueChannels(db, leagueId).catch((e: unknown) => console.warn("[discord-channels] sync failed:", leagueId, thrownMessage(e))); continue; }
    const had = pending.get(leagueId);
    if (had) clearTimeout(had);
    pending.set(leagueId, setTimeout(() => { pending.delete(leagueId); syncChannelsInBackground(db, leagueId); }, delayMs));
  }
}

// ── A channel changed on the site (the commissioner's routes) ───────────────────────────────────────────────────────

/**
 * The commissioner added a talk channel: a connected league's server gets a text channel of the same name beside its
 * other league channels, and the two are paired. A server channel of that name with no pair is taken instead of making
 * a twin, when the league may mirror it (pairSkipReason, the sync's own test): one that is age-restricted, switched
 * off or private is never paired into this channel, and no twin is made beside it. A private one the commissioner
 * switched on is left to the sync, which pairs it and makes the channel the commissioners'.
 * Best effort: a refusal is noted on the connection and the channel stays a site-only one.
 */
export async function mirrorChannelAdded(db: HostedDb, leagueId: string, channel: { id: string; slug: string; topic?: string | null }): Promise<{ paired: boolean }> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  if (!conn || conn.status !== "connected") return { paired: false };
  try {
    const server = await getGuildChannels(conn.guildId);
    let target: { id: string } | null = null;
    for (const c of server) {
      if (c.type !== DISCORD_TEXT_CHANNEL || channelSlug(c.name) !== channel.slug || (await channelByDiscordId(db, c.id))) continue;
      const rules = await pairRules(db, leagueId, conn, [c]);
      if (pairSkipReason(c, conn.guildId, rules) !== null) return { paired: false };
      if (mirrorSkipReason(c, conn.guildId, rules.everyonePermissions) === "private") {
        const r = await syncLeagueChannels(db, leagueId);
        return { paired: !!r && r.paired + r.created > 0 };
      }
      target = c;
      break;
    }
    if (!target) {
      const home = conn.channels.chat ?? conn.channels.league;
      const parent = server.find((c) => c.id === home)?.parent_id ?? undefined;
      target = await createGuildChannel(conn.guildId, { name: channel.slug, type: DISCORD_TEXT_CHANNEL, ...(parent ? { parent_id: parent } : {}), ...(channel.topic ? { topic: channel.topic } : {}) });
    }
    await setChannelDiscord(db, channel.id, target.id);
    bumpLeague(leagueId);
    return { paired: true };
  } catch (e) {
    await noteGuildPost(db, leagueId, false, `Discord did not make #${channel.slug}: ${thrownMessage(e)}`);
    return { paired: false };
  }
}

/** The commissioner renamed a channel or changed its topic: its server channel follows. Best effort. */
export async function mirrorChannelChanged(db: HostedDb, leagueId: string, channel: { slug: string; topic?: string | null; discordChannelId?: string | null }): Promise<{ sent: boolean }> {
  if (!channel.discordChannelId) return { sent: false };
  const conn = await guildConnection(db, leagueId).catch(() => null);
  if (!conn || conn.status !== "connected") return { sent: false };
  try { await modifyChannel(channel.discordChannelId, { name: channel.slug, ...(channel.topic ? { topic: channel.topic } : {}) }); return { sent: true }; }
  catch (e) { await noteGuildPost(db, leagueId, false, `Discord did not rename #${channel.slug}: ${thrownMessage(e)}`); return { sent: false }; }
}
