import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveDiscordSettings, validateDiscordSettings, normalizeDiscordSettings, classifyLine, buildPayload, leagueLink, maskWebhook, eventFor, discordForKind, postsQuietly, DISCORD_SILENT, type DiscordKind } from "./discord";

const HOOK = "https://discord.com/api/webhooks/123456789012345678/abcDEF_ghi-JKL";

test("discord settings: defaults, validation, normalization, masking", () => {
  const off = resolveDiscordSettings({});
  assert.equal(off.webhookUrl, null); assert.equal(off.enabled, false); assert.equal(off.events.system, true); assert.equal(off.events.chat, false);
  const on = resolveDiscordSettings({ discord: { webhookUrl: HOOK, events: { chat: true, trades: false } } });
  assert.equal(on.enabled, true); assert.equal(on.events.chat, true); assert.equal(on.events.trades, false); assert.equal(on.events.waivers, true);
  assert.equal(resolveDiscordSettings({ discord: { webhookUrl: "https://example.com/hook" } }).webhookUrl, null);
  assert.equal(validateDiscordSettings({ webhookUrl: HOOK, events: { chat: true } }), null);
  assert.match(validateDiscordSettings({ webhookUrl: "nope" }) ?? "", /webhook URL/);
  assert.match(validateDiscordSettings({ events: { slack: true } }) ?? "", /unknown/);
  assert.match(validateDiscordSettings({ events: { chat: "yes" } }) ?? "", /boolean/);
  const n = normalizeDiscordSettings({ events: { board: false } }, { webhookUrl: HOOK, buttons: true, events: { chat: true } });
  assert.equal(n.webhookUrl, HOOK); assert.equal(n.buttons, true); assert.equal(n.events.chat, true); assert.equal(n.events.board, false);
  assert.equal(normalizeDiscordSettings({ webhookUrl: "" }, { webhookUrl: HOOK }).webhookUrl, null);
  // A connected server has no webhook: saving the panel keeps Posting On as set (the bot reads enabled !== false).
  assert.equal(normalizeDiscordSettings({ enabled: true, events: { trades: false } }, { enabled: true }).enabled, true);
  assert.equal(normalizeDiscordSettings({ events: { board: false } }, { enabled: true }).enabled, true);
  assert.equal(normalizeDiscordSettings({ enabled: false }, { enabled: true }).enabled, false);
  assert.equal(normalizeDiscordSettings({ webhookUrl: "", enabled: false }, { webhookUrl: HOOK }).enabled, false);
  assert.equal(maskWebhook(HOOK), "discord.com/api/webhooks/.../abcD...-JKL");
  assert.equal(eventFor("trade"), "trades"); assert.equal(eventFor("test"), "system");
});

test("discord lines classify and the payload carries links, and buttons only when allowed", () => {
  assert.deepEqual(classifyLine("Alpha offered Beta a trade: Soto for Witt."), { kind: "trade", title: "Trade offered", action: { label: "Open trades", tab: "league" } });
  assert.equal(classifyLine("The trade between Alpha and Beta was vetoed.").title, "Trade closed");
  assert.deepEqual(classifyLine("The Fantrax Helper brought this league's own rules over from Fantrax. Trade Deadline is now Aug 12. See What Came Over From Fantrax on the League tab."), { kind: "system", title: "League settings", action: { label: "Open the league", tab: "league" } }, "a settings line, never a trade");
  assert.equal(classifyLine("Waivers ran: Alpha added Jung, dropped Bell.").kind, "waiver");
  assert.equal(classifyLine("Alpha dropped Bell.").title, "Roster move");
  assert.equal(classifyLine("New thread on the board: Expand to 14?").kind, "board");
  assert.equal(classifyLine("The host updated league settings: keepers.").action.tab, "rules");
  assert.equal(classifyLine("Gamma joined the league.").title, "League update");
  assert.equal(leagueLink("https://league.example.com/", "L1", "trades"), "https://league.example.com/leagues/fun/L1?tab=trades");
  const now = new Date("2027-06-01T12:00:00Z");
  const p = buildPayload({ kind: "trade", title: "Trade offered", text: "Alpha offered Beta a trade.", actions: [{ label: "Open trades", url: "https://x/l?tab=trades" }] }, { leagueName: "The Long Haul", leagueUrl: "https://x/l", buttons: false, now });
  assert.equal(p.username, "Fantasy Baseball Leagues"); assert.equal(p.embeds[0].title, "Trade offered");
  assert.match(p.embeds[0].description, /Alpha offered Beta a trade\.\n\n\[Open trades\]\(https:\/\/x\/l\?tab=trades\)/);
  assert.equal(p.embeds[0].footer.text, "The Long Haul"); assert.equal(p.embeds[0].timestamp, now.toISOString()); assert.equal(p.components, undefined);
  assert.deepEqual(p.allowed_mentions, { parse: [] });
  const b = buildPayload({ kind: "chat", title: "Alpha", text: "gg", actions: [{ label: "Open chat", url: "https://x/l?tab=chat" }], author: "Alpha" }, { leagueName: "L", leagueUrl: "https://x/l", buttons: true, now });
  assert.equal(b.components?.[0]?.components[0].style, 5); assert.equal(b.components?.[0]?.components[0].url, "https://x/l?tab=chat"); assert.equal(b.embeds[0].author?.name, "Alpha");
  const long = buildPayload({ kind: "system", title: "t", text: "x".repeat(3000), actions: [] }, { leagueName: "L", leagueUrl: "u", buttons: true, now });
  assert.ok(long.embeds[0].description.length <= 1800); assert.equal(long.components, undefined);
});

test("updates post quietly; a trade, the draft, chat, a board thread and a commissioner's review notify", () => {
  const flagsOf = (kind: DiscordKind) => buildPayload({ kind, title: "t", text: "x", actions: [] }, { leagueName: "L", leagueUrl: "u", buttons: false }).flags;
  assert.equal(DISCORD_SILENT, 4096, "Discord's SUPPRESS_NOTIFICATIONS bit");
  for (const kind of ["system", "waiver", "injury", "rules", "tradeblock", "test"] as const) { assert.equal(postsQuietly(kind), true, kind); assert.equal(flagsOf(kind), DISCORD_SILENT, kind); }
  for (const kind of ["trade", "draft", "chat", "board", "commissioner"] as const) { assert.equal(postsQuietly(kind), false, kind); assert.equal(flagsOf(kind), undefined, kind); }
});

test("cards carry embed fields, clipped to Discord's limits, and chat lines carry an avatar", () => {
  const now = new Date("2026-09-22T18:00:00Z");
  const p = buildPayload({ kind: "trade", title: "Trade completed", text: "", fields: [{ name: "Alpha sends", value: "• Soto\n• 2027 R1 pick", inline: true }, { name: "", value: "", inline: false }], actions: [] }, { leagueName: "L", leagueUrl: "https://x/l", buttons: true, now });
  assert.equal(p.embeds[0].fields?.length, 2);
  assert.deepEqual(p.embeds[0].fields?.[0], { name: "Alpha sends", value: "• Soto\n• 2027 R1 pick", inline: true });
  assert.equal(p.embeds[0].fields?.[1].name, "​");
  const many = buildPayload({ kind: "waiver", title: "Waivers ran", text: "x", fields: Array.from({ length: 30 }, (_, i) => ({ name: `T${i}`, value: "p" })), actions: [] }, { leagueName: "L", leagueUrl: "u", buttons: false, now });
  assert.equal(many.embeds[0].fields?.length, 25);
  const none = buildPayload({ kind: "system", title: "t", text: "x", actions: [] }, { leagueName: "L", leagueUrl: "u", buttons: false, now });
  assert.equal(none.embeds[0].fields, undefined);
});

test("interactive buttons ride only on bot posts, five per row, ahead of the link row", () => {
  const now = new Date("2026-09-22T12:00:00Z");
  const post = { kind: "board" as const, title: "New poll: Trade deadline?", text: "1. Keep\n2. Move", actions: [{ label: "Vote on the board", url: "https://x/l?tab=chat" }], buttons: Array.from({ length: 6 }, (_, i) => ({ label: `Option ${i + 1}`, customId: `poll:vote:abc:${i}`, style: 2 as const })) };
  const bot = buildPayload(post, { leagueName: "L", leagueUrl: "https://x/l", buttons: true, interactive: true, now });
  assert.equal(bot.components?.length, 3);
  assert.equal(bot.components?.[0]?.components.length, 5);
  assert.deepEqual(bot.components?.[0]?.components[0], { type: 2, style: 2, label: "Option 1", custom_id: "poll:vote:abc:0" });
  assert.equal(bot.components?.[1]?.components.length, 1);
  assert.equal(bot.components?.[2]?.components[0].style, 5);
  const webhook = buildPayload(post, { leagueName: "L", leagueUrl: "https://x/l", buttons: false, now });
  assert.equal(webhook.components, undefined);
});
