/**
 * The one Resend client. Every outbound email (campaigns, newsletter, comment
 * pings, checkout recovery, win-back) goes through `sendEmail`, which owns the
 * API key read, the from / reply-to defaults, the 15s timeout, and one retry
 * with backoff on 5xx / 429 (never on other 4xx: a rejected address or a bad
 * payload will not get better by asking again).
 *
 * Failures throw `ResendError` carrying `status` and the response `body`, so
 * batch loops can keep their "stop the batch on 429/403" logic and admin
 * routes can surface the same `HTTP <status> <body>` message they always did.
 *
 * Every send names its `category` (shared/emailCategories.ts; required, so a
 * new sender cannot forget). For a category a person can turn off, this is
 * the one place that decides: an address that turned it off is dropped (all
 * dropped: nothing is sent and the result says `skipped: "opted_out"`), and a
 * one-recipient send gets that category's List-Unsubscribe one-click headers.
 * The global suppression list is still each sender's own audience filter.
 */
import { env } from "../config";
import { fetchWithTimeout } from "../lib/http";
import { db } from "../db";
import { isOptionalCategory, type EmailCategory } from "@shared/emailCategories";
import { fromAddress, onlyAddress, replyToAddress } from "./brand";
import { optedOutAddresses } from "./categoryOptouts";
import { categoryOneClickUrl, listUnsubscribeHeaders, type SqlDb } from "./unsubscribe";

export const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 1_500;

export class ResendError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(status: number, body: string) {
    super(`Resend HTTP ${status}`);
    this.name = "ResendError";
    this.status = status;
    this.body = body;
  }
}

export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  /** Defaults to replyToAddress(). Pass `null` to send with no reply-to at all. */
  replyTo?: string | null;
  /** Defaults to fromAddress(). */
  from?: string;
  tags?: Array<{ name: string; value: string }>;
  /** Forwarded as Resend's `Idempotency-Key` header. */
  idempotencyKey?: string;
  /** Message headers on the email itself, Resend's `headers` field. An optional category's List-Unsubscribe pair is added here. */
  headers?: Record<string, string>;
  /** What kind of email this is (shared/emailCategories.ts). An optional category is skipped for an address that turned it off. */
  category: EmailCategory;
}

export interface SendEmailResult {
  /** Resend's message id, or null when the response had none or nothing was sent. */
  id: string | null;
  /** Set when nothing was sent: every recipient turned this email's category off. */
  skipped?: "opted_out";
}

/** True when the key is set; callers that no-op without it check this. */
export function resendConfigured(): boolean {
  return Boolean(env.RESEND_API_KEY);
}

const shouldRetry = (status: number) => status === 429 || status >= 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The recipients still owed an email of this category, and the headers it carries. Everyone, unchanged, for a category
 * that cannot be turned off. A failed opt-out read sends anyway (logged): a database blip must not drop league email.
 */
async function categoryGate(input: SendEmailInput, to: string[], optOutDb: SqlDb): Promise<{ to: string[]; headers?: Record<string, string> }> {
  const category = input.category;
  if (!isOptionalCategory(category)) return { to, headers: input.headers };
  let off = new Set<string>();
  try {
    off = await optedOutAddresses(optOutDb, to, category);
  } catch (err) {
    console.warn(`[email] ${category} opt-out read failed, sending anyway:`, (err as Error)?.message ?? err);
  }
  const owed = to.filter((a) => !off.has(String(a).trim().toLowerCase()));
  if (owed.length !== 1) return { to: owed, headers: input.headers };
  let oneClick: Record<string, string> = {};
  try { oneClick = listUnsubscribeHeaders(categoryOneClickUrl(owed[0], category)); } catch { /* no signing secret (local dev): no header */ }
  return { to: owed, headers: { ...input.headers, ...oneClick } };
}

/**
 * Send one email. Resolves `{ id }` (Resend's message id, or null when the
 * response had none), or `{ id: null, skipped: "opted_out" }` when every
 * recipient turned the email's category off. Throws
 * `Error("RESEND_API_KEY not configured")` when the key is missing,
 * `ResendError` on a non-2xx response after the retry, or the underlying
 * fetch/timeout error.
 */
export async function sendEmail(
  input: SendEmailInput,
  /** Test hooks only: shorten the retry backoff; read opt-outs from another database. */
  opts?: { retryDelayMs?: number; db?: SqlDb },
): Promise<SendEmailResult> {
  const retryDelayMs = opts?.retryDelayMs ?? RETRY_DELAY_MS;
  const key = env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY not configured");

  const gate = await categoryGate(input, Array.isArray(input.to) ? input.to : [input.to], opts?.db ?? (db as unknown as SqlDb));
  if (!gate.to.length && isOptionalCategory(input.category)) return { id: null, skipped: "opted_out" };

  const payload: Record<string, unknown> = {
    // A site with its own sending address sends everything from it.
    from: onlyAddress() ?? input.from ?? fromAddress(),
    to: gate.to,
  };
  const replyTo = input.replyTo === undefined ? replyToAddress() : input.replyTo;
  if (replyTo !== null) payload.reply_to = replyTo;
  payload.subject = input.subject;
  payload.html = input.html;
  if (input.text !== undefined) payload.text = input.text;
  if (input.tags?.length) payload.tags = input.tags;
  if (gate.headers && Object.keys(gate.headers).length) payload.headers = gate.headers;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;
  const body = JSON.stringify(payload);

  let attempt = 0;
  for (;;) {
    let r: Response;
    try {
      r = await fetchWithTimeout(RESEND_URL, { method: "POST", headers, body, timeoutMs: TIMEOUT_MS });
    } catch (err) {
      // Network / timeout: one retry, same as a 5xx.
      if (attempt === 0) { attempt++; await sleep(retryDelayMs); continue; }
      throw err;
    }
    if (r.ok) {
      let id: string | null = null;
      try { id = ((await r.json()) as any)?.id ?? null; } catch { /* empty or non-JSON body */ }
      return { id };
    }
    const text = await r.text().catch(() => "");
    if (attempt === 0 && shouldRetry(r.status)) {
      attempt++;
      await sleep(retryDelayMs);
      continue;
    }
    throw new ResendError(r.status, text);
  }
}
