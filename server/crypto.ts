import crypto from "crypto";
import { env, isProduction } from "./config";

/**
 * Application-level encryption for OAuth tokens and third-party session cookies
 * (PRD §8.2, §9 — "tokens encrypted at rest").
 *
 * Format: "v1:<iv_b64url>:<tag_b64url>:<ciphertext_b64url>"
 *
 * Reads are backwards-compatible: values without the "v1:" prefix are treated
 * as plaintext and returned as-is, so existing rows written before encryption
 * was introduced keep working. Any write performed after this module is in
 * place will produce a v1 ciphertext when a key is configured.
 *
 * Key source: TOKEN_ENCRYPTION_KEY env var. Accepts 32-byte keys encoded as
 * either hex (64 chars) or base64 (44 chars). If missing, writes fall back to
 * plaintext and log a single warning — we don't crash because the app also
 * runs in local dev without secrets configured.
 */

const PREFIX = "v1:";
const ALGO = "aes-256-gcm";
const IV_LEN = 12;

let keyCache: Buffer | null | undefined;
let warnedMissingKey = false;

function loadKey(): Buffer | null {
  if (keyCache !== undefined) return keyCache;
  const raw = env.TOKEN_ENCRYPTION_KEY;
  if (!raw) {
    // Production never writes a token in plaintext: fail the write loudly
    // rather than store a bare OAuth token (server/index.ts also refuses to
    // boot without the key). Local dev and tests keep the plaintext fallback.
    if (isProduction) {
      throw new Error("TOKEN_ENCRYPTION_KEY is not set; refusing to store tokens in plaintext in production");
    }
    if (!warnedMissingKey) {
      console.warn(
        "[crypto] TOKEN_ENCRYPTION_KEY is not set — stored OAuth tokens will be written in plaintext. " +
        "Set a 32-byte key (64 hex chars or 44 base64 chars) in production."
      );
      warnedMissingKey = true;
    }
    keyCache = null;
    return null;
  }
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else {
    try {
      key = Buffer.from(raw, "base64");
    } catch {
      throw new Error("TOKEN_ENCRYPTION_KEY is not valid hex or base64");
    }
  }
  if (key.length !== 32) {
    throw new Error(`TOKEN_ENCRYPTION_KEY must be 32 bytes, got ${key.length}`);
  }
  keyCache = key;
  return key;
}

function toB64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

export function encryptToken(plaintext: string): string {
  const key = loadKey();
  if (!key) return plaintext; // Graceful fallback when no key is configured
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${toB64Url(iv)}:${toB64Url(tag)}:${toB64Url(ct)}`;
}

export function decryptToken(stored: string): string {
  if (!stored.startsWith(PREFIX)) return stored; // Legacy plaintext row
  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted token (expected 3 parts after v1:)");
  }
  const key = loadKey();
  if (!key) {
    throw new Error("Encrypted token encountered but TOKEN_ENCRYPTION_KEY is not configured");
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = fromB64Url(ivB64);
  const tag = fromB64Url(tagB64);
  const ct = fromB64Url(ctB64);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/** True when encryption is active (a key is configured). Useful for tests/diagnostics. */
export function isEncryptionEnabled(): boolean {
  return loadKey() !== null;
}
