import { test } from "node:test";
import assert from "node:assert/strict";
import { mintActivityToken, verifyActivityToken, isActivityToken } from "./activitySession";

const env = { TOKEN_ENCRYPTION_KEY: "k1" } as NodeJS.ProcessEnv;

test("an activity token round-trips, carries both ids, and expires after twelve hours", () => {
  const now = 1_800_000_000_000;
  const t = mintActivityToken("user-1", "308", now, env);
  assert.ok(isActivityToken(t));
  assert.deepEqual(verifyActivityToken(t, now + 1000, env), { userId: "user-1", discordUserId: "308", expiresAt: now + 12 * 3600_000 });
  assert.equal(verifyActivityToken(t, now + 13 * 3600_000, env), null);
});

test("a tampered token, a foreign key, or a Supabase JWT is rejected", () => {
  const t = mintActivityToken("user-1", "308", Date.now(), env);
  assert.equal(verifyActivityToken(t.slice(0, -2) + "zz", Date.now(), env), null);
  assert.equal(verifyActivityToken(t, Date.now(), { TOKEN_ENCRYPTION_KEY: "other" } as any), null);
  assert.equal(isActivityToken("eyJhbGciOiJIUzI1NiJ9.x.y"), false);
  assert.equal(verifyActivityToken("eyJhbGciOiJIUzI1NiJ9.x.y", Date.now(), env), null);
});
