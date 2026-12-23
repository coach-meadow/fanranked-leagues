import { test } from "node:test";
import assert from "node:assert/strict";
import { planChannels, channelFor, guildUrl, CHANNEL_KEYS } from "./guild";
import { channelKeyFor } from "../hosted/discord";

const conn: any = { leagueId: "l", guildId: "g", channels: { league: "1", trades: "2", chat: "5" }, status: "connected" };

test("post kinds map to channels and fall back to the league channel", () => {
  assert.equal(channelFor(conn, "trades"), "2");
  assert.equal(channelFor(conn, "waivers"), "1");
  assert.equal(channelFor(conn, "chat"), "5");
  assert.equal(channelKeyFor("trade"), "trades");
  assert.equal(channelKeyFor("waiver"), "waivers");
  assert.equal(channelKeyFor("draft"), "draft");
  assert.equal(channelKeyFor("board"), "board");
  assert.equal(channelKeyFor("rules"), "rules");
  assert.equal(channelKeyFor("system"), "league");
  assert.equal(channelKeyFor("test"), "league");
});

test("channel planning reuses text channels under our category and makes the rest", () => {
  const existing = [
    { id: "c1", name: "The Long Haul", type: 4 },
    { id: "t1", name: "league", type: 0, parent_id: "c1" },
    { id: "t2", name: "chat", type: 0, parent_id: "c1" },
    { id: "t3", name: "trades", type: 0, parent_id: "other" },
    { id: "v1", name: "waivers", type: 2, parent_id: "c1" },
  ];
  const plan = planChannels(existing, "the long haul");
  assert.equal(plan.categoryId, "c1");
  assert.equal(plan.rename, false);
  assert.deepEqual(plan.reuse, { league: "t1", chat: "t2" });
  assert.deepEqual(plan.make, ["trades", "waivers", "draft", "board", "rules", "injuries", "trade-block", "commissioner"]);
  assert.equal(plan.makeVoice, true);
  const fresh = planChannels([], "New League");
  assert.equal(fresh.categoryId, null);
  assert.equal(fresh.rename, false);
  assert.deepEqual(fresh.make, [...CHANNEL_KEYS]);
  assert.equal(fresh.makeVoice, true);
});

test("a server made from the template: its League category is adopted, renamed, and nothing is made twice", () => {
  const tpl = [
    { id: "g", name: "general", type: 0, parent_id: null },
    { id: "cat", name: "League", type: 4 },
    ...["league", "trades", "waivers", "draft", "chat", "board", "rules"].map((n, i) => ({ id: `t${i}`, name: n, type: 0, parent_id: "cat" })),
    { id: "v", name: "Draft Room", type: 2, parent_id: "cat" },
    { id: "other", name: "Off Topic", type: 4 },
    { id: "x", name: "chat", type: 0, parent_id: "other" },
  ];
  const plan = planChannels(tpl, "SCV Dynasty");
  assert.equal(plan.categoryId, "cat");
  assert.equal(plan.rename, true);
  assert.deepEqual(plan.make, ["injuries", "trade-block", "commissioner"]); // the template predates these three; the bot adds them
  assert.equal(plan.makeVoice, false);
  assert.equal(plan.reuse.voice, "v");
  assert.equal(plan.reuse.rules, "t6");
});

test("the server link opens the league channel when we know it, else the server", () => {
  assert.equal(guildUrl({ guildId: "g", channels: { league: "1", chat: "5" } }), "https://discord.com/channels/g/1");
  assert.equal(guildUrl({ guildId: "g", channels: { chat: "5" } }), "https://discord.com/channels/g/5");
  assert.equal(guildUrl({ guildId: "g", channels: {} }), "https://discord.com/channels/g");
});

test("audit IJ4: an invite with no date is the old one, retired and replaced on its next ask; a dated one is the live link", async () => {
  const { inviteUrlOf, staleInviteOf } = await import("./guild");
  assert.equal(inviteUrlOf({ invite: "old" }), null);
  assert.equal(staleInviteOf({ invite: "old" }), "old");
  assert.equal(inviteUrlOf({ invite: "new", "invite:at": "2026-11-22T00:00:00.000Z" }), "https://discord.gg/new");
  assert.equal(staleInviteOf({ invite: "new", "invite:at": "2026-11-22T00:00:00.000Z" }), null);
  assert.equal(inviteUrlOf({}), null);
  assert.equal(staleInviteOf(null), null);
});
