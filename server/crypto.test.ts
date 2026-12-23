import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// Force a deterministic key before importing the module under test so we
// exercise the real encryption path. Tests are run via `tsx --test`, so this
// file's top-level env mutation happens before the dynamic import below.
process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");

const { encryptToken, decryptToken, isEncryptionEnabled } = await import("./crypto");

test("encryption is enabled when a 32-byte key is configured", () => {
  assert.equal(isEncryptionEnabled(), true);
});

test("round-trip: a plaintext encrypts then decrypts to itself", () => {
  const plain = "oauth-access-token-abc123";
  const enc = encryptToken(plain);
  assert.notEqual(enc, plain, "ciphertext must differ from plaintext");
  assert.ok(enc.startsWith("v1:"), "ciphertext uses v1 prefix");
  assert.equal(decryptToken(enc), plain);
});

test("different encryptions of the same plaintext produce different ciphertexts", () => {
  // Because a random IV is used per call. This is important: two identical
  // tokens must not be linkable on the wire or in a leaked DB dump.
  const plain = "same-token";
  const a = encryptToken(plain);
  const b = encryptToken(plain);
  assert.notEqual(a, b);
  assert.equal(decryptToken(a), plain);
  assert.equal(decryptToken(b), plain);
});

test("legacy plaintext reads pass through untouched", () => {
  // Backwards compatibility: rows written before encryption must still be
  // readable. Any string that does not start with 'v1:' is returned as-is.
  assert.equal(decryptToken("legacy-plaintext-token"), "legacy-plaintext-token");
  assert.equal(decryptToken(""), "");
});

test("tampered ciphertext is rejected by GCM auth tag", () => {
  const enc = encryptToken("secret");
  const parts = enc.split(":");
  // Flip a bit in the ciphertext portion (last segment)
  const ct = parts[3];
  const tamperedCt = ct.slice(0, -1) + (ct.endsWith("A") ? "B" : "A");
  const tampered = [parts[0], parts[1], parts[2], tamperedCt].join(":");
  assert.throws(() => decryptToken(tampered));
});

test("malformed v1 envelope is rejected", () => {
  assert.throws(() => decryptToken("v1:onlyonepart"));
  assert.throws(() => decryptToken("v1:a:b")); // missing ciphertext segment
});
