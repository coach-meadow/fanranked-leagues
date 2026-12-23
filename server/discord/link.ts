import { siteName } from "../../league-site/identity";
/**
 * Discord account link (integration phase 1, Sep 21 2026). A signed state
 * carries the FanRanked user through Discord's OAuth screen and back; the
 * callback stores the Discord identity with encrypted tokens in
 * user_discord_links (migration 0084, probed). One Discord account per user
 * and one user per Discord account; unlinking either side clears the row.
 */
import crypto from "crypto";
import { eq, inArray } from "drizzle-orm";
import { userDiscordLinks } from "../../shared/models/hostedDiscord";
import type { HostedDb } from "../hosted/core/db";
import { tableExists } from "../hosted/schemaProbe";
import { encryptToken, decryptToken } from "../crypto";
import { discordConfig, exchangeCode, fetchMe, oauthAuthorizeUrl, refreshAccessToken, revokeToken, avatarUrl, type DiscordConfig } from "./api";
import { bindingCookieMatches } from "../lib/browserBindingCookie";
import { signJson, verifyJson } from "../lib/signedToken";
import { sameSitePath } from "../lib/returnPath";

/** identify + guilds (pick a server to connect) + guilds.join (auto-add to the league server). */
export const LINK_SCOPES = ["identify", "guilds", "guilds.join"];
const STATE_TTL_MS = 10 * 60_000;

/**
 * Binds an account link to the browser that started it. POST /api/discord/link/start puts a random
 * nonce in the signed state and a hash of it in this httpOnly cookie; the
 * callback links only when the two match. Without it, a link started by one
 * FanRanked account and finished in someone else's browser would attach that
 * person's Discord to the starter's account.
 */
export const LINK_COOKIE = "fr_discord_link";
export const LINK_COOKIE_PATH = "/api/discord";
export const LINK_COOKIE_TTL_MS = STATE_TTL_MS;

/** A fresh nonce for one link round trip. */
export function newLinkNonce(): string {
  return crypto.randomBytes(16).toString("hex");
}

/** True when the browser presenting the state holds the cookie set for its nonce. A state without a nonce never links. */
export function linkCookieMatches(cookieHeader: string | undefined, nonce: string | null): boolean {
  return bindingCookieMatches(cookieHeader, LINK_COOKIE, nonce);
}

function stateKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.TOKEN_ENCRYPTION_KEY || env.DISCORD_CLIENT_SECRET || "fanranked-discord-state";
}
/** The HMAC key for OAuth state and Activity session tokens. */
export const signingKey = stateKey;

/**
 * `<payload>.<hmac>` where payload is base64url JSON {u, r, t, l?, n?}; `l` is the league a bot install is
 * for; `n` is the account link's browser nonce.
 */
export function signState(data: { userId: string; returnTo: string; now?: number; leagueId?: string | null; nonce?: string | null; /** The Connect a Discord Server flow started this install: land back in the flow, connect nothing yet. */ setup?: boolean }, env?: NodeJS.ProcessEnv): string {
  return signJson({ u: data.userId, r: data.returnTo, t: data.now ?? Date.now(), ...(data.leagueId ? { l: data.leagueId } : {}), ...(data.nonce ? { n: data.nonce } : {}), ...(data.setup ? { s: 1 } : {}) }, stateKey(env));
}

export function verifyState(state: string, now = Date.now(), env?: NodeJS.ProcessEnv): { userId: string; returnTo: string; leagueId: string | null; nonce: string | null; setup: boolean } | null {
  const j = verifyJson(state, stateKey(env));
  if (!j || typeof j.u !== "string" || typeof j.t !== "number" || now - j.t > STATE_TTL_MS || now < j.t - 60_000) return null;
  return { userId: j.u, returnTo: safeReturnTo(j.r), leagueId: typeof j.l === "string" && /^[0-9a-f-]{36}$/i.test(j.l) ? j.l : null, nonce: typeof j.n === "string" && /^[0-9a-f]{32}$/.test(j.n) ? j.n : null, setup: j.s === 1 };
}

/** Only same-site paths come back from the state; anything else lands on /leagues. */
export function safeReturnTo(r: unknown): string {
  return sameSitePath(r, "/leagues");
}

export async function discordLinksReady(db: HostedDb): Promise<boolean> {
  return !!discordConfig() && (await tableExists(db, "user_discord_links"));
}

export function linkStartUrl(userId: string, returnTo: string, cfg: DiscordConfig | null = discordConfig(), nonce: string | null = null): string | null {
  if (!cfg) return null;
  return oauthAuthorizeUrl(cfg, signState({ userId, returnTo, nonce }), LINK_SCOPES);
}

export interface DiscordLink { userId: string; discordUserId: string; username: string; globalName: string | null; avatarUrl: string | null; dmChannelId: string | null; dmClosedAt: Date | null; linkedAt: Date }

type LinkRow = typeof userDiscordLinks.$inferSelect;
function view(row: LinkRow): DiscordLink {
  return { userId: row.userId, discordUserId: row.discordUserId, username: row.discordUsername, globalName: row.discordGlobalName ?? null, avatarUrl: avatarUrl({ id: row.discordUserId, avatar: row.avatarHash }), dmChannelId: row.dmChannelId ?? null, dmClosedAt: row.dmClosedAt ?? null, linkedAt: row.linkedAt };
}

export async function linkForUser(db: HostedDb, userId: string): Promise<DiscordLink | null> {
  if (!(await tableExists(db, "user_discord_links"))) return null;
  const [row] = await db.select().from(userDiscordLinks).where(eq(userDiscordLinks.userId, userId));
  return row ? view(row) : null;
}

/** The Discord id behind each of these FanRanked users, for the ones who linked an account. */
export async function discordIdsForUsers(db: HostedDb, userIds: readonly string[]): Promise<Record<string, string>> {
  const ids = Array.from(new Set(userIds.filter((u) => u && !u.startsWith("discord:"))));
  if (!ids.length || !(await tableExists(db, "user_discord_links"))) return {};
  const rows: { userId: string; discordUserId: string }[] = await db.select({ userId: userDiscordLinks.userId, discordUserId: userDiscordLinks.discordUserId }).from(userDiscordLinks).where(inArray(userDiscordLinks.userId, ids));
  return Object.fromEntries(rows.map((r) => [r.userId, r.discordUserId]));
}

export async function linkForDiscordUser(db: HostedDb, discordUserId: string): Promise<DiscordLink | null> {
  if (!(await tableExists(db, "user_discord_links"))) return null;
  const [row] = await db.select().from(userDiscordLinks).where(eq(userDiscordLinks.discordUserId, discordUserId));
  return row ? view(row) : null;
}

export class LinkError extends Error { constructor(public code: "taken" | "not_ready" | "denied" | "discord", message: string) { super(message); } }

/** The callback: swap the code, read the Discord user, store the link. Moves a Discord account that another FanRanked user linked only if that user is gone. */
export async function completeLink(db: HostedDb, userId: string, code: string, cfg: DiscordConfig | null = discordConfig()): Promise<DiscordLink> {
  if (!cfg || !(await tableExists(db, "user_discord_links"))) throw new LinkError("not_ready", "Discord linking is not ready yet");
  const tokens = await exchangeCode(cfg, code);
  const me = await fetchMe(tokens.access_token);
  const [other] = await db.select({ userId: userDiscordLinks.userId }).from(userDiscordLinks).where(eq(userDiscordLinks.discordUserId, me.id));
  if (other && other.userId !== userId) throw new LinkError("taken", `That Discord account is already linked to another account on ${siteName()}`);
  const values = {
    userId, discordUserId: me.id, discordUsername: me.username.slice(0, 64), discordGlobalName: me.global_name ? String(me.global_name).slice(0, 64) : null, avatarHash: me.avatar ?? null,
    accessToken: encryptToken(tokens.access_token), refreshToken: tokens.refresh_token ? encryptToken(tokens.refresh_token) : null,
    tokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 0) * 1000), scopes: tokens.scope ?? LINK_SCOPES.join(" "), updatedAt: new Date(),
  };
  await db.insert(userDiscordLinks).values(values).onConflictDoUpdate({ target: userDiscordLinks.userId, set: values });
  return (await linkForUser(db, userId))!;
}

export async function unlink(db: HostedDb, userId: string): Promise<void> {
  if (!(await tableExists(db, "user_discord_links"))) return;
  await db.delete(userDiscordLinks).where(eq(userDiscordLinks.userId, userId));
}

/** Unlink for good (account deletion): Discord drops the grant, then the link goes. A failed revoke never keeps the link. */
export async function revokeAndUnlink(db: HostedDb, userId: string, cfg: DiscordConfig | null = discordConfig()): Promise<void> {
  const token = await userAccessToken(db, userId, cfg).catch(() => null);
  if (cfg && token) await revokeToken(cfg, token).catch((e) => console.warn(`[discord] revoke failed: ${e?.message ?? e}`));
  await unlink(db, userId);
}

/** A usable bearer token for the member's own Discord calls, refreshed when within five minutes of expiry. */
export async function userAccessToken(db: HostedDb, userId: string, cfg: DiscordConfig | null = discordConfig()): Promise<string | null> {
  if (!cfg || !(await tableExists(db, "user_discord_links"))) return null;
  const [row] = await db.select().from(userDiscordLinks).where(eq(userDiscordLinks.userId, userId));
  if (!row) return null;
  const fresh = row.tokenExpiresAt && new Date(row.tokenExpiresAt).getTime() - Date.now() > 5 * 60_000;
  if (fresh) return decryptToken(row.accessToken);
  if (!row.refreshToken) return null;
  try {
    const t = await refreshAccessToken(cfg, decryptToken(row.refreshToken));
    await db.update(userDiscordLinks).set({ accessToken: encryptToken(t.access_token), refreshToken: t.refresh_token ? encryptToken(t.refresh_token) : row.refreshToken, tokenExpiresAt: new Date(Date.now() + Math.max(60, t.expires_in ?? 0) * 1000), updatedAt: new Date() }).where(eq(userDiscordLinks.userId, userId));
    return t.access_token;
  } catch { return null; }
}

export async function rememberDmChannel(db: HostedDb, userId: string, dmChannelId: string | null, closed: boolean): Promise<void> {
  await db.update(userDiscordLinks).set({ dmChannelId, dmClosedAt: closed ? new Date() : null, updatedAt: new Date() }).where(eq(userDiscordLinks.userId, userId)).catch(() => {});
}
