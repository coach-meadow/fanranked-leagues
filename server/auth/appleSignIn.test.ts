/**
 * Sign in with Apple on the website (Nov 2026). The server side is the switch and nothing else:
 * GET /api/auth/config answers { appleSignIn } from WEB_APPLE_SIGNIN, off by default. The token check and the users-row
 * upsert are the ones Google and the email code use; these tests pin that an Apple session goes through them as is:
 * a Hide My Email address is stored as the address, a web sign-in arrives with no name (Apple gives Supabase none on
 * the web), and a later sign-in without the name keeps the one the app saved. Supabase is stubbed; the users table
 * lives in the pglite test database.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { createTestDb } from "../hosted/testDb";

delete process.env.WEB_APPLE_SIGNIN;
process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";

const { db, client } = await createTestDb();
mock.module("../db.ts", { namedExports: { db } });
mock.module("../activity/tracker.ts", { namedExports: { noteActivity: () => {} } });

/** Bearer token -> the Supabase user getUser returns for it. */
const sessions = new Map<string, Record<string, unknown>>();
mock.module("./supabaseAdmin.ts", {
  namedExports: {
    supabaseAdmin: {
      auth: {
        getUser: async (token: string) => {
          const user = sessions.get(token);
          return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } };
        },
      },
    },
  },
});

// The users table from its Drizzle model, so the upsert's insert (which names every model column) matches prod's.
const { users } = await import("../../shared/models/auth");
const columns = getTableConfig(users).columns.map((c) =>
  `${c.name} ${c.getSQLType()}${c.primary ? " PRIMARY KEY" : ""}${c.isUnique ? " UNIQUE" : ""}${c.getSQLType().startsWith("timestamp") && c.hasDefault ? " DEFAULT now()" : ""}`);
await client.exec(`CREATE TABLE IF NOT EXISTS users (${columns.join(", ")})`);

const express = (await import("express")).default;
const { setupAuth } = await import("./middleware");
const { registerAuthRoutes, authConfig } = await import("./routes");
const { env } = await import("../config");

const app = express();
await setupAuth(app);
registerAuthRoutes(app);
app.get("/whoami", (req, res) => res.json(req.user ?? null));
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(() => { server.close(); void client.close(); });

const get = async (path: string, token?: string) => {
  const res = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: await res.json() };
};
const row = async (id: string) =>
  ((await db.execute(sql`select email, first_name, last_name, profile_image_url from users where id = ${id}`)).rows[0] ?? null) as
    { email: string | null; first_name: string | null; last_name: string | null; profile_image_url: string | null } | null;

/** A Supabase user the way the Apple provider makes one: provider "apple", Apple's `sub` as provider_id, no picture. */
function appleUser(id: string, email: string, extraMeta: Record<string, unknown> = {}) {
  return {
    id,
    email,
    email_confirmed_at: "2026-11-08T00:00:00Z",
    app_metadata: { provider: "apple", providers: ["apple"] },
    user_metadata: { iss: "https://appleid.apple.com", sub: `001234.${id}`, provider_id: `001234.${id}`, email, email_verified: true, ...extraMeta },
  };
}

test("WEB_APPLE_SIGNIN is declared and off by default; the config route says so", async () => {
  assert.equal(env.WEB_APPLE_SIGNIN, false, "unset reads as false, not undefined");
  assert.deepEqual(await get("/api/auth/config"), { status: 200, body: { appleSignIn: false } });
});

test("the config route turns on only for true, and needs no sign-in", async () => {
  const e = env as { WEB_APPLE_SIGNIN?: boolean };
  try {
    e.WEB_APPLE_SIGNIN = true;
    assert.deepEqual(await get("/api/auth/config"), { status: 200, body: { appleSignIn: true } });
    assert.deepEqual((await get("/api/auth/config", "not-a-real-token")).body, { appleSignIn: true }, "a bad token is still answered");
  } finally {
    e.WEB_APPLE_SIGNIN = false;
  }
  assert.deepEqual((await get("/api/auth/config")).body, { appleSignIn: false });
  assert.deepEqual(authConfig({}), { appleSignIn: false });
  assert.deepEqual(authConfig({ WEB_APPLE_SIGNIN: undefined }), { appleSignIn: false });
});

test("a web Apple sign-in with Hide My Email: signed in, the relay address stored, no name", async () => {
  const relay = "k7x2q9zz4m@privaterelay.appleid.com";
  sessions.set("tok-web-1", appleUser("apple-web", relay));
  assert.deepEqual(await get("/whoami", "tok-web-1"), { status: 200, body: { id: "apple-web", email: relay } });
  assert.deepEqual(await row("apple-web"), { email: relay, first_name: null, last_name: null, profile_image_url: null });
});

test("the app saves the name on the first sign-in; a later web sign-in without it keeps it", async () => {
  const email = "abcd1234@private.icloud.com";
  // First sign-in on the phone: the app writes full_name into the Supabase user.
  sessions.set("tok-app-1", appleUser("apple-both", email, { full_name: "Jane Q Doe", given_name: "Jane", family_name: "Q Doe" }));
  assert.equal((await get("/whoami", "tok-app-1")).body.id, "apple-both");
  assert.deepEqual(await row("apple-both"), { email, first_name: "Jane", last_name: "Q Doe", profile_image_url: null });

  // Later, on the website: Apple sends no name, so the token carries none. Same Supabase user, same row, name kept.
  sessions.set("tok-web-2", appleUser("apple-both", email));
  assert.deepEqual((await get("/whoami", "tok-web-2")).body, { id: "apple-both", email });
  assert.deepEqual(await row("apple-both"), { email, first_name: "Jane", last_name: "Q Doe", profile_image_url: null });
});

test("a real address shared through Apple is stored as given", async () => {
  sessions.set("tok-real", appleUser("apple-real", "fan@example.com"));
  assert.equal((await get("/whoami", "tok-real")).status, 200);
  assert.deepEqual(await row("apple-real"), { email: "fan@example.com", first_name: null, last_name: null, profile_image_url: null });
});

test("a token Supabase rejects signs nobody in and writes nothing", async () => {
  assert.deepEqual(await get("/whoami", "tok-unknown"), { status: 200, body: null });
  const n = (await db.execute(sql`select count(*)::int as n from users`)).rows[0].n;
  assert.equal(n, 3);
});
