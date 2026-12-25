/**
 * The setup's Choose Member Notices step: keys tried on Discord and Resend before they are kept, and at work the moment
 * they are, with the league's real notice sender on a new site's database. Discord and Resend are stand-ins; the bot is
 * one that only writes down which keys it started with. `x-user` stands in for a signed-in member.
 */
import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
process.env.TOKEN_ENCRYPTION_KEY = "0".repeat(64);
process.env.PUBLIC_SITE_URL = "https://elm.example.com";
for (const name of ["ADMIN_EMAILS", "RESEND_API_KEY", "EMAIL_FROM", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY"]) delete process.env[name];

const pg = new TestPg();
await buildNewDatabase({ exec: (sql) => pg.exec(sql), rows: async (sql) => (await pg.query<Record<string, unknown>>(sql)).rows });
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg), pool: {} } });
/** The bot token each start signed in with, and "out" for each stop. */
const bot: string[] = [];
mock.module("../../server/discord/bot.ts", { namedExports: {
  startDiscordBot: () => void bot.push(process.env.DISCORD_BOT_TOKEN ?? "none"), stopDiscordBot: () => void bot.push("out"),
  discordBotStatus: () => ({ running: false, connected: false, messageContent: false }),
} });

// The build puts the site's own sender in place of Fantasy Baseball Leagues's (script/league-site/buildServer.ts).
mock.module("../../server/email/brand.ts", { namedExports: { ...await import("../../league-site/server/swaps/brand") } });

const express = (await import("express")).default;
const { setupRoutes } = await import("../../league-site/server/setup/routes");
const { ensureBrowserAlerts } = await import("../../league-site/server/setup/notices");
const { readDiscordKeys, readEmailKeys } = await import("../../league-site/server/setup/noticeKeys");
const { loadSiteSettings, saveSiteSettings } = await import("../../league-site/server/settings");
const { registerHostedNotifySender, EMAIL_SKIPPED_NO_KEY } = await import("../../server/hosted/notifySender");
const { default: inboxRoutes } = await import("../../server/routes/hostedInbox.routes");
const { setDiscordApiFetch } = await import("../../server/discord/api");
const { default: webpush } = await import("web-push");

const APP = { id: "123456789012345678", name: "Elm Bot", verify_key: "a".repeat(64), flags: 1 << 19, redirect_uris: ["https://elm.example.com/api/discord/callback"], interactions_endpoint_url: null as string | null };
const KEYS = { clientId: APP.id, clientSecret: "shh", botToken: "tok.en" };
let app = APP;
const discord = async (url: string, init: { headers: Record<string, string>; body?: string }) => {
  const say = (status: number, body: unknown) => ({ status, ok: status < 400, text: async () => JSON.stringify(body) });
  if (url.endsWith("/applications/@me")) return init.headers.authorization === "Bot tok.en" ? say(200, app) : say(401, { message: "401: Unauthorized", code: 0 });
  if (url.endsWith("/oauth2/token")) return new URLSearchParams(init.body).get("client_secret") === "shh" ? say(200, { access_token: "x" }) : say(401, { error: "invalid_client" });
  throw new TypeError("offline");
};
/** What Resend was asked to send, and what it answers. */
interface Mail { from: string; to: string[]; subject: string; reply_to?: string }
let mails: Mail[] = [];
let resend: { status: number; body: unknown } = { status: 200, body: { id: "m1" } };
const realFetch = globalThis.fetch;

let server: Server, base: string;
const call = async (method: string, path: string, body?: unknown, user = "boss") => {
  const r = await realFetch(base + path, { method, headers: { "content-type": "application/json", "x-user": user }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text) };
};
const NOTICES = "/api/setup/notices";

before(async () => {
  await pg.exec("insert into users (id, email) values ('boss', 'boss@example.com'), ('member', 'member@example.com')");
  await saveSiteSettings({ name: "Elm Street", adminEmails: ["boss@example.com"] });
  setDiscordApiFetch(discord);
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(String(url), "https://api.resend.com/emails", "nothing else is called");
    mails.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(resend.body), { status: resend.status });
  });
  const site = express();
  site.use(express.json());
  site.use((req, _res, next) => { const id = req.headers["x-user"]; if (id) (req as any).user = { id, email: `${id}@example.com` }; next(); });
  site.use(setupRoutes({ isBuilt: () => true, restore: async () => { throw new Error("not here"); }, build: async () => {}, loadPlayers: () => {} }));
  site.use(inboxRoutes);
  await new Promise<void>((r) => { server = site.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); setDiscordApiFetch(null); mock.restoreAll(); await pg.close(); });
beforeEach(() => { app = APP; mails = []; bot.length = 0; resend = { status: 200, body: { id: "m1" } }; });

test("only the site's admins see or change how members are told things", async () => {
  for (const [method, path] of [["GET", ""], ["PUT", "/discord"], ["DELETE", "/discord"], ["PUT", "/email"], ["DELETE", "/email"], ["POST", "/alerts/test"]]) assert.equal((await call(method, NOTICES + path, undefined, "member")).status, 403, `${method} ${path}`);
});

test("browser alerts: the site's own keys turn on the league pages' push controls", async () => {
  assert.equal((await call("GET", "/api/hosted/push/config")).json.enabled, false);
  await ensureBrowserAlerts();
  const { json } = await call("GET", "/api/hosted/push/config");
  assert.equal(json.enabled, true);
  assert.equal(json.email, false, "no email choices until the site can send one");
  const first = json.publicKey;
  await ensureBrowserAlerts();
  assert.equal((await call("GET", "/api/hosted/push/config")).json.publicKey, first, "made once: a new key would cut off every browser");
  assert.equal((await call("GET", NOTICES)).json.alerts.on, true);
});

test("Discord: keys that work are kept, the bot starts with them, and no key is ever sent back", async () => {
  const saved = await call("PUT", `${NOTICES}/discord`, KEYS);
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual([saved.json.appName, saved.json.todo], ["Elm Bot", []]);
  assert.deepEqual(bot, ["out", "tok.en"]);
  const seen = await call("GET", NOTICES);
  assert.deepEqual({ ...seen.json.discord, inviteUrl: "" }, { on: true, onHost: false, connected: false, redirectUrl: APP.redirect_uris[0], interactionsUrl: null, inviteUrl: "" });
  assert.match(seen.json.discord.inviteUrl, /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=123456789012345678&scope=bot/);
  for (const key of ["shh", "tok.en"]) assert.ok(!seen.text.includes(key) && !saved.text.includes(key));
  assert.equal(process.env.DISCORD_PUBLIC_KEY, APP.verify_key, "Discord tells the public key itself");
  assert.equal((await call("GET", "/api/setup")).json.steps.find((s: any) => s.id === "notices").result, "Browser Alerts, Discord");

  bot.length = 0;
  assert.equal((await call("DELETE", `${NOTICES}/discord`)).json.discord.on, false);
  assert.deepEqual([bot, process.env.DISCORD_BOT_TOKEN], [["out"], undefined]);
  await loadSiteSettings();
  assert.equal((await call("GET", NOTICES)).json.discord.on, false, "still off after a restart");
});

test("Discord: each wrong key is named, and nothing is saved", async () => {
  const says = async (change: Record<string, unknown>, what: RegExp) => {
    const r = await call("PUT", `${NOTICES}/discord`, { ...KEYS, ...change });
    assert.equal(r.status, 400, r.text);
    assert.match(r.json.error, what);
  };
  await says({ botToken: "old" }, /bot token/);
  await says({ clientSecret: "wrong" }, /Client Secret/);
  await says({ clientId: "999999999999999999" }, /different Discord app/);
  await says({ publicKey: "b".repeat(64) }, /Public Key/);
  assert.deepEqual([bot, (await call("GET", NOTICES)).json.discord.on], [[], false]);
  assert.throws(() => readDiscordKeys({ ...KEYS, clientId: "Elm Bot" }), /Application ID/);
  assert.equal(readDiscordKeys({ ...KEYS, botToken: "Bot tok.en " }).botToken, "tok.en");
});

test("Discord: what is left to do on its page is listed, the keys kept all the same", async () => {
  app = { ...APP, flags: 0, redirect_uris: [], interactions_endpoint_url: "https://elm.example.com/x" };
  const { json } = await call("PUT", `${NOTICES}/discord`, KEYS);
  assert.equal(json.discord.on, true);
  assert.match(json.todo.join("\n"), /Redirects: https:\/\/elm\.example\.com\/api\/discord\/callback\n.*Message Content Intent.*\n.*Interactions Endpoint URL/);
  await call("DELETE", `${NOTICES}/discord`);
});

test("email: a wrong key or an unverified domain is said in plain words, and nothing is saved", async () => {
  const says = async (status: number, message: string, what: RegExp) => {
    resend = { status, body: { message } };
    const r = await call("PUT", `${NOTICES}/email`, { apiKey: "re_1", from: "league@elm.example.com" });
    assert.match(r.json.error, what);
    assert.ok(r.status >= 400);
  };
  await says(401, "API key is invalid", /does not accept that key/);
  await says(403, "The elm.example.com domain is not verified. Please, add and verify your domain", /not verified elm\.example\.com/);
  await says(500, "oops", /trouble/);
  assert.equal((await call("GET", NOTICES)).json.email.on, false);
  assert.throws(() => readEmailKeys({ apiKey: "re_1", from: "onboarding@resend.dev" }, "Elm"), /only reaches your own inbox/);
  assert.throws(() => readEmailKeys({ apiKey: "abc", from: "a@b.com" }, "Elm"), /starts with re_/);
  assert.equal(readEmailKeys({ apiKey: "re_1", from: "The Elms <a@b.com>" }, "Elm").from, '"The Elms" <a@b.com>');
});

test("notices go out with no email set up, and by email from the site's own address the moment there is", async () => {
  const sender = registerHostedNotifySender(drizzle(pg) as never);
  try {
    const notice = async (id: string) => {
      await pg.query("insert into hosted_notifications (id, user_id, type, payload, scheduled_at) values ($1, 'member', 'commish_message', '{\"subject\":\"Hi\",\"body\":\"Draft day\"}', now() - interval '1 minute')", [id]);
      await sender.tick();
      return (await pg.query<{ status: string; error: string | null }>("select status, error from hosted_notifications where id = $1", [id])).rows[0];
    };
    const one = await notice("00000000-0000-4000-8000-000000000001");
    assert.equal(one.status, "sent");
    assert.ok(one.error === null || one.error === EMAIL_SKIPPED_NO_KEY, one.error ?? "");
    assert.equal(mails.length, 0);

    const saved = await call("PUT", `${NOTICES}/email`, { apiKey: "re_1", from: "league@elm.example.com" });
    assert.deepEqual([saved.status, saved.json.testedTo, saved.json.email], [200, "boss@example.com", { on: true, onHost: false, from: '"Elm Street" <league@elm.example.com>' }]);
    assert.ok(!saved.text.includes("re_1"));
    assert.deepEqual(mails.map((m) => m.to), [["boss@example.com"]]);
    assert.equal((await call("GET", "/api/hosted/push/config")).json.email, true);

    const two = await notice("00000000-0000-4000-8000-000000000002");
    assert.deepEqual(two, { status: "sent", error: null });
    assert.deepEqual([mails[1]?.to, mails[1]?.from, mails[1]?.reply_to], [["member@example.com"], '"Elm Street" <league@elm.example.com>', "boss@example.com"]);

    await call("DELETE", `${NOTICES}/email`);
    assert.equal((await notice("00000000-0000-4000-8000-000000000003")).status, "sent");
    assert.equal(mails.length, 2);
  } finally { sender.stop(); }
});

test("a test alert goes to the browsers its owner turned on, and says so when there are none", async () => {
  assert.match((await call("POST", `${NOTICES}/alerts/test`)).json.error, /Turn on alerts in this browser/);
  await pg.exec("insert into hosted_push_subscriptions (user_id, endpoint, p256dh, auth) values ('boss', 'https://fcm.googleapis.com/fcm/send/a', 'k', 'a')");
  const sent: string[] = [];
  mock.method(webpush, "sendNotification", async (_to: unknown, payload: string) => { sent.push(JSON.parse(payload).title); return {} as never; });
  assert.deepEqual((await call("POST", `${NOTICES}/alerts/test`)).json, { sent: 1 });
  assert.deepEqual(sent, ["Elm Street"]);
});

test("a site moved to a new host still starts: keys saved under the old encryption key are asked for again", async () => {
  await pg.exec("update league_site_settings set secrets = 'v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AAAA'");
  await loadSiteSettings();
  assert.equal((await call("GET", NOTICES)).json.alerts.on, false);
  await ensureBrowserAlerts();
  assert.equal((await call("GET", NOTICES)).json.alerts.on, true);
});
