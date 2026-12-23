/**
 * The pairing plan (shared/hosted/discordChannels.ts): which server channels a league's chat channels pair with, what
 * is renamed, what becomes a new talk channel, and what is left alone. Pure.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CHANNELS, CHANNEL_MAX } from "./chatChannels";
import { discordChannelUrl, everyoneCanView, HIDDEN_CHANNEL_NAME, mirrorSkipReason, pairSkipReason, planChannelPairs, planIsEmpty, type PairableChannel, type ServerChannel } from "./discordChannels";

const GUILD = "7000";
const VIEW = String(1 << 10);

/** A league's default channels as rows: ids c-<slug>. */
const defaults = (): PairableChannel[] => DEFAULT_CHANNELS.map((c, i) => ({ id: `c-${c.slug}`, slug: c.slug, kind: c.kind, feedKey: c.feedKey, isMain: c.isMain, isPrivate: c.isPrivate, position: i, archivedAt: null, discordChannelId: null }));
const text = (id: string, name: string, position: number, over: Partial<ServerChannel> = {}): ServerChannel => ({ id, name, type: 0, position, ...over });
const hiddenFromEveryone = { permission_overwrites: [{ id: GUILD, deny: VIEW, allow: "0" }] };

/** A server made from the league template: the ten league channels plus the server's own #general and a voice channel. */
const KEYS = { chat: "105", league: "101", trades: "102", waivers: "103", draft: "104", board: "106", rules: "107", injuries: "108", "trade-block": "109", commissioner: "110", voice: "111" };
const templateServer = (): ServerChannel[] => [
  text("100", "general", 0),
  { id: "90", name: "Sandbox League", type: 4, position: 1 },
  text("101", "league", 2), text("102", "trades", 3), text("103", "waivers", 4), text("104", "draft", 5), text("105", "chat", 6), text("106", "board", 7), text("107", "rules", 8),
  text("108", "injuries", 9), text("109", "trade-block", 10), text("110", "commissioner", 11, hiddenFromEveryone),
  { id: "111", name: "Draft Room", type: 2, position: 12 },
];

/** The rows after a plan is written, the way server/hosted/chatChannels.ts applyChannelPairs writes it. */
function applied(site: PairableChannel[], plan: ReturnType<typeof planChannelPairs>): PairableChannel[] {
  const rows = site.map((c) => ({ ...c }));
  for (const id of plan.unpair) rows.find((c) => c.id === id)!.discordChannelId = null;
  for (const r of plan.rename) rows.find((c) => c.id === r.channelId)!.slug = r.slug;
  for (const p of plan.pair) rows.find((c) => c.id === p.channelId)!.discordChannelId = p.discordChannelId;
  for (const c of plan.create) rows.push({ id: `new-${c.discordChannelId}`, slug: c.slug, kind: "talk", feedKey: null, isMain: false, isPrivate: false, position: c.position, archivedAt: null, discordChannelId: c.discordChannelId });
  return rows;
}

test("everyone can view a channel unless the @everyone overwrite denies it, or the role itself cannot view", () => {
  assert.equal(everyoneCanView({}, GUILD), true);
  assert.equal(everyoneCanView(hiddenFromEveryone, GUILD), false);
  assert.equal(everyoneCanView({ permission_overwrites: [{ id: "55", deny: VIEW }] }, GUILD), true, "another role's overwrite is not everyone's");
  assert.equal(everyoneCanView({}, GUILD, "0"), false, "the role cannot view channels at all");
  assert.equal(everyoneCanView({ permission_overwrites: [{ id: GUILD, allow: VIEW }] }, GUILD, "0"), true, "the channel lets everyone back in");
});

test("why a server channel is not mirrored on its own merits", () => {
  assert.equal(mirrorSkipReason(text("1", "smack-talk", 0), GUILD), null);
  assert.equal(mirrorSkipReason(text("1", "after-dark", 0, { nsfw: true }), GUILD), "nsfw");
  assert.equal(mirrorSkipReason(text("1", "commish-only", 0, hiddenFromEveryone), GUILD), "private");
  assert.equal(mirrorSkipReason({ id: "1", name: "Draft Room", type: 2 }, GUILD), "not_text");
  assert.equal(mirrorSkipReason({ id: "1", name: "news", type: 5 }, GUILD), "not_text", "an announcement channel");
  assert.equal(mirrorSkipReason(text("1", HIDDEN_CHANNEL_NAME, 0), GUILD), "hidden", "a channel the bot may not view, as the gateway names it");
});

test("a server made from the template: every league channel pairs by key, the main channel takes the name chat, and the server's own #general becomes a talk channel", () => {
  const site = defaults();
  const plan = planChannelPairs(site, templateServer(), KEYS, GUILD);
  const pairOf = (slug: string) => plan.pair.find((p) => p.channelId === `c-${slug}`)?.discordChannelId;
  assert.equal(pairOf("general"), "105", "the main channel is the server's chat channel");
  assert.equal(pairOf("league-updates"), "101");
  assert.equal(pairOf("trades"), "102");
  assert.equal(pairOf("waivers"), "103");
  assert.equal(pairOf("injuries"), "108");
  assert.equal(pairOf("trade-block"), "109");
  assert.equal(pairOf("rules"), "107");
  assert.equal(pairOf("commissioner"), "110", "our own private channel pairs with the site's private one");
  assert.deepEqual(plan.rename, [{ channelId: "c-general", slug: "chat" }, { channelId: "c-league-updates", slug: "league" }]);
  assert.deepEqual(plan.create, [{ slug: "general", discordChannelId: "100", position: 8 }], "the name general is free once the main channel is #chat");
  assert.deepEqual(plan.unpair, []);
  assert.deepEqual(plan.skipped, [], "the draft room's and the board's channels and the voice channel are simply not chat channels");
  assert.equal(plan.pair.length, 8);
});

test("running the plan on its own result plans nothing", () => {
  const site = defaults();
  const once = applied(site, planChannelPairs(site, templateServer(), KEYS, GUILD));
  const again = planChannelPairs(once, templateServer(), KEYS, GUILD);
  assert.equal(planIsEmpty(again), true, JSON.stringify(again));
});

test("a private, an age-restricted and a hidden channel get no chat channel; a voice channel is not mentioned", () => {
  const server = [...templateServer(), text("120", "commish-only", 20, hiddenFromEveryone), text("121", "after-dark", 21, { nsfw: true }), text("122", HIDDEN_CHANNEL_NAME, 22), { id: "123", name: "Hangout", type: 2, position: 23 }];
  const plan = planChannelPairs(defaults(), server, KEYS, GUILD);
  assert.deepEqual(plan.create.map((c) => c.slug), ["general"]);
  assert.deepEqual(plan.skipped.map((s) => [s.name, s.reason]), [["commish-only", "private"], ["after-dark", "nsfw"], [HIDDEN_CHANNEL_NAME, "hidden"]]);
});

test("a server channel with the name of an unpaired talk channel pairs with it instead of making a twin", () => {
  const site = applied(defaults(), planChannelPairs(defaults(), templateServer(), KEYS, GUILD));
  site.push({ id: "c-trade-talk", slug: "trade-talk", kind: "talk", feedKey: null, isMain: false, isPrivate: false, position: 9, archivedAt: null, discordChannelId: null });
  const plan = planChannelPairs(site, [...templateServer(), text("130", "Trade Talk", 30)], KEYS, GUILD);
  assert.deepEqual(plan.pair, [{ channelId: "c-trade-talk", discordChannelId: "130" }]);
  assert.deepEqual(plan.create, []);
});

test("a rename in the server renames the chat channel, but never onto a name another live channel has", () => {
  const site = applied(defaults(), planChannelPairs(defaults(), templateServer(), KEYS, GUILD));
  const renamed = templateServer().map((c) => (c.id === "100" ? { ...c, name: "the-lounge" } : c.id === "102" ? { ...c, name: "waivers" } : c));
  const plan = planChannelPairs(site, renamed, KEYS, GUILD);
  assert.deepEqual(plan.rename, [{ channelId: "new-100", slug: "the-lounge" }], "#trades cannot become a second #waivers");
  assert.deepEqual(plan.pair, []);
});

test("a paired channel whose server channel is gone, private now or age-restricted now loses its pair", () => {
  const site = applied(defaults(), planChannelPairs(defaults(), [...templateServer(), text("140", "memes", 40), text("141", "side-bets", 41)], KEYS, GUILD));
  const later = [...templateServer().filter((c) => c.id !== "100"), text("140", "memes", 40, { nsfw: true }), text("141", "side-bets", 41, hiddenFromEveryone)];
  const plan = planChannelPairs(site, later, KEYS, GUILD);
  assert.deepEqual(plan.unpair.sort(), ["new-100", "new-140", "new-141"]);
  assert.deepEqual(plan.create, []);
});

test("past the channel limit the rest of the server's channels are skipped, in the server's order", () => {
  const extra = Array.from({ length: 30 }, (_, i) => text(String(200 + i), `room-${i}`, 100 + i));
  const plan = planChannelPairs(defaults(), [...templateServer(), ...extra], KEYS, GUILD);
  assert.equal(DEFAULT_CHANNELS.length + plan.create.length, CHANNEL_MAX);
  assert.equal(plan.create[0].slug, "general");
  assert.equal(plan.create[1].slug, "room-0");
  assert.equal(plan.skipped.filter((s) => s.reason === "cap").length, 30 - (CHANNEL_MAX - DEFAULT_CHANNELS.length - 1));
  assert.equal(plan.skipped[0].name, `room-${CHANNEL_MAX - DEFAULT_CHANNELS.length - 1}`);
});

test("two server channels that read as the same name get different chat channels; a name with nothing to keep is skipped", () => {
  const plan = planChannelPairs(defaults(), [...templateServer(), text("150", "Side Bets", 50), text("151", "side_bets", 51), text("152", "!!!", 52)], KEYS, GUILD);
  assert.deepEqual(plan.create.map((c) => c.slug), ["general", "side-bets", "side-bets-2"]);
  assert.deepEqual(plan.skipped, [{ discordChannelId: "152", name: "!!!", reason: "name" }]);
});

test("a league connected with only some channels picked pairs what it has", () => {
  const plan = planChannelPairs(defaults(), [text("301", "fantasy-baseball", 0)], { league: "301" }, GUILD);
  assert.deepEqual(plan.pair, [{ channelId: "c-league-updates", discordChannelId: "301" }]);
  assert.deepEqual(plan.rename, [{ channelId: "c-league-updates", slug: "fantasy-baseball" }]);
  assert.deepEqual(plan.create, []);
});

test("an archived chat channel is never paired or renamed", () => {
  const site = defaults();
  site.push({ id: "c-old", slug: "memes", kind: "talk", feedKey: null, isMain: false, isPrivate: false, position: 20, archivedAt: new Date(), discordChannelId: null });
  const plan = planChannelPairs(site, [...templateServer(), text("160", "memes", 60)], KEYS, GUILD);
  assert.deepEqual(plan.create.map((c) => c.slug), ["general", "memes"]);
});

test("where a paired channel opens in Discord", () => {
  assert.equal(discordChannelUrl("7000", "105"), "https://discord.com/channels/7000/105");
});

test("whether a server channel may pair: switched off, another league's, age-restricted and private are refused; private only when switched on", () => {
  const talk = text("1", "smack-talk", 0), priv = text("2", "mods", 0, hiddenFromEveryone), adult = text("3", "after-dark", 0, { nsfw: true });
  assert.equal(pairSkipReason(talk, GUILD), null);
  assert.equal(pairSkipReason(talk, GUILD, { off: new Set(["1"]) }), "off");
  assert.equal(pairSkipReason(talk, GUILD, { taken: new Set(["1"]) }), "taken");
  assert.equal(pairSkipReason(priv, GUILD), "private");
  assert.equal(pairSkipReason(priv, GUILD, { on: new Set(["2"]) }), null, "the commissioner switched it on");
  assert.equal(pairSkipReason(priv, GUILD, { on: new Set(["2"]), taken: new Set(["2"]) }), "taken", "switched on, but another league has it");
  assert.equal(pairSkipReason(adult, GUILD, { on: new Set(["3"]) }), "nsfw", "an age-restricted channel never pairs");
});

test("a server channel another league has paired is never paired here, by key or by name; a pair this league holds stays", () => {
  // A shared server: another league paired its #commissioner (110) and a talk channel (140).
  const server = [...templateServer(), text("140", "memes", 40)];
  const plan = planChannelPairs(defaults(), server, KEYS, GUILD, { taken: new Set(["110", "140"]) });
  assert.equal(plan.pair.some((p) => p.discordChannelId === "110"), false, "not even by its key");
  assert.equal(plan.create.some((c) => c.discordChannelId === "140"), false);
  assert.deepEqual(plan.skipped.map((s) => [s.name, s.reason]).filter(([, r]) => r === "taken"), [["commissioner", "taken"], ["memes", "taken"]]);
  assert.ok(plan.pair.some((p) => p.discordChannelId === "105"), "the league's own channels pair as before");

  // Pairs this league already holds are left as they are, whatever another league did since.
  const site = applied(defaults(), planChannelPairs(defaults(), server, KEYS, GUILD));
  const again = planChannelPairs(site, server, KEYS, GUILD, { taken: new Set(["110", "140"]) });
  assert.equal(planIsEmpty(again), true, JSON.stringify(again));
});
