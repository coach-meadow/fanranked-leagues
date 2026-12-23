import { siteAddress } from "../../league-site/identity";
/**
 * Operator alerts: Used by the database watchdog and /healthz. Never throws, never
 * touches the database (the whole point is that the database may be gone),
 * and repeats one alert key at most once per `REPEAT_MS`.
 *
 * SMS goes through Twilio's REST API with plain fetch (no SDK): set
 * TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER and
 * OPS_ALERT_PHONE. Email goes through Resend to OPS_ALERT_EMAIL, falling back
 * to the first ADMIN_EMAILS entry. Whichever is configured is used; both when
 * both are.
 */
import { env } from "../config";
import { fetchWithTimeout } from "./http";

export const REPEAT_MS = 30 * 60_000;
const lastSent = new Map<string, number>();

/** Pure gate: may `key` fire at `nowMs`? Records the send when it may. */
export function shouldAlert(key: string, nowMs: number, sent: Map<string, number> = lastSent, repeatMs = REPEAT_MS): boolean {
  const prev = sent.get(key);
  if (prev != null && nowMs - prev < repeatMs) return false;
  sent.set(key, nowMs);
  return true;
}

export function resetAlertGate(): void { lastSent.clear(); }

/**
 * Who gets operator email (stale workers and the like): OPS_ALERT_EMAIL when it is set, else
 * every ADMIN_EMAILS entry. Operator mail goes to admin@fanranked.com.
 */
export function opsEmailRecipients(e: Record<string, string | undefined> = env as any): string[] {
  const ops = e.OPS_ALERT_EMAIL?.trim();
  if (ops) return [ops];
  return (e.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export interface AlertTargets { sms: { sid: string; token: string; from: string; to: string } | null; email: string | null }

export function alertTargets(e: Record<string, string | undefined> = env as any): AlertTargets {
  const sms = e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && e.TWILIO_FROM_NUMBER && e.OPS_ALERT_PHONE
    ? { sid: e.TWILIO_ACCOUNT_SID, token: e.TWILIO_AUTH_TOKEN, from: e.TWILIO_FROM_NUMBER, to: e.OPS_ALERT_PHONE }
    : null;
  const email = e.OPS_ALERT_EMAIL?.trim() || (e.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean)[0] || null;
  return { sms, email: e.RESEND_API_KEY ? email : null };
}

/** One SMS through Twilio's Messages endpoint. Resolves the message sid, or throws. */
export async function sendSms(t: NonNullable<AlertTargets["sms"]>, body: string, fetchImpl: typeof fetch = fetchWithTimeout): Promise<string | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8_000);
  try {
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: t.from, To: t.to, Body: body.slice(0, 1500) }).toString(),
      signal: ac.signal,
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio ${res.status}: ${json?.message ?? "send failed"}`);
    return json?.sid ?? null;
  } finally {
    clearTimeout(timer);
  }
}

export interface AlertResult { sms: boolean; email: boolean; skipped: "repeat" | "unconfigured" | null }

/**
 * Text and email the operator. `key` groups repeats (one per half hour);
 * `subject` is the headline and `body` the detail. Errors are logged, not thrown.
 */
export async function alertOps(key: string, subject: string, body: string, opts: { nowMs?: number; targets?: AlertTargets } = {}): Promise<AlertResult> {
  const targets = opts.targets ?? alertTargets();
  if (!targets.sms && !targets.email) { console.warn(`[ops-alert] ${key}: ${subject} (no SMS or email target configured)`); return { sms: false, email: false, skipped: "unconfigured" }; }
  if (!shouldAlert(key, opts.nowMs ?? Date.now())) return { sms: false, email: false, skipped: "repeat" };
  const site = (env.PUBLIC_SITE_URL || `${siteAddress()}`).replace(/^https?:\/\//, "");
  const out: AlertResult = { sms: false, email: false, skipped: null };
  if (targets.sms) {
    try { await sendSms(targets.sms, `${site}: ${subject}\n${body}`); out.sms = true; }
    catch (e: any) { console.warn("[ops-alert] sms failed:", e?.message ?? e); }
  }
  if (targets.email) {
    try {
      const { sendEmail } = await import("../email/resend");
      await sendEmail({ to: targets.email, subject: `[${site}] ${subject}`, html: `<p><strong>${escapeHtml(subject)}</strong></p><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(body)}</pre>`, text: `${subject}\n\n${body}`, replyTo: null, tags: [{ name: "kind", value: "ops-alert" }], category: "internal" });
      out.email = true;
    } catch (e: any) { console.warn("[ops-alert] email failed:", e?.message ?? e); }
  }
  console.warn(`[ops-alert] ${key}: ${subject} (sms ${out.sms ? "sent" : "no"}, email ${out.email ? "sent" : "no"})`);
  return out;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
