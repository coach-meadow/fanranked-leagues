import { siteAddress } from "../../league-site/identity";
/**
 * Discord REST client (integration phase 1, Sep 21 2026). Plain fetch against
 * discord.com/api/v10 with the bot token, one retry on 429 honoring
 * retry_after, and a fake fetch seam for tests. No gateway here; phase 2 adds
 * the websocket. Everything is off until DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET
 * and DISCORD_BOT_TOKEN are set, and callers check `discordConfig()` first.
 */

import { fetchWithTimeout } from "../lib/http";
import { fieldAt } from "../../shared/hosted/jsonRead";

export const DISCORD_API = "https://discord.com/api/v10";
const TIMEOUT_MS = 8_000;

export interface DiscordConfig { clientId: string; clientSecret: string; botToken: string; publicKey: string | null; siteUrl: string }

export function discordConfig(env: NodeJS.ProcessEnv = process.env): DiscordConfig | null {
  const clientId = env.DISCORD_CLIENT_ID, clientSecret = env.DISCORD_CLIENT_SECRET, botToken = env.DISCORD_BOT_TOKEN;
  if (!clientId || !clientSecret || !botToken) return null;
  return { clientId, clientSecret, botToken, publicKey: env.DISCORD_PUBLIC_KEY || null, siteUrl: (env.PUBLIC_SITE_URL || `${siteAddress()}`).replace(/\/$/, "") };
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; text(): Promise<string>; headers?: { get(name: string): string | null } }>;
// Every call already carries its own abort signal (opts.timeoutMs); the
// helper's 60 s deadline is only a backstop above it.
const realFetch: FetchLike = (u, i) => fetchWithTimeout(u, { ...i, timeoutMs: 60_000 });
let fetchImpl: FetchLike = realFetch;
/** Tests inject a fake; null restores the real one. */
export function setDiscordApiFetch(f: FetchLike | null) { fetchImpl = f ?? realFetch; }

/** What a caught value says of itself, `e?.message ?? e`: an Error's message, else the value thrown. For a log line or a sentence. */
export const thrownMessage = (e: unknown): unknown => fieldAt(e, "message") ?? e;
/** The same as text, `e?.message ?? String(e)`, for a reason that is stored or sent back. */
export const thrownText = (e: unknown): string => (fieldAt(e, "message") as string | undefined) ?? String(e);

export class DiscordApiError extends Error {
  constructor(public status: number, public code: number | null, message: string, public body: unknown = null) { super(message); }
  /** The bot lost the server, the channel, or the member closed DMs: the caller should mark the link or league and stop. */
  get gone(): boolean { return this.status === 404 || this.status === 403 || this.status === 401; }
}

export interface RequestOpts { auth?: "bot" | { bearer: string } | "none"; timeoutMs?: number; body?: unknown; query?: Record<string, string | number | boolean | undefined> }

/** One REST call. Throws DiscordApiError on a non-2xx after the 429 retry. */
export async function discordRequest<T = unknown>(method: string, path: string, opts: RequestOpts = {}, cfg: DiscordConfig | null = discordConfig()): Promise<T> {
  const url = new URL(`${DISCORD_API}${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { "user-agent": `LeagueSite (${siteAddress()}, 1.0)` };
  const auth = opts.auth ?? "bot";
  if (auth === "bot") {
    if (!cfg) throw new DiscordApiError(0, null, "Discord is not configured");
    headers.authorization = `Bot ${cfg.botToken}`;
  } else if (auth !== "none") headers.authorization = `Bearer ${auth.bearer}`;
  let body: string | undefined;
  if (opts.body instanceof URLSearchParams) { headers["content-type"] = "application/x-www-form-urlencoded"; body = opts.body.toString(); }
  else if (opts.body !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(opts.body); }
  for (let attempt = 0; attempt < 2; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? TIMEOUT_MS);
    try {
      const r = await fetchImpl(url.toString(), { method, headers, body, signal: ac.signal });
      const text = await r.text();
      const json = text ? safeJson(text) : null;
      if (r.ok) return json as T;
      if (r.status === 429 && attempt === 0) {
        const wait = Math.min(5000, Math.max(250, Number(fieldAt(json, "retry_after") ?? r.headers?.get?.("retry-after") ?? 1) * 1000));
        await new Promise((res) => setTimeout(res, wait));
        continue;
      }
      const code = fieldAt(json, "code");
      throw new DiscordApiError(r.status, typeof code === "number" ? code : null, (fieldAt(json, "message") as string | undefined) ?? `Discord answered ${r.status}`, json);
    } catch (e) {
      if (e instanceof DiscordApiError) throw e;
      throw new DiscordApiError(0, null, fieldAt(e, "name") === "AbortError" ? "Discord did not answer in time" : `Could not reach Discord: ${thrownMessage(e)}`);
    } finally { clearTimeout(timer); }
  }
  throw new DiscordApiError(429, null, "Discord rate limit");
}

function safeJson(t: string): unknown { try { return JSON.parse(t); } catch { return null; } }

// ── OAuth2 ───────────────────────────────────────────────────────────────────

export interface TokenSet { access_token: string; refresh_token?: string; expires_in: number; scope: string; token_type: string }
export interface DiscordUser { id: string; username: string; global_name?: string | null; avatar?: string | null }

export function oauthRedirectUri(cfg: Pick<DiscordConfig, "siteUrl">): string { return `${cfg.siteUrl}/api/discord/callback`; }

/** Where the browser goes to link an account. `state` is the signed blob from link.ts. */
export function oauthAuthorizeUrl(cfg: DiscordConfig, state: string, scopes: string[]): string {
  const u = new URL("https://discord.com/oauth2/authorize");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", oauthRedirectUri(cfg));
  u.searchParams.set("scope", scopes.join(" "));
  u.searchParams.set("state", state);
  u.searchParams.set("prompt", "consent");
  return u.toString();
}

export function exchangeCode(cfg: DiscordConfig, code: string): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "authorization_code", code, redirect_uri: oauthRedirectUri(cfg) });
  return discordRequest<TokenSet>("POST", "/oauth2/token", { auth: "none", body }, cfg);
}

/** An Activity's authorize() code is exchanged without a redirect_uri (Embedded App SDK flow). */
export function exchangeActivityCode(cfg: DiscordConfig, code: string): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "authorization_code", code });
  return discordRequest<TokenSet>("POST", "/oauth2/token", { auth: "none", body }, cfg);
}

export function refreshAccessToken(cfg: DiscordConfig, refreshToken: string): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token", refresh_token: refreshToken });
  return discordRequest<TokenSet>("POST", "/oauth2/token", { auth: "none", body }, cfg);
}

/** Discord drops the grant behind this token, the member's link to FanRanked with it. */
export function revokeToken(cfg: DiscordConfig, token: string): Promise<unknown> {
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, token });
  return discordRequest("POST", "/oauth2/token/revoke", { auth: "none", body }, cfg);
}

export function fetchMe(bearer: string): Promise<DiscordUser> {
  return discordRequest<DiscordUser>("GET", "/users/@me", { auth: { bearer } }, null);
}

/**
 * Bot install link for a server the commissioner runs. `permissions` is the integer bitfield as a string.
 * With `state` Discord comes back to our OAuth callback with `guild_id`, so the league is
 * connected on the way back instead of the commissioner returning to press Connect by hand.
 */
export function botInstallUrl(cfg: DiscordConfig, permissions: string, guildId?: string, state?: string): string {
  const u = new URL("https://discord.com/oauth2/authorize");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("scope", "bot applications.commands");
  u.searchParams.set("permissions", permissions);
  if (guildId) u.searchParams.set("guild_id", guildId);
  if (state) {
    u.searchParams.set("response_type", "code");
    u.searchParams.set("redirect_uri", oauthRedirectUri(cfg));
    u.searchParams.set("state", state);
  }
  return u.toString();
}

/**
 * Create Instant Invite, Manage Channels, Add Reactions, View Channel, Send Messages, Manage Messages, Embed Links, Attach Files,
 * Read Message History, Manage Nicknames, Manage Roles, Manage Webhooks, Create Public Threads, Send Messages in Threads.
 * Add Reactions carries a site reaction into the server; Manage Messages lets a takedown on the site remove a member's
 * Discord line too. Servers added before Nov 9 2026 lack those two: reactions from the site and that delete answer 403
 * there (noted on the connection, never thrown) until the app is added again.
 * Create Instant Invite lets the bot add linked managers to the server (guilds.join); Manage Nicknames names them after their team.
 * Servers added before Sep 25 2026 carry the older set without those two; the join path says so and points at the install link.
 */
export const BOT_PERMISSIONS = "318767230033"; // + Manage Events (1<<33) for draft and deadline events, Sep 25 2026; + Add Reactions (1<<6) and Manage Messages (1<<13) for the chat bridge, Nov 9 2026

// ── Users and DMs ────────────────────────────────────────────────────────────

export function createDmChannel(discordUserId: string): Promise<{ id: string }> {
  return discordRequest<{ id: string }>("POST", "/users/@me/channels", { body: { recipient_id: discordUserId } });
}

export function avatarUrl(user: { id: string; avatar?: string | null }): string | null {
  return user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${user.avatar.startsWith("a_") ? "gif" : "png"}?size=128` : null;
}

// ── Messages ─────────────────────────────────────────────────────────────────

/** Who a message may ping. An empty `parse` with no lists pings nobody. */
export interface AllowedMentions { parse?: string[]; users?: string[]; roles?: string[]; replied_user?: boolean }
/** An embed as we send it: the parts our cards use. */
export interface MessageEmbed {
  title?: string; description?: string; url?: string; color?: number; timestamp?: string;
  footer?: { text: string }; author?: { name: string }; fields?: { name: string; value: string; inline?: boolean }[];
}
/** A message as we send it. Components (button rows, menus, modals) are built by their callers and passed through as they are. */
export interface MessagePayload { content?: string; embeds?: MessageEmbed[]; components?: unknown[]; allowed_mentions?: AllowedMentions; flags?: number }

export function sendMessage(channelId: string, payload: MessagePayload): Promise<{ id: string; channel_id: string }> {
  return discordRequest("POST", `/channels/${channelId}/messages`, { body: { allowed_mentions: { parse: [] }, ...payload } });
}

export function editMessage(channelId: string, messageId: string, payload: MessagePayload): Promise<{ id: string }> {
  return discordRequest("PATCH", `/channels/${channelId}/messages/${messageId}`, { body: payload });
}

/** Delete a message in a channel: the bot's own freely, anyone else's with Manage Messages. */
export function deleteMessage(channelId: string, messageId: string): Promise<void> {
  return discordRequest("DELETE", `/channels/${channelId}/messages/${messageId}`);
}

/** A message as the REST history returns it: the gateway's MESSAGE_CREATE shape without `guild_id` and `member`. */
export interface ChannelMessage {
  id: string; channel_id: string; content?: string; timestamp?: string; webhook_id?: string;
  author?: { id: string; username: string; global_name?: string | null; bot?: boolean };
  /** The history leaves this out; a reader that takes either shape finds it on a gateway message only. */
  member?: { nick?: string | null } | null;
  attachments?: { url: string; content_type?: string | null }[];
  mentions?: { id: string; username: string; global_name?: string | null }[]; mention_roles?: string[]; mention_everyone?: boolean;
  /** Set on a Discord reply: the message it answers. */
  message_reference?: { message_id?: string; channel_id?: string } | null;
}

/**
 * A page of a channel's history (needs Read Message History, and the Message Content intent for the words). With
 * `after`, the messages that follow that id; with `before`, the ones that precede it (an import of past messages
 * reads backwards); with neither, the newest. Up to 100 a call, in whatever order Discord sends them: the caller
 * sorts by id.
 */
export function getChannelMessages(channelId: string, opts: { after?: string; before?: string; limit?: number } = {}): Promise<ChannelMessage[]> {
  return discordRequest<ChannelMessage[]>("GET", `/channels/${channelId}/messages`, { query: { after: opts.after, before: opts.after ? undefined : opts.before, limit: Math.max(1, Math.min(100, opts.limit ?? 100)) } });
}

/** A member of a server, as List Guild Members sends it. */
export interface GuildMember { user?: { id: string; username: string; global_name?: string | null; bot?: boolean }; nick?: string | null }

/**
 * A server's members, up to a thousand. Discord answers this only for an application with the privileged Server
 * Members intent switched on; without it the call is refused (403) and the caller falls back to what it can see.
 */
export function listGuildMembers(guildId: string, limit = 1000): Promise<GuildMember[]> {
  return discordRequest<GuildMember[]>("GET", `/guilds/${guildId}/members`, { query: { limit: Math.max(1, Math.min(1000, limit)) } });
}

// ── Reactions ────────────────────────────────────────────────────────────────

const reactionPath = (channelId: string, messageId: string, emoji: string) => `/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`;

/** The bot's own reaction on a message (needs Add Reactions when nobody has used that emoji there yet). */
export function addOwnReaction(channelId: string, messageId: string, emoji: string): Promise<void> {
  return discordRequest("PUT", `${reactionPath(channelId, messageId, emoji)}/@me`);
}

export function removeOwnReaction(channelId: string, messageId: string, emoji: string): Promise<void> {
  return discordRequest("DELETE", `${reactionPath(channelId, messageId, emoji)}/@me`);
}

/** Who reacted with this emoji on a message, the bot included; the first 100, which is every manager in a league. */
export function getReactionUsers(channelId: string, messageId: string, emoji: string): Promise<{ id: string }[]> {
  return discordRequest<{ id: string }[]>("GET", reactionPath(channelId, messageId, emoji), { query: { limit: 100 } });
}

// ── Guilds and channels ──────────────────────────────────────────────────────

/** `nsfw` and `permission_overwrites` are what decides whether a channel is mirrored (shared/hosted/discordChannels.ts). */
export interface PermissionOverwrite { id: string; type?: number; allow?: string | null; deny?: string | null }
export interface GuildChannel { id: string; name: string; type: number; parent_id?: string | null; position?: number; nsfw?: boolean | null; permission_overwrites?: PermissionOverwrite[] | null }
export const CHANNEL_TEXT = 0, CHANNEL_CATEGORY = 4;

export function getGuild(guildId: string): Promise<{ id: string; name: string; owner_id: string }> {
  return discordRequest("GET", `/guilds/${guildId}`);
}

export function getGuildChannels(guildId: string): Promise<GuildChannel[]> {
  return discordRequest("GET", `/guilds/${guildId}/channels`);
}

export function createGuildChannel(guildId: string, body: { name: string; type: number; parent_id?: string; topic?: string; permission_overwrites?: PermissionOverwrite[] }): Promise<GuildChannel> {
  return discordRequest("POST", `/guilds/${guildId}/channels`, { body });
}

export function modifyChannel(channelId: string, body: { name?: string; topic?: string; parent_id?: string | null }): Promise<GuildChannel> {
  return discordRequest<GuildChannel>("PATCH", `/channels/${channelId}`, { body });
}

export const CHANNEL_VOICE = 2;

/** A public thread hanging off a message; its id equals the message id, which is how replies find their card. */
export function startThread(channelId: string, messageId: string, name: string): Promise<{ id: string }> {
  return discordRequest<{ id: string }>("POST", `/channels/${channelId}/messages/${messageId}/threads`, { body: { name: name.slice(0, 100), auto_archive_duration: 1440 } });
}

/**
 * A permanent invite into a channel (needs Create Instant Invite). Always a new code: Discord would hand an
 * old matching invite back otherwise, and the old one is what a fresh invite replaces.
 */
export function createChannelInvite(channelId: string): Promise<{ code: string }> {
  return discordRequest<{ code: string }>("POST", `/channels/${channelId}/invites`, { body: { max_age: 0, max_uses: 0, unique: true } });
}

/** Revokes an invite by its code (needs Manage Channels, which the app has). */
export function deleteInvite(code: string): Promise<unknown> {
  return discordRequest("DELETE", `/invites/${encodeURIComponent(code)}`);
}
export const PERM_VIEW_CHANNEL = "1024";

/** Can the app read this channel? Discord answers 403 for a private channel the app was not added to (and an app cannot add itself). */
export async function canSeeChannel(channelId: string): Promise<boolean> {
  try { await discordRequest("GET", `/channels/${channelId}`); return true; }
  catch (e) { if (e instanceof DiscordApiError && (e.status === 403 || e.status === 404)) return false; throw e; }
}

// ── Roles ────────────────────────────────────────────────────────────────────

export interface GuildRole { id: string; name: string; managed?: boolean; permissions?: string; color?: number }
export function getGuildRoles(guildId: string): Promise<GuildRole[]> {
  return discordRequest<GuildRole[]>("GET", `/guilds/${guildId}/roles`);
}
export function createRole(guildId: string, body: { name: string; color?: number; mentionable?: boolean; hoist?: boolean }): Promise<GuildRole> {
  return discordRequest<GuildRole>("POST", `/guilds/${guildId}/roles`, { body });
}
export function modifyRole(guildId: string, roleId: string, body: { color?: number }): Promise<GuildRole> {
  return discordRequest<GuildRole>("PATCH", `/guilds/${guildId}/roles/${roleId}`, { body });
}

// ── Scheduled events (draft night, deadlines) ────────────────────────────────

export interface ScheduledEvent { id: string; name: string; scheduled_start_time: string; scheduled_end_time?: string | null; entity_type: number; channel_id?: string | null; status: number }
/** entity_type 2 = voice channel, 3 = external (needs scheduled_end_time + entity_metadata.location). privacy_level 2 = guild only. */
export function listScheduledEvents(guildId: string): Promise<ScheduledEvent[]> {
  return discordRequest<ScheduledEvent[]>("GET", `/guilds/${guildId}/scheduled-events`);
}
export function createScheduledEvent(guildId: string, body: Record<string, unknown>): Promise<ScheduledEvent> {
  return discordRequest<ScheduledEvent>("POST", `/guilds/${guildId}/scheduled-events`, { body });
}
export function modifyScheduledEvent(guildId: string, eventId: string, body: Record<string, unknown>): Promise<ScheduledEvent> {
  return discordRequest<ScheduledEvent>("PATCH", `/guilds/${guildId}/scheduled-events/${eventId}`, { body });
}
export function deleteScheduledEvent(guildId: string, eventId: string): Promise<void> {
  return discordRequest("DELETE", `/guilds/${guildId}/scheduled-events/${eventId}`);
}

/** Discord refuses a webhook whose name holds "discord" or "clyde", whoever is speaking: one hyphen lets it by. */
export const webhookName = (name: string): string => name.replace(/discord|clyde/gi, (w) => `${w[0]}-${w.slice(1)}`).slice(0, 80);

export function createWebhook(channelId: string, name: string): Promise<{ id: string; token: string }> {
  return discordRequest("POST", `/channels/${channelId}/webhooks`, { body: { name: webhookName(name) } });
}

/** Post through a bot-owned webhook so the message carries the sender's name and avatar. */
export function executeWebhook(webhookId: string, webhookToken: string, payload: MessagePayload & { username?: string; avatar_url?: string; thread_id?: string }): Promise<{ id: string; channel_id: string }> {
  const { thread_id, username, ...body } = payload;
  return discordRequest("POST", `/webhooks/${webhookId}/${webhookToken}`, { auth: "none", query: { wait: true, thread_id }, body: { allowed_mentions: { parse: [] }, ...body, ...(username && { username: webhookName(username) }) } });
}

/** Delete a message this webhook posted. The webhook's own token is the permission, so no Manage Messages is needed. */
export function deleteWebhookMessage(webhookId: string, webhookToken: string, messageId: string): Promise<void> {
  return discordRequest("DELETE", `/webhooks/${webhookId}/${webhookToken}/messages/${messageId}`, { auth: "none" });
}

/** Add a linked member to the league server (needs the member's guilds.join grant and the bot in the guild). */
export function addGuildMember(guildId: string, discordUserId: string, accessToken: string, roles: string[] = []): Promise<unknown> {
  return discordRequest("PUT", `/guilds/${guildId}/members/${discordUserId}`, { body: { access_token: accessToken, roles } });
}

export function addMemberRole(guildId: string, discordUserId: string, roleId: string): Promise<void> {
  return discordRequest("PUT", `/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`);
}

export function removeMemberRole(guildId: string, discordUserId: string, roleId: string): Promise<void> {
  return discordRequest("DELETE", `/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`);
}
export function clearMemberNickname(guildId: string, discordUserId: string): Promise<void> {
  return discordRequest("PATCH", `/guilds/${guildId}/members/${discordUserId}`, { body: { nick: null } });
}

/** Is this Discord user in the server? 404 (unknown member) means no. */
export async function isGuildMember(guildId: string, discordUserId: string): Promise<boolean> {
  try { await discordRequest("GET", `/guilds/${guildId}/members/${discordUserId}`); return true; }
  catch (e) { if (e instanceof DiscordApiError && e.status === 404) return false; throw e; }
}

/** Set a member's server nickname (their team name). Needs Manage Nicknames; the caller treats 403 as cosmetic. */
export function setMemberNickname(guildId: string, discordUserId: string, nick: string): Promise<void> {
  return discordRequest("PATCH", `/guilds/${guildId}/members/${discordUserId}`, { body: { nick: nick.slice(0, 32) } });
}

/** The servers the linked member can manage, from their own token (scope guilds). */
export function myGuilds(bearer: string): Promise<{ id: string; name: string; owner: boolean; permissions: string }[]> {
  return discordRequest("GET", "/users/@me/guilds", { auth: { bearer } }, null);
}

export const MANAGE_GUILD = 0x20n, ADMINISTRATOR = 0x8n;
export function canManageGuild(permissions: string): boolean {
  try { const p = BigInt(permissions); return (p & ADMINISTRATOR) !== 0n || (p & MANAGE_GUILD) !== 0n; } catch { return false; }
}
