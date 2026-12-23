import { test } from "node:test";
import assert from "node:assert/strict";
import { signState, verifyState, safeReturnTo, linkStartUrl, newLinkNonce, linkCookieMatches, LINK_COOKIE } from "./link";
import { bindingCookieValue } from "../lib/browserBindingCookie";

const env = { TOKEN_ENCRYPTION_KEY: "test-key" } as NodeJS.ProcessEnv;

test("state round-trips and expires after ten minutes", () => {
  const now = 1_700_000_000_000;
  const s = signState({ userId: "u1", returnTo: "/leagues/fun/abc?tab=team", now }, env);
  assert.deepEqual(verifyState(s, now + 1000, env), { userId: "u1", returnTo: "/leagues/fun/abc?tab=team", leagueId: null, nonce: null, setup: false });
  assert.equal(verifyState(s, now + 11 * 60_000, env), null);
});

test("a tampered or foreign-key state is rejected", () => {
  const s = signState({ userId: "u1", returnTo: "/leagues" }, env);
  const [payload, sig] = s.split(".");
  assert.equal(verifyState(`${payload}x.${sig}`, Date.now(), env), null);
  assert.equal(verifyState(s, Date.now(), { TOKEN_ENCRYPTION_KEY: "other" } as any), null);
  assert.equal(verifyState("garbage", Date.now(), env), null);
});

test("returnTo only accepts same-site paths", () => {
  assert.equal(safeReturnTo("/leagues/fun/1?tab=team"), "/leagues/fun/1?tab=team");
  assert.equal(safeReturnTo("https://evil.example/x"), "/leagues");
  assert.equal(safeReturnTo("//evil.example"), "/leagues");
  assert.equal(safeReturnTo(42), "/leagues");
});

test("the authorize URL carries the client, scopes, callback and state", () => {
  const url = linkStartUrl("u1", "/leagues", { clientId: "123", clientSecret: "s", botToken: "b", publicKey: null, siteUrl: "https://league.example.com" });
  const u = new URL(url!);
  assert.equal(u.searchParams.get("client_id"), "123");
  assert.equal(u.searchParams.get("redirect_uri"), "https://league.example.com/api/discord/callback");
  assert.equal(u.searchParams.get("scope"), "identify guilds guilds.join");
  assert.ok(u.searchParams.get("state")?.includes("."));
  assert.equal(linkStartUrl("u1", "/leagues", null), null);
});

test("a bot-install state carries the league it is for; anything but a uuid is dropped", () => {
  const now = 1_700_000_000_000;
  const lid = "f8869650-c1f4-41e3-9f2b-3e616b75aa51";
  const s = signState({ userId: "u1", returnTo: "/leagues/fun/7?tab=settings", now, leagueId: lid }, env);
  assert.deepEqual(verifyState(s, now + 1000, env), { userId: "u1", returnTo: "/leagues/fun/7?tab=settings", leagueId: lid, nonce: null, setup: false });
  // An install the Connect a Discord Server flow started says so, and the callback connects nothing for it.
  assert.equal(verifyState(signState({ userId: "u1", returnTo: "/leagues/fun/7?tab=settings", leagueId: lid, setup: true, now }, env), now + 1000, env)?.setup, true);
  const bad = signState({ userId: "u1", returnTo: "/leagues", now, leagueId: "not-a-uuid" }, env);
  assert.equal(verifyState(bad, now + 1000, env)?.leagueId, null);
});

test("a link state carries the browser nonce; a malformed one is dropped", () => {
  const now = 1_700_000_000_000;
  const nonce = newLinkNonce();
  assert.match(nonce, /^[0-9a-f]{32}$/);
  assert.notEqual(newLinkNonce(), nonce);
  const s = signState({ userId: "u1", returnTo: "/leagues", now, nonce }, env);
  assert.equal(verifyState(s, now + 1000, env)?.nonce, nonce);
  const bad = signState({ userId: "u1", returnTo: "/leagues", now, nonce: "not-hex!" }, env);
  assert.equal(verifyState(bad, now + 1000, env)?.nonce, null);
});

test("the nonce cannot be swapped without breaking the signature", () => {
  const s = signState({ userId: "u1", returnTo: "/leagues", nonce: "a".repeat(32) }, env);
  const [payload, sig] = s.split(".");
  const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  const forged = Buffer.from(JSON.stringify({ ...j, n: "b".repeat(32) })).toString("base64url");
  assert.equal(verifyState(`${forged}.${sig}`, Date.now(), env), null);
});

test("the callback links only in the browser holding the cookie for the state's nonce", () => {
  const nonce = newLinkNonce();
  const cookie = `${LINK_COOKIE}=${bindingCookieValue(nonce)}`;
  assert.equal(linkCookieMatches(cookie, nonce), true);
  assert.equal(linkCookieMatches(`sb=1; ${cookie}; x=2`, nonce), true);
  // Another browser: no cookie, or a cookie from its own (different) link.
  assert.equal(linkCookieMatches(undefined, nonce), false);
  assert.equal(linkCookieMatches(`${LINK_COOKIE}=${bindingCookieValue(newLinkNonce())}`, nonce), false);
  // A state with no nonce (signed before Oct 3 2026, or a bot install) never links.
  assert.equal(linkCookieMatches(cookie, null), false);
  // The cookie holds a hash, so the raw nonce does not pass.
  assert.equal(linkCookieMatches(`${LINK_COOKIE}=${nonce}`, nonce), false);
});

test("the authorize URL's state carries the nonce it was given", () => {
  const nonce = newLinkNonce();
  const url = linkStartUrl("u1", "/leagues", { clientId: "123", clientSecret: "s", botToken: "b", publicKey: null, siteUrl: "https://league.example.com" }, nonce);
  const state = new URL(url!).searchParams.get("state")!;
  assert.equal(verifyState(state)?.nonce, nonce);
});
