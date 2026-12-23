import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { setDiscordFetch, postToDiscord, mirrorSystemLine, mirrorChat, mirrorBoardThread, sendTestPost, discordStatus, discordGuildForSeat } from "./discord";
import { resetSchemaProbe } from "./schemaProbe";

const HOOK = "https://discord.com/api/webhooks/123456789012345678/abcDEF_ghi-JKL";
let uniq = 9996;

test("discord: posts honor the league's webhook and toggles, retry once on 429, and report status", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const calls: { url: string; body: any }[] = [];
  let next: { status: number; body?: string }[] = [];
  setDiscordFetch(async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const r = next.shift() ?? { status: 204 };
    return { status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => r.body ?? "" };
  });
  try {
    const [plain] = await d.insert(hostedLeagues).values({ name: "No Hook", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `dc-${uniq++}`, state: "in_season", settings: {} }).returning();
    assert.equal((await mirrorSystemLine(d, plain.id, "Alpha joined the league.")).reason, "not_configured");
    const [league] = await d.insert(hostedLeagues).values({ name: "Hooked", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `dc-${uniq++}`, state: "in_season", settings: { discord: { webhookUrl: HOOK, events: { waivers: false } } } }).returning();
    const r1 = await mirrorSystemLine(d, league.id, "Alpha offered Beta a trade: Soto for Witt.");
    assert.equal(r1.sent, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${HOOK}?wait=true`);
    assert.equal(calls[0].body.embeds[0].title, "Trade offered");
    assert.match(calls[0].body.embeds[0].description, /\[Open trades\]\(https:\/\/league\.example\.com\/leagues\/fun\/.*\?tab=league\)/);
    assert.equal(calls[0].body.embeds[0].footer.text, "Hooked");
    assert.equal(calls[0].body.components, undefined);
    assert.equal((await mirrorSystemLine(d, league.id, "Waivers ran: Alpha added Jung.")).reason, "event_off");
    assert.equal((await mirrorChat(d, league.id, "Alpha", "gg")).reason, "event_off");
    assert.equal(calls.length, 1);
    const rb = await mirrorBoardThread(d, league.id, { title: "Expand to 14?", body: "Thoughts?", author: "Alpha", poll: { options: ["yes", "no"] } });
    assert.equal(rb.sent, true);
    assert.equal(calls[1].body.embeds[0].title, "New poll: Expand to 14?");
    assert.match(calls[1].body.embeds[0].description, /Vote on the board/);
    next = [{ status: 429, body: JSON.stringify({ retry_after: 0.3 }) }, { status: 204 }];
    const r2 = await postToDiscord(d, league.id, { kind: "system", title: "t", text: "rollover done", actions: [] });
    assert.equal(r2.sent, true); assert.equal(calls.length, 4);
    next = [{ status: 404 }];
    const r3 = await postToDiscord(d, league.id, { kind: "system", title: "t", text: "x", actions: [] });
    assert.equal(r3.sent, false); assert.equal(r3.status, 404);
    assert.match(discordStatus(league.id).lastError ?? "", /fresh one/);
    assert.equal(discordStatus(league.id).posts, 3);
    await d.update(hostedLeagues).set({ settings: { discord: { webhookUrl: HOOK, enabled: false, buttons: true } } }).where((await import("drizzle-orm")).eq(hostedLeagues.id, league.id));
    assert.equal((await mirrorSystemLine(d, league.id, "Gamma joined the league.")).reason, "disabled");
    const t = await sendTestPost(d, league.id, "Hooked");
    assert.equal(t.sent, true); assert.equal(t.posts, 4); assert.equal(t.lastError, null);
    const last = calls[calls.length - 1].body;
    assert.equal(last.embeds[0].title, "Fantasy Baseball Leagues is connected");
    assert.equal(last.components[0].components[0].style, 5);
  } finally { setDiscordFetch(null); }
});

test("discord: a commissioners-only chat line never goes to the pasted webhook; the other channels' lines still do", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const calls: any[] = [];
  setDiscordFetch(async (_url, init) => { calls.push(JSON.parse(init.body)); return { status: 204, ok: true, text: async () => "" }; });
  try {
    const [league] = await d.insert(hostedLeagues).values({ name: "Chat Hook", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `dc-${uniq++}`, state: "in_season", settings: { discord: { webhookUrl: HOOK, events: { chat: true } } } }).returning();
    const secret = await mirrorChat(d, league.id, "Commish", "veto the Soto trade?", { channelId: "00000000-0000-0000-0000-0000000000c0", channelPrivate: true });
    assert.deepEqual([secret.sent, secret.reason], [false, "private_channel"]);
    assert.equal(calls.length, 0, "nothing reached the webhook");
    assert.equal((await mirrorChat(d, league.id, "Alpha", "gg", { channelId: "00000000-0000-0000-0000-0000000000a1" })).sent, true, "an ordinary channel keeps its bridge");
    assert.equal((await mirrorChat(d, league.id, "Alpha", "gg again")).sent, true, "and so does the main one");
    assert.equal(calls.length, 2);
  } finally { setDiscordFetch(null); }
});

test("discord: a reader without a seat sees the server's name, never its invite link or channel ids (audit ME1)", () => {
  const guild = { guildId: "g1", guildName: "Alpha League", channels: { league: "111", chat: "222", invite: "abc" }, status: "connected", lastError: null, lastPostAt: null, posts: 0, connectedAt: new Date(0), hasWebhook: true, url: "https://discord.com/channels/g1/111", inviteUrl: "https://discord.gg/abc" };
  const seated = discordGuildForSeat(guild as any, true);
  assert.equal(seated?.inviteUrl, "https://discord.gg/abc");
  const visitor = discordGuildForSeat(guild as any, false);
  assert.equal(visitor?.guildName, "Alpha League");
  assert.equal(visitor?.inviteUrl, null);
  assert.deepEqual(visitor?.channels, {});
  assert.ok(!JSON.stringify(visitor).includes("discord.gg"));
  assert.equal(discordGuildForSeat(null, false), null);
});
