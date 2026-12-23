/**
 * Web push (hardening plan 4.2): VAPID push to browsers that subscribed from the leagues
 * shell. Subscriptions live in hosted_push_subscriptions (migration 0073, probed), the keys
 * come from VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT, and until both exist the
 * whole channel is a no-op. Email stays the durable channel; push is the fast one.
 */
import { and, eq, inArray, or } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedPushSubscriptions } from "../../shared/models/hostedPush";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { pushContact } from "../email/brand";
import type { HostedDb } from "./core/db";
import type { OutboxNotification } from "./notifySender";
import { fitPush, renderPush, tokensForUser } from "./pushChannel";
import { tableExists } from "./schemaProbe";
import { prefsOf, pushWanted } from "./fun/notifyPrefs";

export interface WebPushConfig { publicKey: string; privateKey: string; subject: string }

export function webPushConfigFromEnv(env: NodeJS.ProcessEnv = process.env): WebPushConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY, privateKey = env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: env.VAPID_SUBJECT || pushContact() };
}

/** Keys set and the table applied: the only state in which the shell shows push controls. */
export async function webPushReady(db: HostedDb): Promise<boolean> {
  return !!webPushConfigFromEnv() && (await tableExists(db, "hosted_push_subscriptions"));
}

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/**
 * The push services a browser's PushManager hands out endpoints on: Chrome, Opera, Samsung Internet and other
 * Chromium browsers use Google's FCM, Firefox uses Mozilla's autopush, Safari uses Apple's web push, and Edge uses
 * Windows Push Notification Services (which spreads its endpoints over many *.notify.windows.com hosts, as Apple does
 * over *.push.apple.com). The server posts to a stored endpoint, so an endpoint anywhere else is refused when it is
 * saved and again before a send: a member may not point the server's requests at a host of their choosing.
 */
const PUSH_SERVICE_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com"];
const PUSH_SERVICE_HOST_SUFFIXES = [".push.apple.com", ".notify.windows.com"];

/** True for an https URL on a known browser push service's host, on the default port, with no credentials. */
export function isPushServiceEndpoint(endpoint: unknown): boolean {
  if (typeof endpoint !== "string") return false;
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.includes(host) || PUSH_SERVICE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * One row per browser endpoint. A saved endpoint changes only for its owner, or for whoever presents
 * the same keys: the browser hands the same subscription (endpoint + keys) to whoever signs in next,
 * so a new member on a shared browser takes it over, while someone who only learned the endpoint
 * cannot re-point it. Either way the answer is { ok: true }.
 */
export async function saveSubscription(db: HostedDb, userId: string, sub: Subscription, userAgent?: string | null) {
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth || sub.endpoint.length > 2000 || !isPushServiceEndpoint(sub.endpoint)) throw new Error("bad subscription");
  await (db as any).insert(hostedPushSubscriptions)
    .values({ userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent: userAgent ? String(userAgent).slice(0, 200) : null })
    .onConflictDoUpdate({
      target: hostedPushSubscriptions.endpoint,
      set: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, lastSeenAt: new Date(clockNow()) },
      setWhere: or(
        eq(hostedPushSubscriptions.userId, userId),
        and(eq(hostedPushSubscriptions.p256dh, sub.keys.p256dh), eq(hostedPushSubscriptions.auth, sub.keys.auth)),
      ),
    });
  return { ok: true };
}

/** Removes the member's own subscription for that endpoint; another account's row is left alone. */
export async function removeSubscription(db: HostedDb, userId: string, endpoint: string) {
  if (endpoint) await (db as any).delete(hostedPushSubscriptions).where(and(eq(hostedPushSubscriptions.endpoint, endpoint), eq(hostedPushSubscriptions.userId, userId)));
  return { ok: true };
}

export async function subscriptionsForUser(db: HostedDb, userId: string): Promise<{ endpoint: string; p256dh: string; auth: string }[]> {
  return (db as any).select({ endpoint: hostedPushSubscriptions.endpoint, p256dh: hostedPushSubscriptions.p256dh, auth: hostedPushSubscriptions.auth })
    .from(hostedPushSubscriptions).where(eq(hostedPushSubscriptions.userId, userId));
}

/** True when the member can get a push anywhere: a browser subscription or a phone app token. */
export async function hasPushChannel(db: HostedDb, userId: string): Promise<boolean> {
  if ((await tableExists(db, "hosted_push_subscriptions")) && (await subscriptionsForUser(db, userId)).length) return true;
  return (await tableExists(db, "hosted_push_tokens")) && (await tokensForUser(db, userId)).length > 0;
}

/**
 * How long one browser push may take. web-push sets no timeout of its own, so a push service that accepts the
 * connection and never answers would hold the whole notice drain behind it; past this the request is dropped.
 */
export const WEB_PUSH_TIMEOUT_MS = 10_000;

/** Sends one payload to one browser; throws `{ gone: true }` when the endpoint is dead. */
export type WebSender = (sub: Subscription, payload: string) => Promise<void>;

export function createWebSender(cfg: WebPushConfig): WebSender {
  let lib: any = null;
  return async (sub, payload) => {
    // A row saved before the push-service check, or written some other way, is never sent to. It is kept, not pruned.
    if (!isPushServiceEndpoint(sub.endpoint)) throw new Error("not a push service endpoint");
    if (!lib) {
      lib = await import("web-push");
      const api = lib.default ?? lib;
      api.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
      lib = api;
    }
    try {
      await lib.sendNotification(sub, payload, { TTL: 3600, timeout: WEB_PUSH_TIMEOUT_MS });
    } catch (err: any) {
      if (err?.statusCode === 404 || err?.statusCode === 410) { const gone: any = new Error("subscription gone"); gone.gone = true; throw gone; }
      throw err;
    }
  };
}

/** Sends with the keys as they are now, so keys made or changed while the site runs work at once. Null without keys. */
export function currentWebSender(make: (cfg: WebPushConfig) => WebSender = createWebSender): () => WebSender | null {
  let made: { keys: string; send: WebSender } | null = null;
  return () => {
    const cfg = webPushConfigFromEnv();
    if (!cfg) return null;
    const keys = JSON.stringify(cfg);
    if (made?.keys !== keys) made = { keys, send: make(cfg) };
    return made.send;
  };
}

/**
 * The most a web push's plaintext can be. Push services take a request body of 4096 bytes and refuse more (RFC 8030
 * asks for at least that much; FCM, Mozilla and Apple stop there), and web-push's aes128gcm adds 103 to the plaintext:
 * the 86-byte header (salt, record size, the sender's key), the record's one-byte delimiter and its 16-byte tag.
 */
export const WEB_PUSH_PAYLOAD_MAX_BYTES = 4096 - 103;

/**
 * Best-effort fan-out to a member's browsers, honoring the event switches and quiet hours. Never throws. A payload over
 * WEB_PUSH_PAYLOAD_MAX_BYTES has its body cut (pushChannel.ts fitPush), so a long commissioner message still arrives.
 */
export async function pushWebToUser(db: HostedDb, sender: WebSender, n: OutboxNotification, nowMs = clockNow()): Promise<{ attempted: number; delivered: number; pruned: number }> {
  const none = { attempted: 0, delivered: 0, pruned: 0 };
  if (!(await tableExists(db, "hosted_push_subscriptions"))) return none;
  if (n.leagueId) {
    const [l] = await (db as any).select({ settings: hostedLeagues.settings, kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, n.leagueId));
    if (!pushWanted(prefsOf(l?.settings, n.userId, l?.kind), n.type, nowMs)) return none;
  }
  const subs = await subscriptionsForUser(db, n.userId);
  if (subs.length === 0) return none;
  const msg = renderPush(n);
  const tag = `${n.type}:${n.leagueId ?? n.draftId ?? ""}`;
  const payload = JSON.stringify(fitPush(msg, (m) => ({ title: m.title, body: m.body, url: m.url, tag }), WEB_PUSH_PAYLOAD_MAX_BYTES));
  let delivered = 0;
  const gone: string[] = [];
  for (const s of subs) {
    try { await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); delivered++; }
    catch (err: any) { if (err?.gone) gone.push(s.endpoint); }
  }
  if (gone.length) await (db as any).delete(hostedPushSubscriptions).where(inArray(hostedPushSubscriptions.endpoint, gone));
  return { attempted: subs.length, delivered, pruned: gone.length };
}
