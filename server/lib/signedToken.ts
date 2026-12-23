import crypto from "crypto";

/**
 * Signed JSON tokens: "<payload>.<sig>", where payload is base64url JSON and
 * sig is HMAC-SHA256 over the payload (or over "<context>:<payload>" when a
 * context is given, so a token minted for one use never verifies for another).
 *
 * The one copy of the sign/verify step behind OAuth states (Discord, Notion),
 * Discord Activity tokens and live stream tickets. Callers own their prefix,
 * key, field names and expiry checks; this only signs and checks the signature.
 */

function hmac(key: string, payload: string, context?: string): string {
  return crypto.createHmac("sha256", key).update(context ? `${context}:${payload}` : payload).digest("base64url");
}

/** Sign `data` as "<payload>.<sig>". */
export function signJson(data: unknown, key: string, context?: string): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${hmac(key, payload, context)}`;
}

/** The parsed payload when the signature is genuine, else null. Never throws. */
export function verifyJson(token: unknown, key: string, context?: string): Record<string, unknown> | null {
  const [payload, sig] = String(token ?? "").split(".");
  if (!payload || !sig) return null;
  const want = hmac(key, payload, context);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return j && typeof j === "object" && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
}
