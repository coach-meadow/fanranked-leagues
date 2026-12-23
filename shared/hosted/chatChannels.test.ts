/**
 * League chat channels' rules (shared/hosted/chatChannels.ts): which leagues have them, a channel's name, who sees
 * one, the list's order and headings, where a Fantasy Baseball Leagues line belongs and how it is headed, and the seen-times value.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHANNEL_SLUG_MAX, DEFAULT_CHANNELS, channelGroup, channelSlug, channelTopic, chatChannelsForKind, feedChannelFor, feedLineFor, lastLineText,
  mainChannel, maySeeChannel, orderedChannels, parseSeen, rulesLine, seenParam, tradeBlockLine, tradeReviewLine, type ChatChannel,
} from "./chatChannels";

const A = "3f2b8c1e-5d4a-4e6f-9b0a-7c1d2e3f4a5b";
const B = "11111111-2222-4333-8444-555555555555";
const ch = (over: Partial<ChatChannel>): ChatChannel => ({ id: A, leagueId: "L", slug: "general", kind: "talk", feedKey: null, isMain: false, isPrivate: false, readOnly: false, topic: null, position: 0, archivedAt: null, ...over });

test("the default set: one main talk channel, the feeds, a read-only rules channel and a private commissioner channel", () => {
  assert.deepEqual(DEFAULT_CHANNELS.map((c) => c.slug), ["general", "league-updates", "trades", "waivers", "injuries", "trade-block", "rules", "commissioner"]);
  assert.deepEqual(DEFAULT_CHANNELS.filter((c) => c.isMain).map((c) => c.slug), ["general"]);
  assert.deepEqual(DEFAULT_CHANNELS.filter((c) => c.readOnly).map((c) => c.slug), ["rules"]);
  assert.deepEqual(DEFAULT_CHANNELS.filter((c) => c.isPrivate).map((c) => c.slug), ["commissioner"]);
  assert.ok(DEFAULT_CHANNELS.every((c) => c.slug === channelSlug(c.slug)), "every default name is already a clean name");
  assert.ok(DEFAULT_CHANNELS.every((c) => c.topic && !c.topic.includes("—")), "a topic each, no em-dashes");
});

test("a channel name is saved Discord style", () => {
  assert.equal(channelSlug("Trade Talk"), "trade-talk");
  assert.equal(channelSlug("  #Smack_Talk!! "), "smack-talk");
  assert.equal(channelSlug("draft--day  2027"), "draft-day-2027");
  assert.equal(channelSlug("--"), null);
  assert.equal(channelSlug(""), null);
  assert.equal(channelSlug(null), null);
  assert.equal(channelSlug("\u{1F525}\u{1F525}"), null);
  const long = channelSlug("a".repeat(39) + " b c");
  assert.equal(long, "a".repeat(39), "cut at the limit and never left ending on a hyphen");
  assert.ok((channelSlug("x".repeat(90)) ?? "").length === CHANNEL_SLUG_MAX);
  assert.equal(channelTopic("  Keep it about baseball.  "), "Keep it about baseball.");
  assert.equal(channelTopic("   "), null);
  assert.equal(channelTopic("t".repeat(400))?.length, 300);
});

test("a private channel is for commissioners; the list groups and orders channels", () => {
  assert.equal(maySeeChannel(ch({ isPrivate: true }), false), false);
  assert.equal(maySeeChannel(ch({ isPrivate: true }), true), true);
  assert.equal(maySeeChannel(ch({}), false), true);
  assert.equal(channelGroup(ch({ kind: "talk" })), "League Talk");
  assert.equal(channelGroup(ch({ kind: "feed" })), "League Feeds");
  assert.equal(channelGroup(ch({ kind: "talk", isPrivate: true })), "Commissioners Only");
  const list = [
    ch({ slug: "commissioner", kind: "feed", isPrivate: true, position: 7 }),
    ch({ slug: "trades", kind: "feed", position: 2 }),
    ch({ slug: "smack-talk", kind: "talk", position: 8 }),
    ch({ slug: "old", kind: "talk", position: 1, archivedAt: new Date() }),
    ch({ slug: "general", kind: "talk", isMain: true, position: 0 }),
    ch({ slug: "league-updates", kind: "feed", position: 1 }),
  ];
  assert.deepEqual(orderedChannels(list).map((c) => c.slug), ["general", "smack-talk", "league-updates", "trades", "commissioner"], "talk first, then feeds, then private; archived ones gone");
  assert.equal(mainChannel(list)?.slug, "general");
  assert.equal(mainChannel([ch({ isMain: true, archivedAt: new Date() })]), null);
});

test("a Fantasy Baseball Leagues line lands in the feed it belongs in, headed in Title Case with one link", () => {
  const il = feedLineFor("Emerson Hancock is off the injured list. 2 days to activate him before the engine does.");
  assert.deepEqual(il, { feedKey: "injuries", title: "Off the Injured List", link: { label: "Open Lineup", tab: "team" } });
  assert.equal(feedLineFor("Spencer Schwellenbach (Rally Boys) went on the 15-day injured list.").title, "To the Injured List");
  assert.equal(feedLineFor("Nick Kurtz is healthy and his 2-day IL grace period is over, but Northside Nine's roster is full.").feedKey, "injuries");
  assert.equal(feedLineFor("The commissioner cleared Hunter Greene's injury status.").title, "Injury Update");
  assert.deepEqual(feedLineFor("Trade completed: Ivy Walls sends Hunter Greene; Pine Tar Kids sends Colt Emerson."), { feedKey: "trades", title: "Trade Completed", link: { label: "Open Trades", tab: "league" } });
  assert.equal(feedLineFor("A trade between Rally Boys and Two Seamers is up for a league vote.").feedKey, "trades");
  assert.deepEqual(feedLineFor("Bleacher Bums added Ryan Weathers and dropped Pablo Lopez."), { feedKey: "waivers", title: "Roster Move", link: { label: "Open Transactions", tab: "league" } });
  assert.equal(feedLineFor("The commissioner updated league settings: Scoring, Roster.").feedKey, "rules");
  assert.equal(feedLineFor("The constitution is now version 3. Read it on the Rules tab.").feedKey, "rules");
  // A settings change is a rules line whatever it lists: it used to be filed by the first word it named.
  assert.deepEqual(feedLineFor("The commissioner updated league settings: Roster, Waivers."), { feedKey: "rules", title: "League Settings", link: { label: "Open the Rules", tab: "rules" } });
  assert.equal(feedLineFor("The commissioner updated league settings: scoring, roster, faab, cap, keepers, dues, trades, calendar.").feedKey, "rules");
  // The commissioner's monthly report counts trades and waivers; it is a league update, not either of them.
  assert.deepEqual(feedLineFor("Commissioner report for 2026-09: 2 adds, 4 drops, 2 waiver awards, 0 trades executed, 0 commissioner overrides."), { feedKey: "league", title: "Commissioner Report", link: { label: "Open the League", tab: "league" } });
  assert.equal(feedLineFor("The commissioner moved the draft to Sat, Mar 6.").feedKey, "draft");
  assert.deepEqual(feedLineFor("Northside Nine joined the league."), { feedKey: "league", title: "League Update", link: { label: "Open the League", tab: "league" } });
});

test("a feed with no channel of its own falls to league updates, and with no feeds at all to the main channel", () => {
  const feeds = [ch({ id: A, slug: "league-updates", kind: "feed", feedKey: "league" }), ch({ id: B, slug: "trades", kind: "feed", feedKey: "trades" })];
  assert.equal(feedChannelFor(feeds, "trades")?.slug, "trades");
  assert.equal(feedChannelFor(feeds, "draft")?.slug, "league-updates");
  assert.equal(feedChannelFor(feeds, "injuries")?.slug, "league-updates");
  assert.equal(feedChannelFor([ch({ slug: "general", isMain: true })], "trades"), null);
  assert.equal(feedChannelFor([ch({ slug: "trades", kind: "feed", feedKey: "trades", archivedAt: new Date() })], "trades"), null, "an archived feed takes nothing");
});

test("the newest line as the phone list shows it", () => {
  assert.equal(lastLineText({ userId: "u1", displayName: "Rally Boys", body: "Shopping a closer." }), "Rally Boys: Shopping a closer.");
  assert.equal(lastLineText({ userId: "u1", displayName: null, body: "[image] /api/images/abc" }), "Manager: sent a picture");
  assert.equal(lastLineText({ userId: "system", displayName: "Fantasy Baseball Leagues", body: "Waivers ran: 4 claims." }), "Waivers ran: 4 claims.");
  assert.equal(lastLineText({ userId: "u1", displayName: "A", body: "x".repeat(200) }).length, 3 + 80);
});

test("seen times travel as channel:ms pairs; anything malformed is dropped", () => {
  assert.deepEqual(parseSeen(`${A}:1783720000000,${B}:1783720001234`), { [A]: 1783720000000, [B]: 1783720001234 });
  assert.deepEqual(parseSeen(`${A.toUpperCase()}:5`), { [A]: 5 }, "ids read lower case");
  assert.deepEqual(parseSeen(`general:5,${A}:nope,${B}:-3,${B}`), {});
  assert.deepEqual(parseSeen(undefined), {});
  assert.deepEqual(parseSeen(["a"]), {});
  assert.equal(seenParam({ [A]: 10.9, [B]: 0 }), `${A}:10`);
  assert.deepEqual(parseSeen(seenParam({ [A]: 7, [B]: 9 })), { [A]: 7, [B]: 9 });
});

test("a line about the trade deadline is a league update headed Trade Deadline, not a trade", () => {
  assert.deepEqual(feedLineFor("The trade deadline has passed. Trades reopen Nov 1."), { feedKey: "league", title: "Trade Deadline", link: { label: "Open the League", tab: "league" } });
  assert.equal(feedLineFor("Trade deadline is Aug 15.").title, "Trade Deadline");
  assert.equal(feedLineFor("Trade deadline is Aug 15.").feedKey, "league");
  assert.equal(feedLineFor("A trade between Team A and Team B is up for a league vote.").title, "Trade Offered", "an offer keeps its heading");
});

test("the Fantrax Helper's changes line is one settings line, whatever settings it names", () => {
  const line = "The Fantrax Helper brought this league's own rules over from Fantrax. Injured List and Minors Spots is now 4 IL. Trade Deadline is now Aug 12. See What Came Over From Fantrax on the League tab.";
  assert.deepEqual(feedLineFor(line), { feedKey: "rules", title: "League Settings", link: { label: "Open the League", tab: "league" } });
});

test("the three card-only updates name their own feed, whatever other words they hold", () => {
  const block = tradeBlockLine({ team: "Rally Boys", players: ["Ryan Helsley (RP)", "Oneil Cruz (SS)"], wants: "a middle infielder who can run" });
  assert.equal(block, "Trade block: Rally Boys is shopping Ryan Helsley (RP), Oneil Cruz (SS). Wants: a middle infielder who can run.");
  assert.deepEqual(feedLineFor(block), { feedKey: "trade-block", title: "Trade Block", link: { label: "Open Trade Block", tab: "league" } });
  assert.equal(tradeBlockLine({ team: "Rally Boys", players: [], wants: "" }), "Trade block: Rally Boys cleared the block.");
  assert.equal(tradeBlockLine({ team: "Rally Boys", players: [], wants: "saves." }), "Trade block: Rally Boys has nobody listed. Wants: saves.");

  const review = tradeReviewLine([{ team: "Rally Boys", sends: ["Ryan Helsley"] }, { team: "Two Seamers", sends: [] }]);
  assert.equal(review, "Trade under review: Rally Boys sends Ryan Helsley; Two Seamers sends nothing. Approve or veto it on the site.");
  assert.deepEqual(feedLineFor(review), { feedKey: "commissioner", title: "Trade Under Review", link: { label: "Review the Trade", tab: "league" } });

  const rules = rulesLine([{ label: "Scoring", value: "Rotisserie" }, { label: "IL Spots", value: "3" }, { label: "Waiver Mode", value: "" }]);
  assert.equal(rules, "League rules: Scoring Rotisserie. IL Spots 3. Waiver Mode None.");
  assert.equal(feedLineFor(rules).feedKey, "rules", "a rules line that mentions the IL is still the rules'");
  assert.ok(rulesLine(Array.from({ length: 80 }, (_, i) => ({ label: `Setting ${i}`, value: "On" }))).length <= 500);
});
