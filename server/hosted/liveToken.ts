/**
 * Live stream tickets. EventSource cannot send an Authorization
 * header and the site authenticates with Supabase bearer tokens, not cookies,
 * so the client first POSTs (bearer) for a ticket bound to one user and one
 * scope, then opens the stream with ?t=<ticket>. The ticket only OPENS a
 * stream: two minutes to use it, checked once at connect. A reconnect asks
 * for a new one, so a ticket that leaks into a log is stale by the time
 * anyone reads it, and it never works for another scope or as an API bearer.
 *
 * Two purposes share the signer:
 *   "live"  - GET /api/hosted/leagues/:id/live and GET /api/football/leagues/:id/live, scope = league id
 *   "draft" - GET /api/hosted/drafts/:id/stream, scope = draft id
 * The purpose is mixed into the HMAC input and carried in the payload, so a
 * live-scores ticket cannot open a draft stream and a draft ticket cannot
 * open live scores, even if the two ids were ever equal.
 *
 * Format "frl1.<payload>.<sig>", HMAC-SHA256 over {p, u, l, x, v?}. `v` (admin draft room,
 * Sep 27 2026) is the admin context the ticket was minted under ("admin" spectator,
 * "commissioner" view-as, or a franchise id in manager view-as); it is signed with the
 * rest, so the stream can trust it without the view-as header EventSource cannot send. The key is
 * TOKEN_ENCRYPTION_KEY (shared by every instance, so a second instance would
 * accept the first one's tickets), else a random per-process key.
 */
import crypto from "crypto";
import { signJson, verifyJson } from "../lib/signedToken";

export const LIVE_TICKET_PREFIX = "frl1.";
export const LIVE_TICKET_TTL_MS = 2 * 60_000;

export type TicketPurpose = "live" | "draft";

let processKey: string | null = null;
function key(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TOKEN_ENCRYPTION_KEY) return `live:${env.TOKEN_ENCRYPTION_KEY}`;
  if (!processKey) processKey = crypto.randomBytes(32).toString("hex");
  return processKey;
}

export function mintTicket(purpose: TicketPurpose, userId: string, scopeId: string, now = Date.now(), env?: NodeJS.ProcessEnv, va?: string | null): { ticket: string; expiresAt: number } {
  const expiresAt = now + LIVE_TICKET_TTL_MS;
  const signed = signJson({ p: purpose, u: userId, l: scopeId, x: expiresAt, ...(va ? { v: String(va).slice(0, 64) } : {}) }, key(env), purpose);
  return { ticket: `${LIVE_TICKET_PREFIX}${signed}`, expiresAt };
}

/** The user the ticket was issued to, when it is genuine, unexpired, for this purpose and for this scope. */
export function verifyTicket(purpose: TicketPurpose, ticket: unknown, scopeId: string, now = Date.now(), env?: NodeJS.ProcessEnv): { userId: string; va?: string } | null {
  if (typeof ticket !== "string" || !ticket.startsWith(LIVE_TICKET_PREFIX)) return null;
  const j: any = verifyJson(ticket.slice(LIVE_TICKET_PREFIX.length), key(env), purpose);
  if (!j || j.p !== purpose || typeof j.u !== "string" || typeof j.l !== "string" || typeof j.x !== "number") return null;
  if (now > j.x || j.l !== scopeId) return null;
  return typeof j.v === "string" && j.v ? { userId: j.u, va: j.v } : { userId: j.u };
}

/** Live scores: a ticket for one user and one league. */
export const mintLiveTicket = (userId: string, leagueId: string, now = Date.now(), env?: NodeJS.ProcessEnv) =>
  mintTicket("live", userId, leagueId, now, env);
export const verifyLiveTicket = (ticket: unknown, leagueId: string, now = Date.now(), env?: NodeJS.ProcessEnv) =>
  verifyTicket("live", ticket, leagueId, now, env);

/** Draft room: a ticket for one user and one draft; `va` carries an admin's context (see the header). */
export const mintDraftTicket = (userId: string, draftId: string, now = Date.now(), env?: NodeJS.ProcessEnv, va?: string | null) =>
  mintTicket("draft", userId, draftId, now, env, va);
export const verifyDraftTicket = (ticket: unknown, draftId: string, now = Date.now(), env?: NodeJS.ProcessEnv) =>
  verifyTicket("draft", ticket, draftId, now, env);
