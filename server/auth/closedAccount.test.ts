/**
 * The hold on an account being deleted. Without it, a request on a token the 60-second cache still vouches for reruns
 * the profile upsert and writes the deleted users row back, email and all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";

const { supabaseAdmin } = await import("./supabaseAdmin");
const { holdClosedAccount, releaseClosedAccount, userFromRequest } = await import("./middleware");

(supabaseAdmin.auth as any).getUser = async (token: string) => ({ data: { user: { id: `user-of-${token}`, email: "a@example.com" } }, error: null });

const asked = (token: string) => userFromRequest({ headers: { authorization: `Bearer ${token}` } });

test("a held account reads as signed out, even with a token already in the cache", async () => {
  assert.equal((await asked("t1"))?.id, "user-of-t1", "cached now");
  holdClosedAccount("user-of-t1");
  assert.equal(await asked("t1"), null);
});

test("the hold covers every token that person holds, and nobody else", async () => {
  holdClosedAccount("user-of-t2");
  assert.equal(await asked("t2"), null);
  assert.equal((await asked("t3"))?.id, "user-of-t3");
});

test("released, the person can sign in and retry", async () => {
  holdClosedAccount("user-of-t4");
  assert.equal(await asked("t4"), null);
  releaseClosedAccount("user-of-t4");
  assert.equal((await asked("t4"))?.id, "user-of-t4");
});

test("a hold lasts the time it is given: a sign-in left behind is held far longer than the usual few minutes", async () => {
  holdClosedAccount("user-of-t5", 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await asked("t5"))?.id, "user-of-t5", "a 1 ms hold has lapsed");
  holdClosedAccount("user-of-t6", 24 * 60 * 60_000);
  assert.equal(await asked("t6"), null);
  releaseClosedAccount("user-of-t6");
});

test("a Discord Activity token is refused before any lookup while the account is held", async () => {
  process.env.DISCORD_CLIENT_SECRET ??= "test-secret-for-activity-tokens-only";
  const { mintActivityToken } = await import("../discord/activitySession");
  const { db } = await import("../db");
  const { userDiscordLinks } = await import("../../shared/models/hostedDiscord");
  let lookups = 0;
  const real = db.select;
  const realExecute = db.execute;
  (db as any).execute = async () => [{ t: "user_discord_links" }];
  (db as any).select = () => {
    lookups++;
    return { from: (t: unknown) => ({ where: async () => (t === userDiscordLinks ? [{ userId: "activity-user", discordUserId: "d1", discordUsername: "d" }] : [{ id: "activity-user", email: "a@example.com" }]) }) };
  };
  try {
    const token = mintActivityToken("activity-user", "d1");
    assert.equal((await asked(token))?.id, "activity-user", "a token that is not held reads as the person");
    assert.equal(lookups, 2, "the Discord link, then the users row");
    holdClosedAccount("activity-user");
    assert.equal(await asked(token), null);
    assert.equal(lookups, 2, "held: refused without reading the link or the users table");
  } finally {
    (db as any).select = real;
    (db as any).execute = realExecute;
    releaseClosedAccount("activity-user");
  }
});
