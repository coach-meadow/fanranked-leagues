import { test, after } from "node:test";
import assert from "node:assert/strict";
import { discordRequest, setDiscordApiFetch, DiscordApiError, BOT_PERMISSIONS, canManageGuild, botInstallUrl, isGuildMember, getChannelMessages, deleteMessage, deleteWebhookMessage, addOwnReaction, removeOwnReaction, getReactionUsers, executeWebhook, createWebhook, webhookName, type FetchLike } from "./api";

const cfg = { clientId: "1", clientSecret: "s", botToken: "tok", publicKey: null, siteUrl: "https://league.example.com" };
after(() => setDiscordApiFetch(null));

function fake(responses: { status: number; body?: any }[]): { calls: { url: string; init: any }[]; fetch: FetchLike } {
  const calls: { url: string; init: any }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { status: 500 };
    return { status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => (r.body === undefined ? "" : JSON.stringify(r.body)), headers: { get: () => null } };
  };
  return { calls, fetch };
}

test("bot calls carry the token and JSON body, and parse the answer", async () => {
  const f = fake([{ status: 200, body: { id: "9" } }]);
  setDiscordApiFetch(f.fetch);
  const r = await discordRequest("POST", "/channels/5/messages", { body: { content: "hi" } }, cfg);
  assert.deepEqual(r, { id: "9" });
  assert.equal(f.calls[0].url, "https://discord.com/api/v10/channels/5/messages");
  assert.equal(f.calls[0].init.headers.authorization, "Bot tok");
  assert.equal(JSON.parse(f.calls[0].init.body).content, "hi");
  assert.equal(JSON.parse(f.calls[0].init.body).allowed_mentions, undefined);
});

test("one retry on 429 honoring retry_after, then the error surfaces", async () => {
  const f = fake([{ status: 429, body: { retry_after: 0.3 } }, { status: 200, body: { ok: 1 } }]);
  setDiscordApiFetch(f.fetch);
  const t0 = Date.now();
  assert.deepEqual(await discordRequest("GET", "/x", {}, cfg), { ok: 1 });
  assert.ok(Date.now() - t0 >= 250);
  assert.equal(f.calls.length, 2);
  const g = fake([{ status: 403, body: { code: 50007, message: "Cannot send messages to this user" } }]);
  setDiscordApiFetch(g.fetch);
  await assert.rejects(discordRequest("POST", "/y", {}, cfg), (e: any) => e instanceof DiscordApiError && e.status === 403 && e.code === 50007 && e.gone);
});

test("unconfigured bot calls fail fast; bearer and none skip the bot token", async () => {
  await assert.rejects(discordRequest("GET", "/x", {}, null), /not configured/);
  const f = fake([{ status: 200, body: {} }, { status: 200, body: {} }]);
  setDiscordApiFetch(f.fetch);
  await discordRequest("GET", "/users/@me", { auth: { bearer: "abc" } }, null);
  await discordRequest("POST", "/oauth2/token", { auth: "none", body: new URLSearchParams({ a: "1" }) }, null);
  assert.equal(f.calls[0].init.headers.authorization, "Bearer abc");
  assert.equal(f.calls[1].init.headers.authorization, undefined);
  assert.equal(f.calls[1].init.headers["content-type"], "application/x-www-form-urlencoded");
});

test("permission bitfield and install URL", () => {
  const p = BigInt(BOT_PERMISSIONS);
  for (const bit of [4, 6, 10, 11, 13, 14, 15, 16, 28, 29, 35, 38]) assert.ok((p & (1n << BigInt(bit))) !== 0n, `bit ${bit}`); // 6 Add Reactions and 13 Manage Messages joined Nov 9 2026
  assert.equal(canManageGuild("32"), true);
  assert.equal(canManageGuild("8"), true);
  assert.equal(canManageGuild("1024"), false);
  const u = new URL(botInstallUrl(cfg, BOT_PERMISSIONS, "77"));
  assert.equal(u.searchParams.get("scope"), "bot applications.commands");
  assert.equal(u.searchParams.get("guild_id"), "77");
});

test("the install link returns to our callback only when a state is given, and the bot asks to invite and rename members", () => {
  const plain = new URL(botInstallUrl(cfg, BOT_PERMISSIONS, "42"));
  assert.equal(plain.searchParams.get("guild_id"), "42");
  assert.equal(plain.searchParams.get("redirect_uri"), null);
  assert.equal(plain.searchParams.get("response_type"), null);
  const back = new URL(botInstallUrl(cfg, BOT_PERMISSIONS, "42", "abc.def"));
  assert.equal(back.searchParams.get("redirect_uri"), "https://league.example.com/api/discord/callback");
  assert.equal(back.searchParams.get("response_type"), "code");
  assert.equal(back.searchParams.get("state"), "abc.def");
  assert.equal(back.searchParams.get("scope"), "bot applications.commands");
  const p = BigInt(BOT_PERMISSIONS);
  assert.notEqual(p & 0x1n, 0n, "Create Instant Invite (guilds.join)");
  assert.notEqual(p & 0x8000000n, 0n, "Manage Nicknames");
  assert.notEqual(p & 0x10n, 0n, "Manage Channels");
  assert.notEqual(p & 0x20000000n, 0n, "Manage Webhooks");
});

test("a 404 on the member lookup means not in the server; other errors surface", async () => {
  const f = fake([{ status: 404, body: { code: 10007, message: "Unknown Member" } }, { status: 200, body: { user: { id: "u" } } }, { status: 500, body: {} }]);
  setDiscordApiFetch(f.fetch);
  process.env.DISCORD_CLIENT_ID = "1"; process.env.DISCORD_CLIENT_SECRET = "s"; process.env.DISCORD_BOT_TOKEN = "t";
  assert.equal(await isGuildMember("g", "u"), false);
  assert.equal(await isGuildMember("g", "u"), true);
  await assert.rejects(() => isGuildMember("g", "u"), DiscordApiError);
  delete process.env.DISCORD_CLIENT_ID; delete process.env.DISCORD_CLIENT_SECRET; delete process.env.DISCORD_BOT_TOKEN;
});

test("the chat bridge's calls: history, deletes and the bot's own reactions (Nov 9 2026)", async () => {
  process.env.DISCORD_CLIENT_ID = "1"; process.env.DISCORD_CLIENT_SECRET = "s"; process.env.DISCORD_BOT_TOKEN = "t";
  const f = fake([{ status: 200, body: [{ id: "9", channel_id: "5" }] }, { status: 204 }, { status: 204 }, { status: 204 }, { status: 204 }, { status: 200, body: [{ id: "u1" }] }, { status: 200, body: { id: "m", channel_id: "5" } }]);
  setDiscordApiFetch(f.fetch);
  assert.deepEqual(await getChannelMessages("5", { after: "8", limit: 500 }), [{ id: "9", channel_id: "5" }]);
  await deleteMessage("5", "9");
  await deleteWebhookMessage("w", "tok", "9");
  await addOwnReaction("5", "9", "\u{1F44D}");
  await removeOwnReaction("5", "9", "\u{1F44D}");
  assert.deepEqual(await getReactionUsers("5", "9", "\u{1F525}"), [{ id: "u1" }]);
  await executeWebhook("w", "tok", { content: "<@1> hi", allowed_mentions: { parse: [], users: ["1"], roles: [] } });
  const at = (i: number) => `${f.calls[i].init.method} ${f.calls[i].url.replace("https://discord.com/api/v10", "")}`;
  assert.equal(at(0), "GET /channels/5/messages?after=8&limit=100", "a page is never more than Discord's hundred");
  assert.equal(at(1), "DELETE /channels/5/messages/9");
  assert.equal(at(2), "DELETE /webhooks/w/tok/messages/9");
  assert.equal(f.calls[2].init.headers.authorization, undefined, "the webhook's token is its permission");
  assert.equal(at(3), "PUT /channels/5/messages/9/reactions/%F0%9F%91%8D/@me");
  assert.equal(at(4), "DELETE /channels/5/messages/9/reactions/%F0%9F%91%8D/@me");
  assert.equal(at(5), "GET /channels/5/messages/9/reactions/%F0%9F%94%A5?limit=100");
  assert.deepEqual(JSON.parse(f.calls[6].init.body).allowed_mentions, { parse: [], users: ["1"], roles: [] }, "a chat line pings only the members it names");
  delete process.env.DISCORD_CLIENT_ID; delete process.env.DISCORD_CLIENT_SECRET; delete process.env.DISCORD_BOT_TOKEN;
});

test("a webhook's name never holds a word Discord refuses, and an ordinary name is untouched", async () => {
  assert.equal(webhookName("Fantasy Baseball Leagues"), "Fantasy Baseball Leagues");
  assert.equal(webhookName("Elm Street Discord League"), "Elm Street D-iscord League");
  assert.equal(webhookName("CLYDE's League"), "C-LYDE's League");
  assert.ok(!/discord|clyde/i.test(webhookName("discorddiscord clydeCLYDE")));
  assert.equal(webhookName("x".repeat(200)).length, 80);
  process.env.DISCORD_CLIENT_ID = "1"; process.env.DISCORD_CLIENT_SECRET = "s"; process.env.DISCORD_BOT_TOKEN = "tok";
  const f = fake([{ status: 200, body: { id: "w", token: "t" } }, { status: 200, body: { id: "9" } }]);
  setDiscordApiFetch(f.fetch);
  await createWebhook("5", "Our Discord");
  await executeWebhook("w", "t", { content: "hi", username: "Clyde Street" });
  assert.equal(JSON.parse(f.calls[0].init.body).name, "Our D-iscord");
  assert.equal(JSON.parse(f.calls[1].init.body).username, "C-lyde Street");
  delete process.env.DISCORD_CLIENT_ID; delete process.env.DISCORD_CLIENT_SECRET; delete process.env.DISCORD_BOT_TOKEN;
});
