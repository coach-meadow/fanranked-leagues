import { test } from "node:test";
import assert from "node:assert/strict";
import { signDraftTv, verifyDraftTv, draftTvPath, DRAFT_TV_TOKEN_LENGTH } from "./draftTvToken";

const KEY = "test-signing-key";
const DRAFT = "0b6f2d1e-3c4a-4e5f-8a9b-1c2d3e4f5a6b";
const OTHER = "9f8e7d6c-5b4a-4321-8fed-cba987654321";

test("draft TV token: 22 url-safe characters, the same every time for one draft and key", () => {
  const t = signDraftTv(DRAFT, KEY);
  assert.equal(t.length, DRAFT_TV_TOKEN_LENGTH);
  assert.match(t, /^[A-Za-z0-9_-]+$/);
  assert.equal(signDraftTv(DRAFT, KEY), t);
  assert.notEqual(signDraftTv(OTHER, KEY), t);
  assert.notEqual(signDraftTv(DRAFT, "another-key"), t);
});

test("draft TV token: verifies only for its own draft and key", () => {
  const t = signDraftTv(DRAFT, KEY);
  assert.equal(verifyDraftTv(DRAFT, t, KEY), true);
  assert.equal(verifyDraftTv(OTHER, t, KEY), false);
  assert.equal(verifyDraftTv(DRAFT, t, "another-key"), false);
  // One character changed, cut short, padded, or not a string at all.
  const flipped = (t[0] === "A" ? "B" : "A") + t.slice(1);
  assert.equal(verifyDraftTv(DRAFT, flipped, KEY), false);
  assert.equal(verifyDraftTv(DRAFT, t.slice(0, -1), KEY), false);
  assert.equal(verifyDraftTv(DRAFT, `${t}x`, KEY), false);
  assert.equal(verifyDraftTv(DRAFT, undefined, KEY), false);
  assert.equal(verifyDraftTv(DRAFT, [t], KEY), false);
  assert.equal(verifyDraftTv(DRAFT, "", KEY), false);
  assert.equal(verifyDraftTv(DRAFT, t, ""), false);
});

test("draft TV token: the purpose prefix keeps it apart from a plain HMAC of the id", async () => {
  const crypto = await import("crypto");
  const plain = crypto.createHmac("sha256", KEY).update(DRAFT).digest("base64url").slice(0, DRAFT_TV_TOKEN_LENGTH);
  assert.notEqual(signDraftTv(DRAFT, KEY), plain);
  assert.throws(() => signDraftTv(DRAFT, ""));
});

test("draft TV path: /draft-tv/<id>?k=<token>", () => {
  assert.equal(draftTvPath(DRAFT, KEY), `/draft-tv/${DRAFT}?k=${signDraftTv(DRAFT, KEY)}`);
});
