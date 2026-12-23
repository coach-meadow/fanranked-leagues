/**
 * The APNs sender for Live Activity pushes. pushChannel.ts stays the owner of APNs config and the provider token; this
 * is a sender of its own because an activity push differs in every header, and because a draft sends in bursts: Apple
 * asks that a connection stays open between pushes, where pushChannel opens one per alert.
 *
 * The transport is injected, so tests make no network call. A token travels in the request path, so neither a path nor a
 * raw error from the transport is ever logged: a failure reports Apple's reason word and nothing else.
 */
import http2 from "http2";
import { liveActivityOn, type LiveActivityEnv, type LivePush } from "../../shared/hosted/liveActivity";
import { env } from "../config";
import { apnsConfigFromEnv, apnsHost, apnsProviderToken, type ApnsConfig } from "./pushChannel";

export interface ApnsRequest { path: string; headers: Record<string, string>; body: string }
export interface ApnsResponse { status: number; reason: string | null }
export type ApnsTransport = (req: ApnsRequest) => Promise<ApnsResponse>;

export interface LiveSendResult {
  /** gone: Apple says this token is dead, so the caller removes it. failed: try again on the next change. */
  outcome: "sent" | "gone" | "failed";
  /** Apple's reason, or "timeout" or "transport". */
  reason: string | null;
}

/** Hands a push to Apple. Never rejects. */
export type LiveActivitySend = (token: string, push: LivePush) => Promise<LiveSendResult>;

export const LIVE_SEND_TIMEOUT_MS = 3_000;

/** One HTTP/2 session, kept open and reopened after a drop. It never holds the process open at shutdown. */
export function http2Transport(origin: string, timeoutMs = LIVE_SEND_TIMEOUT_MS): ApnsTransport {
  let session: http2.ClientHttp2Session | null = null;
  const open = () => {
    if (session && !session.closed && !session.destroyed) return session;
    const s = http2.connect(origin);
    const forget = () => { if (session === s) session = null; };
    s.on("error", forget);
    s.on("goaway", forget);
    s.on("close", forget);
    s.unref();
    session = s;
    return s;
  };
  return (req) => new Promise((resolve, reject) => {
    const r = open().request({ ":method": "POST", ":path": req.path, ...req.headers });
    let status = 0, text = "";
    r.setEncoding("utf8");
    r.setTimeout(timeoutMs, () => r.close(http2.constants.NGHTTP2_CANCEL));
    r.on("response", (h) => { status = Number(h[":status"] ?? 0); });
    r.on("data", (chunk) => { text += chunk; });
    r.on("error", reject);
    r.on("close", () => {
      let reason: string | null = null;
      try { reason = text ? String(JSON.parse(text).reason ?? "") || null : null; } catch { /* Apple's body is JSON; a broken one has no reason */ }
      resolve({ status, reason });
    });
    r.end(req.body);
  });
}

export function createLiveActivitySender(cfg: ApnsConfig, transport: ApnsTransport = http2Transport(`https://${apnsHost(cfg)}`), timeoutMs = LIVE_SEND_TIMEOUT_MS): LiveActivitySend {
  const jwt = apnsProviderToken(cfg);
  const topic = `${cfg.bundleId}.push-type.liveactivity`;
  return async (token, push) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
    try {
      const res = await Promise.race([
        transport({
          path: `/3/device/${token}`,
          headers: {
            authorization: `bearer ${jwt()}`,
            "apns-topic": topic,
            "apns-push-type": "liveactivity",
            "apns-priority": String(push.priority),
            "apns-expiration": String(push.expiration),
            "content-type": "application/json",
          },
          body: JSON.stringify(push.body),
        }),
        timeout,
      ]);
      if (res === "timeout") return { outcome: "failed", reason: "timeout" };
      if (res.status === 200) return { outcome: "sent", reason: null };
      if (res.status === 410 || res.reason === "BadDeviceToken") return { outcome: "gone", reason: res.reason };
      return { outcome: "failed", reason: res.reason ?? `HTTP ${res.status}` };
    } catch {
      return { outcome: "failed", reason: "transport" };
    } finally {
      clearTimeout(timer);
    }
  };
}

type SenderEnv = LiveActivityEnv & { APNS_HOST?: string };

let saidOff = false;

/** The sender, or null with one log line when the switch or a key is missing. */
export function liveActivitySender(e: SenderEnv = env, transport?: ApnsTransport): LiveActivitySend | null {
  const cfg = liveActivityOn(e) ? apnsConfigFromEnv(e as NodeJS.ProcessEnv) : null;
  if (cfg) return createLiveActivitySender(cfg, transport);
  if (!saidOff) {
    saidOff = true;
    console.log("[live-activity] off: needs APP_FEATURE_LIVE_ACTIVITY=true and APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY, APNS_BUNDLE_ID");
  }
  return null;
}

/** Test hook. */
export function resetLiveActivitySenderLog(): void { saidOff = false; }
