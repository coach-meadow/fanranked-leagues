import { siteName, onNameChange } from "../../league-site/identity";
/**
 * A league's connected Discord server (integration phase 1b, Sep 21 2026).
 * The commissioner links their own Discord first, adds the FanRanked bot to a
 * server they manage, then connects it here: the bot makes a category with
 * league, trades, waivers, draft and chat channels (or the commissioner picks
 * existing ones), creates a webhook in chat for name-and-avatar mirroring, and
 * the row in hosted_discord_guilds (migration 0085, probed) replaces the
 * pasted webhook for that league.
 */
import { eq, and, inArray, sql } from "drizzle-orm";
import { managedTeamsWhere } from "../hosted/teamManagers";
import { hostedDiscordGuilds, userDiscordLinks } from "../../shared/models/hostedDiscord";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "../hosted/core/db";
import { tableExists } from "../hosted/schemaProbe";
import { bumpLeague } from "../hosted/leagueReadCache";
import { commissionerUserIds } from "../../shared/hosted/commissioners";
import { spreadOf } from "../../shared/hosted/jsonRead";
import { encryptToken, decryptToken } from "../crypto";
import { discordConfig, getGuild, getGuildChannels, createGuildChannel, createWebhook, myGuilds, canManageGuild, botInstallUrl, BOT_PERMISSIONS, DiscordApiError, CHANNEL_TEXT, CHANNEL_CATEGORY, addGuildMember, isGuildMember, setMemberNickname, modifyChannel, CHANNEL_VOICE, PERM_VIEW_CHANNEL, getGuildRoles, createRole, addMemberRole, createChannelInvite, deleteInvite, canSeeChannel, modifyRole, thrownMessage, type GuildChannel, type PermissionOverwrite } from "./api";
import { linkForUser, userAccessToken, signState, type DiscordLink } from "./link";
import { planSetupConnect, setupChannelRows, type SetupChoice } from "../../shared/hosted/discordSetup";
import { mirrorSkipReason } from "../../shared/hosted/discordChannels";

/**
 * Text channels the bot posts to. `board` and `rules` joined Sep 25 2026; `injuries`, `trade-block` and the
 * private `commissioner` channel the same evening. Older connections without a channel fall back to #league
 * (or #trades for the trade kinds).
 */
export const CHANNEL_KEYS = ["league", "trades", "waivers", "draft", "chat", "board", "rules", "injuries", "trade-block", "commissioner"] as const;
export type ChannelKey = typeof CHANNEL_KEYS[number];
export let CHANNEL_TOPICS: Record<ChannelKey, string> = {
  league: `League updates from ${siteName()}: matchups, standings, weekly recaps, joins, commissioner notes.`,
  trades: `Trades offered, accepted, up for a vote and completed, posted by ${siteName()}.`,
  waivers: `Waiver runs, claims, adds and drops, posted by ${siteName()}.`,
  draft: `Every pick and clock notice as the draft runs, posted by ${siteName()}. Managers on the clock get a mention.`,
  chat: `League chat. Messages here also show on the ${siteName()} league page.`,
  board: "Board threads and polls from the league page. Vote with the buttons.",
  rules: `The league's rules, posted by ${siteName()} whenever the commissioner changes them.`,
  injuries: `IL moves for rostered players, posted by ${siteName()} as they happen.`,
  "trade-block": `Who is on the block and what each team wants, from the trade block on ${siteName()}.`,
  commissioner: "Commissioners only: trades under review, flags, and anything the league should not see yet.",
}; onNameChange(() => { CHANNEL_TOPICS = {
  league: `League updates from ${siteName()}: matchups, standings, weekly recaps, joins, commissioner notes.`,
  trades: `Trades offered, accepted, up for a vote and completed, posted by ${siteName()}.`,
  waivers: `Waiver runs, claims, adds and drops, posted by ${siteName()}.`,
  draft: `Every pick and clock notice as the draft runs, posted by ${siteName()}. Managers on the clock get a mention.`,
  chat: `League chat. Messages here also show on the ${siteName()} league page.`,
  board: "Board threads and polls from the league page. Vote with the buttons.",
  rules: `The league's rules, posted by ${siteName()} whenever the commissioner changes them.`,
  injuries: `IL moves for rostered players, posted by ${siteName()} as they happen.`,
  "trade-block": `Who is on the block and what each team wants, from the trade block on ${siteName()}.`,
  commissioner: "Commissioners only: trades under review, flags, and anything the league should not see yet.",
}; });
/** The one voice channel: draft night. Tracked under `voice` in the channels map so a reconnect does not make a second one. */
export const VOICE_CHANNEL_NAME = "Draft Room";
export type ChannelSlot = ChannelKey | "voice";
/**
 * The channels map also carries the league's roles (`role:commissioner`), its Discord scheduled events (`event:<key>`)
 * and the newest message read from the chat channel (`seen:chat`), which is where a restart catches up from.
 */
export type ChannelMap = Partial<Record<ChannelSlot, string>> & { invite?: string } & { [k: `role:${string}`]: string | undefined } & { [k: `event:${string}`]: string | undefined } & { [k: `seen:${string}`]: string | undefined }
  /** The commissioner's switches from the Connect a Discord Server flow: a channel left off, a private one turned on. */
  & { [k: `off:${string}`]: string | undefined } & { [k: `on:${string}`]: string | undefined }
  /** A past-messages import's progress, as one string (shared/hosted/discordSetup.ts ImportState). */
  & { import?: string }
  /** When the invite was made; an invite without it is the old one, given out on the public invite page. */
  & { "invite:at"?: string };
/** The map under any key at all: the choices of a connect and the keys an earlier connection kept are named at run time. */
const anyKey = (channels: ChannelMap): Record<string, string | undefined> => channels;
export const SEEN_CHAT = "seen:chat";
export const INVITE_MADE_AT = "invite:at";
/** The league's invite link; null for none, or for the old invite from before Nov 22 2026, which is replaced on its next ask. */
export const inviteUrlOf = (channels: ChannelMap | null | undefined): string | null => (channels?.invite && channels[INVITE_MADE_AT] ? `https://discord.gg/${channels.invite}` : null);
/**
 * The old invite to revoke before a new one is made: until Nov 22 2026 the public invite page gave the
 * league's one permanent invite to anyone with the league's code, so an invite stored without INVITE_MADE_AT is retired.
 */
export const staleInviteOf = (channels: ChannelMap | null | undefined): string | null => (channels?.invite && !channels[INVITE_MADE_AT] ? channels.invite : null);

/**
 * The league's permanent invite, minted on first ask for servers connected before invites existed. An old
 * invite (staleInviteOf) is revoked on Discord and replaced by a new one, with no data script: old rows still work.
 */
export async function ensureInviteUrl(db: HostedDb, leagueId: string): Promise<string | null> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  if (!conn || conn.status !== "connected") return null;
  const have = inviteUrlOf(conn.channels);
  if (have) return have;
  const ch = conn.channels.league ?? conn.channels.chat;
  if (!ch) return null;
  try {
    const stale = staleInviteOf(conn.channels);
    if (stale) await deleteInvite(stale).catch(() => undefined);
    const inv = await createChannelInvite(ch);
    await saveChannelMap(db, leagueId, { ...conn.channels, invite: inv.code, [INVITE_MADE_AT]: new Date().toISOString() });
    return `https://discord.gg/${inv.code}`;
  } catch (e) { console.warn("[discord-guild] invite not made:", thrownMessage(e)); return null; }
}

/**
 * New Invite Link: the league's Discord invite stops working too. It is revoked on Discord and dropped from
 * the map, so the next ask (a seated manager's Discord card) makes a new one.
 */
export async function dropLeagueInvite(db: HostedDb, leagueId: string): Promise<void> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  if (!conn?.channels.invite) return;
  const { invite, [INVITE_MADE_AT]: _at, ...rest } = conn.channels;
  await saveChannelMap(db, leagueId, rest);
  await deleteInvite(invite).catch(() => undefined);
}
export const MANAGERS_ROLE = "Managers";
export const COMMISSIONER_ROLE = "Commissioner";
/**
 * Discord's template link (discord.new/<code>) is the only URL that opens Discord's own Create a Server screen;
 * the template carries a "League" category with every channel above, so a commissioner lands in a finished
 * server and only has to add the app. The env var overrides the built-in code.
 */
export const DEFAULT_GUILD_TEMPLATE = "qUqrAwp7Ru7n"; // Server Settings > Server Template there re-syncs it.
export const guildTemplateUrl = (): string | null => { const c = process.env.DISCORD_GUILD_TEMPLATE || DEFAULT_GUILD_TEMPLATE; return c ? `https://discord.new/${c}` : null; };

export interface GuildConnection { leagueId: string; guildId: string; guildName: string | null; channels: ChannelMap; webhookId: string | null; webhookToken: string | null; roleId: string | null; status: string; lastError: string | null; lastPostAt: Date | null; posts: number; connectedAt: Date }

type GuildRow = typeof hostedDiscordGuilds.$inferSelect;

function fromRow(r: GuildRow): GuildConnection {
  return { leagueId: r.leagueId, guildId: r.guildId, guildName: r.guildName ?? null, channels: (r.channels ?? {}) as ChannelMap, webhookId: r.webhookId ?? null, webhookToken: r.webhookToken ? decryptToken(r.webhookToken) : null, roleId: r.roleId ?? null, status: r.status, lastError: r.lastError ?? null, lastPostAt: r.lastPostAt ?? null, posts: r.posts ?? 0, connectedAt: r.connectedAt };
}

export async function guildsReady(db: HostedDb): Promise<boolean> {
  return !!discordConfig() && (await tableExists(db, "hosted_discord_guilds")) && (await tableExists(db, "hosted_discord_messages"));
}

export async function guildConnection(db: HostedDb, leagueId: string): Promise<GuildConnection | null> {
  if (!(await guildsReady(db))) return null;
  const [row]: GuildRow[] = await db.select().from(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.leagueId, leagueId));
  return row ? fromRow(row) : null;
}

/** The channel a post kind lands in; the trade kinds fall back to #trades, anything else to #league. */
export function channelFor(conn: GuildConnection, key: ChannelKey): string | null {
  return conn.channels[key] ?? (key === "trade-block" || key === "commissioner" ? conn.channels.trades : undefined) ?? conn.channels.league ?? null;
}

/** Managers and Commissioner roles in the server, made once and reused by name. */
/**
 * No colour. A role's colour repaints its members' names, and FanRanked does not change how anyone looks in a
 * league's own server. The two colours it had before are repainted on a connect.
 */
export const MANAGERS_COLOR = 0;
const OLD_MANAGERS_COLORS: readonly number[] = [0x1c3454, 0x43a047];

/**
 * The server's private text channels the app cannot read. A commissioner's own private channel hides itself from
 * the app too until they add the app to it, and Discord refuses an app that tries to add itself; a channel in this
 * set would send FanRanked's lines out and bring nothing back, so it is not offered until the app is in it.
 */
export async function unseenPrivateChannels(server: readonly GuildChannel[], guildId: string, everyonePermissions?: string | null): Promise<Set<string>> {
  const out = new Set<string>();
  for (const row of setupChannelRows(server, guildId, everyonePermissions)) {
    if (row.isPrivate && !row.ageRestricted && !(await canSeeChannel(row.id).catch(() => true))) out.add(row.id);
  }
  return out;
}

export async function ensureLeagueRoles(guildId: string): Promise<{ managers: string | null; commissioner: string | null }> {
  try {
    const roles = await getGuildRoles(guildId);
    const find = (name: string) => roles.find((r) => r.name.toLowerCase() === name.toLowerCase() && !r.managed)?.id ?? null;
    let managers = find(MANAGERS_ROLE), commissioner = find(COMMISSIONER_ROLE);
    // A Managers role still wearing one of FanRanked's old colours (a navy no one could read on Discord's dark theme,
    // then a green) goes back to no colour.
    if (managers && OLD_MANAGERS_COLORS.includes(roles.find((r) => r.id === managers)?.color ?? -1)) await modifyRole(guildId, managers, { color: MANAGERS_COLOR }).catch(() => undefined);
    if (!managers) managers = (await createRole(guildId, { name: MANAGERS_ROLE, mentionable: true, color: MANAGERS_COLOR })).id;
    if (!commissioner) commissioner = (await createRole(guildId, { name: COMMISSIONER_ROLE, mentionable: true, color: 0xc2410c })).id;
    return { managers, commissioner };
  } catch (e) {
    console.warn("[discord-guild] roles not made:", thrownMessage(e));
    return { managers: null, commissioner: null };
  }
}

/** Overwrites for the commissioner channel: hidden from everyone, open to the Commissioner role and the bot. */
export function commissionerOverwrites(guildId: string, commissionerRoleId: string | null, botUserId: string): PermissionOverwrite[] {
  const out: PermissionOverwrite[] = [{ id: guildId, type: 0, deny: PERM_VIEW_CHANNEL }, { id: botUserId, type: 1, allow: PERM_VIEW_CHANNEL }];
  if (commissionerRoleId) out.push({ id: commissionerRoleId, type: 0, allow: PERM_VIEW_CHANNEL });
  return out;
}

export class GuildError extends Error { constructor(public code: "not_ready" | "unlinked" | "not_manager" | "bot_missing" | "discord" | "bad_request", message: string, public extra: Record<string, unknown> | null = null) { super(message); } }

type MemberGuild = { id: string; name: string; owner?: boolean; permissions: string };
/** How long one answer to "which servers is this member in" is shared. */
export const MEMBER_GUILDS_TTL_MS = 10_000;
/** An answer this young counts as asked for just now. */
const FRESH_GUILDS_MS = 1_500;
const memberGuildLists = new Map<string, { at: number; list: Promise<MemberGuild[]> }>();

/**
 * The servers a member is in, as Discord lists them for the member's own token. Discord allows this call about once
 * a second per member, and the screens that load together each ask, so one answer is shared: any answer younger than
 * `maxAgeMs` is handed out again, and calls in flight share theirs. A failed call is never kept. `heldMs` is how old
 * the answer was when it was handed out, 0 for one asked for just now.
 */
async function memberGuilds(userId: string, token: string, maxAgeMs: number = MEMBER_GUILDS_TTL_MS): Promise<{ mine: MemberGuild[]; heldMs: number }> {
  const held = memberGuildLists.get(userId);
  if (held && Date.now() - held.at < maxAgeMs) return { mine: await held.list, heldMs: Date.now() - held.at };
  if (memberGuildLists.size > 500) memberGuildLists.clear();
  const entry = { at: Date.now(), list: myGuilds(token) as Promise<MemberGuild[]> };
  memberGuildLists.set(userId, entry);
  try { return { mine: await entry.list, heldMs: 0 }; }
  catch (e) { if (memberGuildLists.get(userId) === entry) memberGuildLists.delete(userId); throw e; }
}
/** Forget every shared answer (tests). */
export function forgetMemberGuilds(): void { memberGuildLists.clear(); }

/**
 * The server, when the member manages it; else a GuildError the route can show. "discord" when Discord would not list
 * the member's servers, which is never read as a missing permission. "not_manager" only when Discord did answer and this server is not theirs to manage; an
 * answer held for a moment is asked for again first, since the server or the role can be newer than it.
 */
export async function managedGuild(userId: string, token: string, guildId: string): Promise<MemberGuild> {
  const find = async (maxAgeMs: number): Promise<{ g: MemberGuild | undefined; heldMs: number }> => {
    try { const { mine, heldMs } = await memberGuilds(userId, token, maxAgeMs); return { g: mine.find((x) => x.id === guildId), heldMs }; }
    catch { throw new GuildError("discord", "Discord did not list your servers. Try again in a moment."); }
  };
  const manages = (g: MemberGuild | undefined): g is MemberGuild => !!g && canManageGuild(g.permissions);
  let { g, heldMs } = await find(MEMBER_GUILDS_TTL_MS);
  if (!manages(g) && heldMs > FRESH_GUILDS_MS) ({ g, heldMs } = await find(FRESH_GUILDS_MS));
  if (!manages(g)) throw new GuildError("not_manager", "You need Manage Server on that Discord server");
  return g;
}

export interface ConnectableGuild { id: string; name: string; botIn: boolean; installUrl: string; /** The commissioner owns the server (else they manage it). */ owner?: boolean }

/**
 * Servers the commissioner manages, with whether the bot is in each and an install link for the rest.
 * `install` names the league the install is for and where to land afterwards: the link then carries a signed
 * state, Discord returns to /api/discord/callback with the guild id, and the league is connected right there.
 */
export async function connectableGuilds(db: HostedDb, userId: string, install?: { leagueId: string; returnTo: string; /** The flow's own install: Discord returns to the flow, which connects at its last step. */ setup?: boolean }): Promise<{ linked: boolean; guilds: ConnectableGuild[]; templateUrl: string | null }> {
  const cfg = discordConfig();
  if (!cfg || !(await guildsReady(db))) throw new GuildError("not_ready", "Discord is not set up on this site yet");
  const templateUrl = guildTemplateUrl();
  const state = install ? signState({ userId, returnTo: install.returnTo, leagueId: install.leagueId, setup: install.setup }) : undefined;
  const link = await linkForUser(db, userId);
  if (!link) return { linked: false, guilds: [], templateUrl };
  const token = await userAccessToken(db, userId);
  if (!token) return { linked: false, guilds: [], templateUrl };
  let mine: MemberGuild[] = [];
  // Asked fresh: a server made a moment ago has to be in the list the commissioner picks from.
  try { mine = (await memberGuilds(userId, token, FRESH_GUILDS_MS)).mine; } catch (e) { throw new GuildError("discord", `Discord did not list your servers: ${thrownMessage(e)}`); }
  const manageable = mine.filter((g) => canManageGuild(g.permissions)).slice(0, 50);
  const guilds: ConnectableGuild[] = [];
  for (const g of manageable) {
    let botIn = false;
    try { await getGuild(g.id); botIn = true; } catch (e) { botIn = false; }
    guilds.push({ id: g.id, name: g.name, botIn, installUrl: botInstallUrl(cfg, BOT_PERMISSIONS, g.id, state), owner: !!g.owner });
  }
  return { linked: true, guilds, templateUrl };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90) || "league";

export interface ChannelPlan { categoryId: string | null; /** The category takes the league's name (a template's "League" category). */ rename: boolean; reuse: Partial<Record<ChannelSlot, string>>; make: ChannelKey[]; makeVoice: boolean }

/**
 * Plan the channels. Reuse, in order: channels under a category already named after the league; else the
 * category holding the most of our channel names (a server made from our template, or one a commissioner
 * set up by hand), which then takes the league's name; then make whatever is missing. Pure, for tests.
 */
export function planChannels(existing: GuildChannel[], categoryName: string): ChannelPlan {
  const isOurs = (c: GuildChannel) => c.type === CHANNEL_TEXT && (CHANNEL_KEYS as readonly string[]).includes(c.name.toLowerCase());
  const under = (catId: string) => existing.filter((c) => c.parent_id === catId);
  let cat = existing.find((c) => c.type === CHANNEL_CATEGORY && c.name.toLowerCase() === categoryName.toLowerCase()) ?? null;
  let rename = false;
  if (!cat) {
    const scored = existing.filter((c) => c.type === CHANNEL_CATEGORY).map((c) => ({ c, n: under(c.id).filter(isOurs).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
    if (scored.length) { cat = scored[0].c; rename = true; }
  }
  const reuse: Partial<Record<ChannelSlot, string>> = {};
  if (cat) {
    for (const c of under(cat.id)) {
      if (isOurs(c)) reuse[c.name.toLowerCase() as ChannelKey] = c.id;
      else if (c.type === CHANNEL_VOICE && c.name.toLowerCase() === VOICE_CHANNEL_NAME.toLowerCase()) reuse.voice = c.id;
    }
  }
  return { categoryId: cat?.id ?? null, rename, reuse, make: CHANNEL_KEYS.filter((k) => !reuse[k]), makeVoice: !reuse.voice };
}

/**
 * `mode` "setup" is the Connect a Discord Server flow: `setup` holds the commissioner's choice for each of the server's
 * channels, and only the channels the server has none of are made (shared/hosted/discordSetup.ts planSetupConnect).
 */
export interface ConnectInput { guildId: string; mode: "create" | "pick" | "setup"; channels?: ChannelMap; setup?: readonly SetupChoice[] }

export async function connectGuild(db: HostedDb, league: { id: string; name: string }, userId: string, input: ConnectInput): Promise<GuildConnection> {
  const cfg = discordConfig();
  if (!cfg || !(await guildsReady(db))) throw new GuildError("not_ready", "Discord is not set up on this site yet");
  if (!/^\d{5,32}$/.test(String(input.guildId ?? ""))) throw new GuildError("bad_request", "Pick a server");
  const token = await userAccessToken(db, userId);
  if (!token) throw new GuildError("unlinked", "Connect your own Discord account first");
  const g = await managedGuild(userId, token, input.guildId);
  let guildName = g.name;
  try { guildName = (await getGuild(input.guildId)).name; }
  catch { throw new GuildError("bot_missing", "Add the site's Discord app to that server first", { installUrl: botInstallUrl(cfg, BOT_PERMISSIONS, input.guildId) }); }

  let channels: ChannelMap = {};
  // Roles first: the private commissioner channel is cut to the Commissioner role.
  const roles = await ensureLeagueRoles(input.guildId);
  if (roles.commissioner) channels["role:commissioner"] = roles.commissioner;
  try {
    const existing = await getGuildChannels(input.guildId);
    if (input.mode === "pick") {
      // Only a text channel the whole server can see: never an age-restricted one, and never a
      // private one, which mirrors only when the commissioner switches it on in the Connect a Discord Server flow, and
      // then into a channel only commissioners see. A channel another league has paired is refused by the pairing itself.
      const everyone = (await getGuildRoles(input.guildId).catch(() => [])).find((r) => r.id === input.guildId)?.permissions ?? null;
      const ids = new Set(existing.filter((c) => c.type === CHANNEL_TEXT && mirrorSkipReason(c, input.guildId, everyone) === null).map((c) => c.id));
      for (const k of CHANNEL_KEYS) { const id = input.channels?.[k]; if (id && ids.has(String(id))) channels[k] = String(id); }
      if (!channels.league) throw new GuildError("bad_request", "Pick at least the league channel");
    } else if (input.mode === "setup") {
      // The server keeps its own channels: each takes the job the commissioner gave it, and FanRanked makes only the
      // ones no channel does, under a category named after the league.
      const everyone = (await getGuildRoles(input.guildId).catch(() => [])).find((r) => r.id === input.guildId)?.permissions ?? null;
      const plan = planSetupConnect(existing, input.setup ?? [], input.guildId, everyone, await unseenPrivateChannels(existing, input.guildId, everyone));
      if (plan.problem) throw new GuildError("bad_request", plan.problem);
      for (const [k, id] of Object.entries(plan.keys)) anyKey(channels)[k] = id;
      for (const id of plan.off) channels[`off:${id}`] = "1";
      for (const id of plan.on) channels[`on:${id}`] = "1";
      if (plan.make.length) {
        const categoryName = league.name.slice(0, 100);
        const cat = existing.find((c) => c.type === CHANNEL_CATEGORY && c.name.toLowerCase() === categoryName.toLowerCase()) ?? (await createGuildChannel(input.guildId, { name: categoryName, type: CHANNEL_CATEGORY }));
        for (const m of plan.make) {
          const topic = CHANNEL_TOPICS[m.key as ChannelKey];
          anyKey(channels)[m.key] = (await createGuildChannel(input.guildId, { name: m.name, type: CHANNEL_TEXT, parent_id: cat.id, ...(topic ? { topic } : {}), ...(m.private ? { permission_overwrites: commissionerOverwrites(input.guildId, roles.commissioner, cfg.clientId) } : {}) })).id;
        }
      }
    } else {
      const categoryName = league.name.slice(0, 100);
      const plan = planChannels(existing, categoryName);
      channels = { ...channels, ...plan.reuse }; // keep the role ids already in the map (a Sep 26 live check found them dropped here)
      let parentId = plan.categoryId;
      if (!parentId) parentId = (await createGuildChannel(input.guildId, { name: categoryName, type: CHANNEL_CATEGORY })).id;
      else if (plan.rename) await modifyChannel(parentId, { name: categoryName }).catch(() => undefined);
      for (const k of plan.make) channels[k] = (await createGuildChannel(input.guildId, { name: k, type: CHANNEL_TEXT, parent_id: parentId, topic: CHANNEL_TOPICS[k], ...(k === "commissioner" ? { permission_overwrites: commissionerOverwrites(input.guildId, roles.commissioner, cfg.clientId) } : {}) })).id;
      if (plan.makeVoice) channels.voice = (await createGuildChannel(input.guildId, { name: VOICE_CHANNEL_NAME, type: CHANNEL_VOICE, parent_id: parentId })).id;
    }
  } catch (e) {
    if (e instanceof GuildError) throw e;
    throw new GuildError("discord", e instanceof DiscordApiError && e.status === 403 ? "The app is missing Manage Channels on that server. Re-add it with the link and try again." : `Discord did not make the channels: ${thrownMessage(e)}`);
  }

  // A permanent invite into #league: the invite page and the welcome sheet show it, so a manager
  // who has not linked Discord can still walk in. Reuses the last one when the same server reconnects.
  const invChannel = channels.league ?? channels.chat;
  if (invChannel) {
    const priorChannels = (await guildConnection(db, league.id).catch(() => null))?.channels;
    // The old undated invite is retired, never reused.
    const stale = staleInviteOf(priorChannels);
    if (stale) await deleteInvite(stale).catch(() => undefined);
    if (inviteUrlOf(priorChannels)) { channels.invite = priorChannels!.invite; channels[INVITE_MADE_AT] = priorChannels![INVITE_MADE_AT]; }
    else {
      channels.invite = await createChannelInvite(invChannel).then((i) => i.code).catch(() => undefined);
      if (channels.invite) channels[INVITE_MADE_AT] = new Date().toISOString();
    }
  }
  let webhook: { id: string; token: string } | null = null;
  const chatId = channels.chat ?? channels.league;
  if (chatId) { try { webhook = await createWebhook(chatId, `${siteName()}`); } catch { webhook = null; } }

  // A reconnect keeps the event ids the last connection made, so the sync edits them instead of making twins.
  const prior = await guildConnection(db, league.id).catch(() => null);
  // The read mark stays too, but only while chat is still the same channel: a new channel starts from its own newest message.
  // An import in progress keeps its place as well. The commissioner's switches (`off:`, `on:`) are kept by a connect that
  // did not set them again (the old modes), and replaced by one that did.
  const keeps = (k: string): boolean => k.startsWith("event:") || k === "import" || (k === SEEN_CHAT && prior!.channels.chat === channels.chat) || (input.mode !== "setup" && (k.startsWith("off:") || k.startsWith("on:")));
  if (prior && prior.guildId === input.guildId) for (const [k, v] of Object.entries(prior.channels)) if (keeps(k) && v && !anyKey(channels)[k]) anyKey(channels)[k] = v;
  const values = {
    leagueId: league.id, guildId: input.guildId, guildName: String(guildName).slice(0, 120), channels, roleId: roles.managers, webhookId: webhook?.id ?? null, webhookToken: webhook ? encryptToken(webhook.token) : null,
    connectedBy: userId, connectedAt: new Date(), status: "connected", lastError: null, updatedAt: new Date(),
  };
  await db.insert(hostedDiscordGuilds).values(values).onConflictDoUpdate({ target: hostedDiscordGuilds.leagueId, set: values });
  // The connected league posts through the bot; the toggles in settings.discord still apply and default on.
  await db.update(hostedLeagues).set({ settings: (await currentSettings(db, league.id)), updatedAt: new Date() }).where(eq(hostedLeagues.id, league.id)).catch(() => {});
  bumpLeague(league.id); // the OAuth callback (/api/discord) connects outside the hosted write bump
  return (await guildConnection(db, league.id))!;
}

async function currentSettings(db: HostedDb, leagueId: string): Promise<Record<string, unknown>> {
  const [l]: { settings: unknown }[] = await db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  const s = spreadOf(l?.settings);
  return { ...s, discord: { ...spreadOf(s.discord), enabled: true } };
}

export async function disconnectGuild(db: HostedDb, leagueId: string): Promise<void> {
  if (!(await guildsReady(db))) return;
  await db.delete(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.leagueId, leagueId));
}

/** Delivery bookkeeping: a post landed, or the bot lost the server or a channel. */
export async function noteGuildPost(db: HostedDb, leagueId: string, ok: boolean, error?: string): Promise<void> {
  const set = ok ? { posts: (await postsOf(db, leagueId)) + 1, lastPostAt: new Date(), lastError: null, updatedAt: new Date() } : { lastError: (error ?? "Discord did not take the post").slice(0, 500), updatedAt: new Date() };
  await db.update(hostedDiscordGuilds).set(set).where(eq(hostedDiscordGuilds.leagueId, leagueId)).catch(() => {});
}

async function postsOf(db: HostedDb, leagueId: string): Promise<number> {
  const [r]: { posts: number }[] = await db.select({ posts: hostedDiscordGuilds.posts }).from(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.leagueId, leagueId));
  return r?.posts ?? 0;
}

/** The connection's own webhook was deleted in Discord: later chat lines make a new one or go through the bot. */
export async function forgetGuildWebhook(db: HostedDb, leagueId: string): Promise<void> {
  await db.update(hostedDiscordGuilds).set({ webhookId: null, webhookToken: null, updatedAt: new Date() }).where(eq(hostedDiscordGuilds.leagueId, leagueId));
}

export async function markGuildGone(db: HostedDb, leagueId: string, why: string): Promise<void> {
  await db.update(hostedDiscordGuilds).set({ status: "disconnected", lastError: why.slice(0, 500), updatedAt: new Date() }).where(eq(hostedDiscordGuilds.leagueId, leagueId)).catch(() => {});
}

/** What the settings panel sees. */
export function guildView(conn: GuildConnection | null) {
  if (!conn) return null;
  return { guildId: conn.guildId, guildName: conn.guildName, channels: conn.channels, status: conn.status, lastError: conn.lastError, lastPostAt: conn.lastPostAt, posts: conn.posts, connectedAt: conn.connectedAt, hasWebhook: !!conn.webhookId, url: guildUrl(conn), inviteUrl: inviteUrlOf(conn.channels) };
}

// Discord is per league. A member's account link is one thing (one Discord per
// FanRanked account); their place in a league's server is another. The site shows
// the link only where a server is connected, and the bot seats linked managers in
// that server under their team name, so the server links back to the manager.

/** The link into a server: the league channel if we know it, else the server itself. */
export function guildUrl(conn: Pick<GuildConnection, "guildId" | "channels">): string {
  const ch = conn.channels.league ?? conn.channels.chat ?? null;
  return `https://discord.com/channels/${conn.guildId}${ch ? `/${ch}` : ""}`;
}

export interface MemberServerStatus {
  /** The league's connected server, or null when the commissioner has not connected one. */
  server: { guildId: string; guildName: string | null; url: string; status: string; inviteUrl: string | null } | null;
  /** The member's own Discord account link, if any. */
  link: { username: string; globalName: string | null; avatarUrl: string | null; dmClosed: boolean } | null;
  /** Whether the linked account is in the league's server; null when it cannot be known (no server, no link, or Discord did not answer). */
  inServer: boolean | null;
}

const memberCache = new Map<string, { at: number; value: boolean }>();
const MEMBER_TTL_MS = 60_000;

async function inServerCached(guildId: string, discordUserId: string): Promise<boolean | null> {
  const key = `${guildId}:${discordUserId}`;
  const hit = memberCache.get(key);
  if (hit && Date.now() - hit.at < MEMBER_TTL_MS) return hit.value;
  try {
    const value = await isGuildMember(guildId, discordUserId);
    memberCache.set(key, { at: Date.now(), value });
    return value;
  } catch { return null; }
}

/** What the team page shows a member about this league's Discord. */
export async function memberServerStatus(db: HostedDb, leagueId: string, userId: string, opts: { invite?: boolean } = {}): Promise<MemberServerStatus> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const link = await linkForUser(db, userId).catch(() => null);
  // A reader without a seat (a public league's visitor) gets no invite, and none is made for them.
  const invite = opts.invite !== false;
  const server = conn ? { guildId: conn.guildId, guildName: conn.guildName, url: guildUrl(conn), status: conn.status, inviteUrl: !invite ? null : inviteUrlOf(conn.channels) ?? (conn.status === "connected" ? await ensureInviteUrl(db, leagueId) : null) } : null;
  const inServer = conn && link && conn.status === "connected" ? await inServerCached(conn.guildId, link.discordUserId) : null;
  return { server, link: link ? { username: link.username, globalName: link.globalName, avatarUrl: link.avatarUrl, dmClosed: !!link.dmClosedAt } : null, inServer };
}

/**
 * One key of the channels map, written by itself (null takes it out), so a slow writer never undoes what another
 * saved in the meantime: a past-messages import saves its progress this way while events and read marks move.
 */
export async function saveChannelKey(db: HostedDb, leagueId: string, key: string, value: string | null): Promise<void> {
  if (value == null) await db.execute(sql`update hosted_discord_guilds set channels = channels - ${key}::text where league_id = ${leagueId}::uuid`);
  else await db.execute(sql`update hosted_discord_guilds set channels = jsonb_set(channels, array[${key}]::text[], to_jsonb(${value}::text), true) where league_id = ${leagueId}::uuid`);
}

/** Persist a change to the channels map (event ids, role ids). */
export async function saveChannelMap(db: HostedDb, leagueId: string, channels: ChannelMap): Promise<void> {
  // A past-messages import keeps its progress under `import` and writes it by itself (saveChannelKey), far more often
  // than anything saves the whole map: whatever is stored there now stays, whatever this caller read earlier.
  const { import: _progress, ...rest } = channels as Record<string, unknown>;
  await db.execute(sql`update hosted_discord_guilds set channels = ${JSON.stringify(rest)}::jsonb || (case when jsonb_exists(channels, 'import') then jsonb_build_object('import', channels->'import') else '{}'::jsonb end), updated_at = now() where league_id = ${leagueId}::uuid`).catch(() => {});
}

/**
 * The newest Discord message read from the league's chat channel. Written as one key, not the whole map, so it never
 * undoes an event or role id another writer saved in the meantime; it only ever moves forward.
 */
export async function saveSeenChat(db: HostedDb, leagueId: string, messageId: string): Promise<void> {
  if (!/^\d{1,32}$/.test(messageId)) return;
  await db.execute(sql`update hosted_discord_guilds set channels = jsonb_set(channels, array[${SEEN_CHAT}]::text[], to_jsonb(${messageId}::text), true)
    where league_id = ${leagueId}::uuid and coalesce((channels->>${SEEN_CHAT})::numeric, 0) < ${messageId}::numeric`).catch((e: unknown) => console.warn("[discord-guild] read mark not saved:", thrownMessage(e)));
}

/**
 * Seat a linked member in a league's server with the Managers role (and Commissioner when they run the league). A
 * member FanRanked adds joins under their team name; one who was in the server already keeps the name they have there
 *. Throws a GuildError the route can show.
 */
export async function joinLeagueServer(db: HostedDb, leagueId: string, userId: string, teamName: string | null, isCommissioner = false): Promise<{ joined: boolean; already: boolean }> {
  const conn = await guildConnection(db, leagueId);
  if (!conn || conn.status !== "connected") throw new GuildError("not_ready", "This league has no Discord server connected yet");
  const link = await linkForUser(db, userId);
  if (!link) throw new GuildError("unlinked", "Connect your Discord account first");
  const token = await userAccessToken(db, userId);
  if (!token) throw new GuildError("unlinked", "Your Discord link has lapsed. Disconnect and connect it again.");
  let already = false;
  const roles = [conn.roleId, isCommissioner ? conn.channels["role:commissioner"] : null].filter((r): r is string => !!r);
  try {
    const r = await addGuildMember(conn.guildId, link.discordUserId, token, roles);
    already = r == null; // 204 No Content: they were in the server already.
  } catch (e) {
    if (e instanceof DiscordApiError && e.status === 403) throw new GuildError("discord", "The site's Discord app on that server is missing Create Invite. Ask the commissioner to re-add it from Settings > Messages > Discord, then try again.");
    if (e instanceof DiscordApiError && (e.code === 50025 || e.status === 401)) throw new GuildError("unlinked", "Discord needs a fresh permission to add you. Disconnect Discord and connect it again.");
    throw new GuildError("discord", `Discord did not add you: ${thrownMessage(e)}`);
  }
  memberCache.set(`${conn.guildId}:${link.discordUserId}`, { at: Date.now(), value: true });
  if (teamName && !already) await setMemberNickname(conn.guildId, link.discordUserId, teamName).catch(() => undefined);
  // Roles ride along on a fresh join; a member who was already in the server gets them one by one.
  if (already) for (const r of roles) await addMemberRole(conn.guildId, link.discordUserId, r).catch(() => undefined);
  return { joined: !already, already };
}

async function commissionerIds(db: HostedDb, leagueId: string): Promise<Set<string>> {
  const [l]: { commissionerUserId: string | null; settings: unknown }[] = await db.select({ commissionerUserId: hostedLeagues.commissionerUserId, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return new Set<string>(l ? commissionerUserIds(l) : []);
}

/** After an account link: seat the member in every connected server of a league they are in. Best effort; returns how many. */
export async function joinConnectedLeagues(db: HostedDb, userId: string): Promise<number> {
  if (!(await guildsReady(db))) return 0;
  const seats: { leagueId: string; name: string }[] = await db.select({ leagueId: hostedFranchises.leagueId, name: hostedFranchises.name }).from(hostedFranchises).where(await managedTeamsWhere(db, userId));
  const ids = [...new Set<string>(seats.map((s) => s.leagueId))];
  if (!ids.length) return 0;
  const conns: { leagueId: string }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(and(inArray(hostedDiscordGuilds.leagueId, ids), eq(hostedDiscordGuilds.status, "connected")));
  let n = 0;
  for (const c of conns) {
    const seat = seats.find((s) => s.leagueId === c.leagueId);
    const commish = (await commissionerIds(db, c.leagueId)).has(userId);
    try { await joinLeagueServer(db, c.leagueId, userId, seat?.name ?? null, commish); n++; }
    catch (e) { console.warn("[discord-guild] auto-join failed:", c.leagueId, thrownMessage(e)); }
  }
  return n;
}

/**
 * A Discord account leaves its FanRanked link: the member unlinks it, or links another Discord account. The league roles come off it now, in the connected server of every league the member runs a team in or
 * commissions, while its id is still known: every later removal (unseatMember, setCommissionerRole) finds the account
 * through the link, so an account that had left it kept the Managers and Commissioner roles for good. Best effort;
 * returns how many servers it was taken out of.
 */
export async function leaveConnectedLeagues(db: HostedDb, userId: string, discordUserId: string): Promise<number> {
  if (!discordUserId || !(await guildsReady(db))) return 0;
  const seats: { leagueId: string }[] = await db.select({ leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(await managedTeamsWhere(db, userId));
  const seated = new Set(seats.map((s) => s.leagueId));
  const conns: { leagueId: string; commissionerUserId: string | null; commissioners: unknown }[] = await db
    .select({ leagueId: hostedDiscordGuilds.leagueId, commissionerUserId: hostedLeagues.commissionerUserId, commissioners: sql`${hostedLeagues.settings} -> 'commissioners'` })
    .from(hostedDiscordGuilds).innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedDiscordGuilds.leagueId)).where(eq(hostedDiscordGuilds.status, "connected"));
  let n = 0;
  for (const c of conns) {
    if (!seated.has(c.leagueId) && !commissionerUserIds({ commissionerUserId: c.commissionerUserId, settings: { commissioners: c.commissioners } }).includes(userId)) continue;
    const conn = await guildConnection(db, c.leagueId).catch(() => null);
    if (!conn || conn.status !== "connected") continue;
    await takeLeagueRoles(conn, discordUserId);
    n++;
  }
  return n;
}

/** After a server connects: seat every manager who already linked their Discord. Best effort; returns how many. */
export async function joinLinkedMembers(db: HostedDb, leagueId: string, franchises: { userId: string | null; name: string }[]): Promise<number> {
  let n = 0;
  const commish = await commissionerIds(db, leagueId);
  for (const f of franchises) {
    if (!f.userId) continue;
    const link: DiscordLink | null = await linkForUser(db, f.userId).catch(() => null);
    if (!link) continue;
    try { await joinLeagueServer(db, leagueId, f.userId, f.name, commish.has(f.userId)); n++; }
    catch (e) { console.warn("[discord-guild] seat failed:", leagueId, f.name, thrownMessage(e)); }
  }
  return n;
}

/** After a server connects: managers with no Discord link get one email (and push) saying the league is on Discord. Once per league per manager. */
export async function nudgeUnlinkedMembers(db: HostedDb, leagueId: string, franchises: { userId: string | null; name: string }[]): Promise<number> {
  const { hostedNotifications } = await import("../../shared/models/hostedLeagues");
  const { leagueNumberOf } = await import("../hosted/fun/leagueNumber");
  const [league]: { id: string; name: string; settings: unknown }[] = await db.select({ id: hostedLeagues.id, name: hostedLeagues.name, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  const conn = await guildConnection(db, leagueId);
  if (!league || !conn) return 0;
  const userIds = [...new Set(franchises.map((f) => f.userId).filter(Boolean) as string[])];
  if (!userIds.length) return 0;
  const linked = new Set<string>((await db.select({ userId: userDiscordLinks.userId }).from(userDiscordLinks).where(inArray(userDiscordLinks.userId, userIds)) as { userId: string }[]).map((r) => r.userId));
  const already = new Set<string>((await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "discord_connect"))) as { userId: string }[]).map((r) => r.userId));
  const url = `/leagues/fun/${leagueNumberOf(league) ?? league.id}?tab=team`;
  let n = 0;
  for (const u of userIds) {
    if (linked.has(u) || already.has(u)) continue;
    await db.insert(hostedNotifications).values({ userId: u, leagueId, draftId: null, type: "discord_connect", payload: { leagueName: league.name, guildName: conn.guildName, url }, scheduledAt: new Date() });
    n++;
  }
  return n;
}

/** For the commissioner's members list: each seated manager's Discord state. */
export async function memberDiscordStates(db: HostedDb, leagueId: string, franchises: { id: string; userId: string | null }[]): Promise<{ franchiseId: string; linked: boolean; inServer: boolean | null }[]> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const out: { franchiseId: string; linked: boolean; inServer: boolean | null }[] = [];
  for (const f of franchises) {
    if (!f.userId) continue;
    const link = await linkForUser(db, f.userId).catch(() => null);
    const inServer = link && conn && conn.status === "connected" ? await inServerCached(conn.guildId, link.discordUserId) : null;
    out.push({ franchiseId: f.id, linked: !!link, inServer });
  }
  return out;
}

/** The league's Managers and Commissioner roles off one Discord account in its server. Best effort. */
async function takeLeagueRoles(conn: GuildConnection, discordUserId: string): Promise<void> {
  const { removeMemberRole } = await import("./api");
  for (const r of [conn.roleId, conn.channels["role:commissioner"]]) if (r) await removeMemberRole(conn.guildId, discordUserId, r).catch(() => undefined);
}

/** A manager left the league: take back the roles and the team-name nickname. Best effort. */
export async function unseatMember(db: HostedDb, leagueId: string, userId: string): Promise<void> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const link = await linkForUser(db, userId).catch(() => null);
  if (!conn || conn.status !== "connected" || !link) return;
  const { clearMemberNickname } = await import("./api");
  await takeLeagueRoles(conn, link.discordUserId);
  await clearMemberNickname(conn.guildId, link.discordUserId).catch(() => undefined);
}

/** Commissioner role on or off for a member, when the league's commissioners change. Best effort. */
export async function setCommissionerRole(db: HostedDb, leagueId: string, userId: string, on: boolean): Promise<void> {
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const link = await linkForUser(db, userId).catch(() => null);
  const role = conn?.channels["role:commissioner"];
  if (!conn || conn.status !== "connected" || !link || !role) return;
  const { removeMemberRole } = await import("./api");
  if (on) await addMemberRole(conn.guildId, link.discordUserId, role).catch(() => undefined);
  else await removeMemberRole(conn.guildId, link.discordUserId, role).catch(() => undefined);
}
