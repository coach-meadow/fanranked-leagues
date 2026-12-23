import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { mintLiveTicket, verifyLiveTicket, mintDraftTicket, verifyDraftTicket, verifyTicket, LIVE_TICKET_TTL_MS } from "./liveToken";

const env = { TOKEN_ENCRYPTION_KEY: "test-key" } as NodeJS.ProcessEnv;
const NOW = 1_790_000_000_000;

test("a fresh ticket opens its own league for its own user", () => {
  const { ticket, expiresAt } = mintLiveTicket("user-1", "league-a", NOW, env);
  assert.equal(expiresAt, NOW + LIVE_TICKET_TTL_MS);
  assert.deepEqual(verifyLiveTicket(ticket, "league-a", NOW + 1000, env), { userId: "user-1" });
});

test("a ticket does not open another league", () => {
  const { ticket } = mintLiveTicket("user-1", "league-a", NOW, env);
  assert.equal(verifyLiveTicket(ticket, "league-b", NOW, env), null);
});

test("an expired ticket is refused", () => {
  const { ticket } = mintLiveTicket("user-1", "league-a", NOW, env);
  assert.equal(verifyLiveTicket(ticket, "league-a", NOW + LIVE_TICKET_TTL_MS + 1, env), null);
});

test("a tampered or foreign-key ticket is refused", () => {
  const { ticket } = mintLiveTicket("user-1", "league-a", NOW, env);
  const [prefix, payload, sig] = [ticket.slice(0, 5), ...ticket.slice(5).split(".")];
  const forged = Buffer.from(JSON.stringify({ u: "admin", l: "league-a", x: NOW + 60_000 })).toString("base64url");
  assert.equal(verifyLiveTicket(`${prefix}${forged}.${sig}`, "league-a", NOW, env), null);
  assert.equal(verifyLiveTicket(`${prefix}${payload}.${sig.slice(0, -2)}xx`, "league-a", NOW, env), null);
  assert.equal(verifyLiveTicket(ticket, "league-a", NOW, { TOKEN_ENCRYPTION_KEY: "other" } as NodeJS.ProcessEnv), null);
  assert.equal(verifyLiveTicket("Bearer abc", "league-a", NOW, env), null);
  assert.equal(verifyLiveTicket(undefined, "league-a", NOW, env), null);
});

test("a draft ticket opens its own draft, and a live-scores ticket and a draft ticket never cross", () => {
  const draft = mintDraftTicket("user-1", "draft-9", NOW, env).ticket;
  const live = mintLiveTicket("user-1", "draft-9", NOW, env).ticket; // same id on purpose
  assert.deepEqual(verifyDraftTicket(draft, "draft-9", NOW, env), { userId: "user-1" });
  assert.equal(verifyDraftTicket(draft, "draft-8", NOW, env), null);
  assert.equal(verifyLiveTicket(draft, "draft-9", NOW, env), null);
  assert.equal(verifyDraftTicket(live, "draft-9", NOW, env), null);
  assert.equal(verifyTicket("live", draft, "draft-9", NOW, env), null);
});

test("a payload marked draft but signed for live scores is refused by both", () => {
  // Signed exactly as the live signer would (same key, "live:" input), so only the payload purpose check stops it.
  const payload = Buffer.from(JSON.stringify({ p: "draft", u: "user-1", l: "x", x: NOW + 60_000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", "live:test-key").update(`live:${payload}`).digest("base64url");
  assert.equal(verifyLiveTicket(`frl1.${payload}.${sig}`, "x", NOW, env), null);
  assert.equal(verifyDraftTicket(`frl1.${payload}.${sig}`, "x", NOW, env), null);
});

test("expired and tampered draft tickets are refused", () => {
  const { ticket } = mintDraftTicket("user-1", "draft-9", NOW, env);
  assert.equal(verifyDraftTicket(ticket, "draft-9", NOW + LIVE_TICKET_TTL_MS + 1, env), null);
  const [, payload, sig] = ticket.split(".");
  const forged = Buffer.from(JSON.stringify({ p: "draft", u: "admin", l: "draft-9", x: NOW + 60_000 })).toString("base64url");
  assert.equal(verifyDraftTicket(`frl1.${forged}.${sig}`, "draft-9", NOW, env), null);
  assert.equal(verifyDraftTicket(`frl1.${payload}.${sig.slice(0, -2)}xx`, "draft-9", NOW, env), null);
});
