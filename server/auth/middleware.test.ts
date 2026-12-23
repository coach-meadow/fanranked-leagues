/**
 * Who a request is, on the paths beside the Supabase JWT branch of setupAuth: userFromRequest and the Discord
 * Activity token. An unconfirmed admin address never counts on any of them, and an Activity token ends with its link.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
process.env.DISCORD_CLIENT_SECRET ??= "test-secret-for-activity-tokens-only";
process.env.ADMIN_EMAILS = "boss@fanranked.com";

const { supabaseAdmin } = await import("./supabaseAdmin");
const { requestEmail, userFromRequest } = await import("./middleware");
const { mintActivityToken } = await import("../discord/activitySession");
const { db } = await import("../db");
const { userDiscordLinks } = await import("../../shared/models/hostedDiscord");

const CONFIRMED = "2026-01-01T00:00:00Z";
const asked = (token: string) => userFromRequest({ headers: { authorization: `Bearer ${token}` } });

test("requestEmail blanks an admin address the account never confirmed, and only that", () => {
  assert.equal(requestEmail({ email: "boss@fanranked.com", email_confirmed_at: undefined }), "");
  assert.equal(requestEmail({ email: "Boss@FanRanked.com", email_confirmed_at: undefined }), "", "the allowlist ignores case");
  assert.equal(requestEmail({ email: "boss@fanranked.com", email_confirmed_at: CONFIRMED }), "boss@fanranked.com");
  assert.equal(requestEmail({ email: "fan@example.com", email_confirmed_at: undefined }), "fan@example.com", "a member's own address is untouched");
  assert.equal(requestEmail({ email: undefined, email_confirmed_at: undefined }), "");
});

test("userFromRequest applies the same rule to a Supabase session", async () => {
  (supabaseAdmin.auth as any).getUser = async (token: string) => ({
    data: { user: { id: `user-of-${token}`, email: "boss@fanranked.com", email_confirmed_at: token === "confirmed" ? CONFIRMED : null } },
    error: null,
  });
  assert.equal((await asked("unconfirmed"))?.email, "");
  assert.equal((await asked("confirmed"))?.email, "boss@fanranked.com");
});

/** Stubs the link and users reads the Activity path makes. */
function fakeDb(link: { userId: string; discordUserId: string } | null, email: string, userId = link?.userId ?? "member") {
  const real = { select: db.select, execute: db.execute };
  (db as any).execute = async () => [{ t: "user_discord_links" }];
  (db as any).select = () => ({
    from: (t: unknown) => ({ where: async () => (t === userDiscordLinks ? (link ? [{ ...link, discordUsername: "d" }] : []) : [{ id: userId, email }]) }),
  });
  return () => { (db as any).select = real.select; (db as any).execute = real.execute; };
}

test("an Activity token works only while the Discord link it was minted for stands", async () => {
  const token = mintActivityToken("member", "discord-1");
  let restore = fakeDb({ userId: "member", discordUserId: "discord-1" }, "fan@example.com");
  try { assert.deepEqual(await asked(token), { id: "member", email: "fan@example.com" }); } finally { restore(); }

  restore = fakeDb(null, "fan@example.com");
  try { assert.equal(await asked(token), null, "unlinked: the token stops at once"); } finally { restore(); }

  restore = fakeDb({ userId: "member", discordUserId: "discord-2" }, "fan@example.com");
  try { assert.equal(await asked(token), null, "relinked to another Discord account: the old token stops"); } finally { restore(); }
});

test("an Activity session's admin address counts only once Supabase says it is confirmed", async () => {
  const restore = fakeDb({ userId: "member", discordUserId: "discord-1" }, "boss@fanranked.com");
  const realGet = supabaseAdmin.auth.admin.getUserById;
  let confirmed: string | null = null;
  let asks = 0;
  (supabaseAdmin.auth.admin as any).getUserById = async (id: string) => { asks++; return { data: { user: { id, email: "boss@fanranked.com", email_confirmed_at: confirmed } }, error: null }; };
  try {
    const token = mintActivityToken("member", "discord-1");
    assert.equal((await asked(token))?.email, "", "unconfirmed: blanked");
    confirmed = CONFIRMED;
    assert.equal((await asked(token))?.email, "boss@fanranked.com");
    assert.equal((await asked(token))?.email, "boss@fanranked.com");
    assert.equal(asks, 2, "a confirmed answer is remembered for a while");
    (supabaseAdmin.auth.admin as any).getUserById = async () => { throw new Error("down"); };
    const other = mintActivityToken("member", "discord-1", Date.now() + 1);
    assert.equal((await asked(other))?.email, "boss@fanranked.com", "the remembered answer still holds");
  } finally {
    (supabaseAdmin.auth.admin as any).getUserById = realGet;
    restore();
  }
});

test("an Activity session's admin address is blanked when Supabase cannot say", async () => {
  const restore = fakeDb({ userId: "member-2", discordUserId: "discord-9" }, "boss@fanranked.com");
  const realGet = supabaseAdmin.auth.admin.getUserById;
  (supabaseAdmin.auth.admin as any).getUserById = async () => { throw new Error("down"); };
  const realWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await asked(mintActivityToken("member-2", "discord-9")))?.email, "");
  } finally {
    console.warn = realWarn;
    (supabaseAdmin.auth.admin as any).getUserById = realGet;
    restore();
  }
});
