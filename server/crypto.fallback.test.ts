import { test } from "node:test";
import assert from "node:assert/strict";

// Ensure no key is set BEFORE importing the module under test, so the
// fallback (plaintext-write, pass-through-read) path is exercised. Separate
// file from crypto.test.ts because the module caches the key on first read.
delete process.env.TOKEN_ENCRYPTION_KEY;

const { encryptToken, decryptToken, isEncryptionEnabled } = await import("./crypto");

test("isEncryptionEnabled reports false when no key is configured", () => {
  assert.equal(isEncryptionEnabled(), false);
});

test("encryptToken returns plaintext unchanged when no key is configured", () => {
  // This is the intentional graceful-fallback path so local dev and unconfigured
  // deploys don't hard-crash. Production warns on boot (see server/index.ts).
  const plain = "no-key-configured";
  assert.equal(encryptToken(plain), plain);
});

test("decryptToken returns legacy plaintext rows unchanged even without a key", () => {
  assert.equal(decryptToken("old-plaintext"), "old-plaintext");
});

test("decryptToken throws if it encounters v1 ciphertext with no key", () => {
  // Contrived v1 envelope — without a key we can't decrypt, so we throw rather
  // than silently return garbage.
  assert.throws(() => decryptToken("v1:iv:tag:ct"));
});
