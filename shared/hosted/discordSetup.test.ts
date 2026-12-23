/**
 * Connect a Discord Server's rules (shared/hosted/discordSetup.ts): what each server channel is suggested for, what
 * the commissioner's choices turn into, which team a member is suggested for, and how far back each past-messages
 * choice reaches. Pure.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MATCH_ROLE_MEMBERS_MAX, MATCH_ROLE_REFUSALS_MAX,
  addsLine, historyCutoff, historyOptions, importLine, importView, matchHowText, parseImportState, parseMemberMatches, parseSetupChoices, planSetupConnect, plainName,
  seasonStartDay, setupChannelRows, setupHref, snowflakeAt, snowflakeTime, suggestTeam, suggestedUse, UNSEEN_NOTE, type ImportState, type SetupChoice,
} from "./discordSetup";
import { mirrorChoices, planChannelPairs, planIsEmpty, type PairableChannel, type ServerChannel } from "./discordChannels";
import { DEFAULT_CHANNELS } from "./chatChannels";
import { TEAM_COUNT_MAX } from "./draftMath";

const GUILD = "7000";
const VIEW = String(1 << 10);
const text = (id: string, name: string, position: number, over: Partial<ServerChannel> = {}): ServerChannel => ({ id, name, type: 0, position, ...over });
const hidden = { permission_overwrites: [{ id: GUILD, deny: VIEW, allow: "0" }] };

/** A league's own server, the mock's: no Fantasy Baseball Leagues channels yet. */
const ownServer = (): ServerChannel[] => [
  text("10001", "general", 0), text("10002", "trade-talk", 1), text("10003", "smack-talk", 2), text("10004", "draft-day", 3), text("10005", "memes", 4),
  text("10006", "transactions", 5), text("10007", "commish-only", 6, hidden), text("10008", "after-dark", 7, { nsfw: true }),
  { id: "10009", name: "Draft Night", type: 2, position: 8 },
];
const defaultsOf = (server: ServerChannel[]): SetupChoice[] => setupChannelRows(server, GUILD, VIEW).map((r) => ({ id: r.id, mirror: r.mirror, use: r.use }));

test("a channel is suggested for what its name says, and for league talk otherwise", () => {
  assert.equal(suggestedUse("general"), "main");
  assert.equal(suggestedUse("Chat"), "main");
  assert.equal(suggestedUse("transactions"), "waivers");
  assert.equal(suggestedUse("waivers"), "waivers");
  assert.equal(suggestedUse("announcements"), "updates");
  assert.equal(suggestedUse("league-updates"), "updates");
  assert.equal(suggestedUse("trades"), "trades");
  assert.equal(suggestedUse("injuries"), "injuries");
  assert.equal(suggestedUse("trade-talk"), "talk", "talk about trades is talk, not the trade feed");
  assert.equal(suggestedUse(""), "talk");
});

test("step 2 lists the server's text channels in order: everyone-visible ones on, private ones off, age-restricted ones locked", () => {
  const rows = setupChannelRows(ownServer(), GUILD, VIEW);
  assert.deepEqual(rows.map((r) => r.name), ["general", "trade-talk", "smack-talk", "draft-day", "memes", "transactions", "commish-only", "after-dark"], "voice channels are not listed");
  assert.deepEqual(rows.map((r) => r.use), ["main", "talk", "talk", "talk", "talk", "waivers", "talk", "talk"]);
  assert.deepEqual(rows.map((r) => r.mirror), [true, true, true, true, true, true, false, false]);
  const priv = rows.find((r) => r.name === "commish-only")!, adult = rows.find((r) => r.name === "after-dark")!;
  assert.deepEqual([priv.isPrivate, priv.locked], [true, false], "a private channel can be switched on");
  assert.deepEqual([adult.ageRestricted, adult.locked], [true, true], "an age-restricted one never can");
});

test("only the first channel that matches a use is suggested for it, and Fantasy Baseball Leagues's own channels are not choices", () => {
  const server = [text("10001", "chat", 0), text("10002", "general", 1), text("10003", "rules", 2), text("10004", "trade-block", 3), text("10005", "commissioner", 4, hidden), text("10006", "draft", 5), text("10007", "board", 6), { id: "1", name: "___hidden___", type: 0, position: 7 }];
  const rows = setupChannelRows(server, GUILD, VIEW);
  assert.deepEqual(rows.map((r) => [r.name, r.use]), [["chat", "main"], ["general", "talk"]]);
});

test("categories order the list the way Discord shows it: uncategorized first, then each category's channels", () => {
  const server: ServerChannel[] = [
    { id: "90", name: "League", type: 4, position: 1 }, { id: "91", name: "Fun", type: 4, position: 0 },
    text("10003", "trades", 0, { parent_id: "90" }), text("10002", "memes", 0, { parent_id: "91" }), text("10001", "welcome", 5),
  ];
  assert.deepEqual(setupChannelRows(server, GUILD, VIEW).map((r) => r.name), ["welcome", "memes", "trades"]);
});

test("the default choices keep the server's channels and add only the feeds it has none of", () => {
  const plan = planSetupConnect(ownServer(), defaultsOf(ownServer()), GUILD, VIEW);
  assert.equal(plan.problem, null);
  assert.deepEqual(plan.keys, { chat: "10001", waivers: "10006" });
  assert.deepEqual(plan.off, ["10008"], "the age-restricted channel is switched off; the private one simply is not on");
  assert.deepEqual(plan.on, []);
  assert.deepEqual(plan.make.map((m) => m.name), ["league-updates", "trades", "injuries", "trade-block", "rules", "commissioner"]);
  assert.equal(plan.make.find((m) => m.name === "commissioner")!.private, true);
  assert.equal(addsLine(plan.make), "Fantasy Baseball Leagues adds the channels this server is missing: #league-updates, #trades, #injuries, #trade-block, #rules, #commissioner.");
});

test("a channel left off is remembered, a private one switched on mirrors, and a server with no main chat gets one", () => {
  const choices = defaultsOf(ownServer()).map((c) => (c.id === "10005" ? { ...c, mirror: false } : c.id === "10007" ? { ...c, mirror: true } : c.id === "10001" ? { ...c, use: "talk" as const } : c));
  const plan = planSetupConnect(ownServer(), choices, GUILD, VIEW);
  assert.equal(plan.problem, null);
  assert.deepEqual(plan.off.sort(), ["10005", "10008"]);
  assert.deepEqual(plan.on, ["10007"]);
  assert.equal(plan.keys.chat, undefined);
  assert.equal(plan.make[0].name, "chat", "no channel is the main chat, so Fantasy Baseball Leagues adds one");
});

test("choices that cannot work come back as a sentence: one use picked twice, or a private channel given a job", () => {
  const twice = defaultsOf(ownServer()).map((c) => (c.id === "10002" ? { ...c, use: "main" as const } : c));
  assert.match(planSetupConnect(ownServer(), twice, GUILD, VIEW).problem ?? "", /Two channels are set to Main Chat/);
  const privateFeed = defaultsOf(ownServer()).map((c) => (c.id === "10007" ? { ...c, mirror: true, use: "trades" as const } : c));
  assert.match(planSetupConnect(ownServer(), privateFeed, GUILD, VIEW).problem ?? "", /#commish-only is private in Discord/);
  const adult = defaultsOf(ownServer()).map((c) => (c.id === "10008" ? { ...c, mirror: true } : c));
  assert.deepEqual(planSetupConnect(ownServer(), adult, GUILD, VIEW).off, ["10008"], "an age-restricted channel is off whatever was sent");
});

test("the pairing honours both switches on every later run: off stays off, a private channel switched on is a commissioners' channel", () => {
  const site: PairableChannel[] = DEFAULT_CHANNELS.map((c, i) => ({ id: `c-${c.slug}`, slug: c.slug, kind: c.kind, feedKey: c.feedKey, isMain: c.isMain, isPrivate: c.isPrivate, position: i, archivedAt: null, discordChannelId: null }));
  const map: Record<string, string> = { chat: "10001", waivers: "10006", "off:10005": "1", "off:10008": "1", "on:10007": "1" };
  const { off, on } = mirrorChoices(map);
  assert.deepEqual([[...off].sort(), [...on]], [["10005", "10008"], ["10007"]]);
  const plan = planChannelPairs(site, ownServer(), map, GUILD, { everyonePermissions: VIEW, off, on });
  assert.deepEqual(plan.create.map((c) => [c.slug, !!c.isPrivate]), [["trade-talk", false], ["smack-talk", false], ["draft-day", false], ["commish-only", true]]);
  assert.deepEqual(plan.skipped.map((s) => [s.name, s.reason]), [["memes", "off"], ["after-dark", "off"]]);
  assert.ok(plan.pair.some((p) => p.channelId === "c-general" && p.discordChannelId === "10001"));

  // A channel that was mirroring and is switched off afterwards loses its pair; one that turned private becomes the commissioners'.
  const rows: PairableChannel[] = [...site.map((c) => (c.isMain ? { ...c, discordChannelId: "10001" } : c)),
    { id: "c-memes", slug: "memes", kind: "talk", feedKey: null, isMain: false, isPrivate: false, position: 20, archivedAt: null, discordChannelId: "10005" },
    { id: "c-commish-only", slug: "commish-only", kind: "talk", feedKey: null, isMain: false, isPrivate: false, position: 21, archivedAt: null, discordChannelId: "10007" }];
  const later = planChannelPairs(rows, ownServer(), map, GUILD, { everyonePermissions: VIEW, off, on });
  assert.deepEqual(later.unpair, ["c-memes"]);
  assert.deepEqual(later.makePrivate, ["c-commish-only"]);
  assert.equal(planIsEmpty(later), false);
  // Without the switch a private channel is never paired, as before.
  assert.deepEqual(planChannelPairs(site, ownServer(), { chat: "10001" }, GUILD, { everyonePermissions: VIEW }).create.map((c) => c.slug), ["trade-talk", "smack-talk", "draft-day", "memes", "transactions"]);
});

test("an already connected server opens step 2 on what is set now", () => {
  const map = { chat: "10002", waivers: "10006", "off:10005": "1", "on:10007": "1" };
  const rows = Object.fromEntries(setupChannelRows(ownServer(), GUILD, VIEW, map).map((r) => [r.name, [r.mirror, r.use]]));
  assert.deepEqual(rows, {
    general: [true, "talk"], "trade-talk": [true, "main"], "smack-talk": [true, "talk"], "draft-day": [true, "talk"], memes: [false, "talk"],
    transactions: [true, "waivers"], "commish-only": [true, "talk"], "after-dark": [false, "talk"],
  });
});

test("choices from a browser are cleaned: known uses, real ids, one per channel", () => {
  assert.equal(parseSetupChoices("nope"), null);
  assert.deepEqual(parseSetupChoices([{ id: "10001", mirror: true, use: "main" }, { id: "10001", mirror: false, use: "bogus" }, { id: "x", mirror: true }, { id: "10002" }]), [{ id: "10001", mirror: false, use: "talk" }, { id: "10002", mirror: false, use: "talk" }]);
});

const TEAMS = [{ id: "t1", name: "Northside Nine", userId: "sam" }, { id: "t2", name: "Two Seamers", userId: null }, { id: "t3", name: "Rally Boys", userId: "bob" }, { id: "t4", name: "Rally Boys II", userId: "bob" }];

test("a member is suggested for their linked account's team, else the one team their nickname names", () => {
  assert.deepEqual(suggestTeam({ id: "1", username: "sam_k", nickname: "whatever" }, TEAMS, "sam"), { team: "t1", how: "link" });
  assert.deepEqual(suggestTeam({ id: "2", username: "elena", nickname: "2 Seamers" }, TEAMS), null, "a nickname that is only close is not a match");
  assert.deepEqual(suggestTeam({ id: "2", username: "elena", nickname: "two-seamers!" }, TEAMS), { team: "t2", how: "nickname" });
  assert.deepEqual(suggestTeam({ id: "3", username: "x", nickname: null, displayName: "Northside Nine" }, TEAMS), { team: "t1", how: "nickname" });
  assert.equal(suggestTeam({ id: "4", username: "bob", nickname: null }, TEAMS, "bob"), null, "a linked manager who runs two teams is not guessed");
  assert.equal(suggestTeam({ id: "5", username: "tk_bleachers" }, TEAMS), null);
  assert.equal(plainName("  Líne Drive Co. "), "linedriveco");
});

test("what the How It Was Matched column says, and what a browser may send as matches", () => {
  assert.equal(matchHowText({ team: "t1", how: "link" }), "Linked account");
  assert.equal(matchHowText({ team: "t1", how: "nickname" }), "Matched by nickname");
  assert.equal(matchHowText({ team: "t1", how: "commissioner" }), "Matched by you");
  assert.equal(matchHowText({ team: "", how: null }), "Not matched yet");
  assert.match(matchHowText({ team: "none", how: "commissioner" }), /^Not in the league/);
  const T = "3f2b8c1e-5d4a-4e6f-9b0a-7c1d2e3f4a5b";
  assert.deepEqual(parseMemberMatches([{ id: "10001", team: T }, { id: "10002", team: "none" }, { id: "10003", team: "" }, { id: "10004", team: "not-a-team" }, { id: "bad", team: T }]), [{ id: "10001", team: T }, { id: "10002", team: "none" }, { id: "10003", team: "" }]);
  assert.equal(parseMemberMatches({}), null);
});

test("each past-messages choice reaches back as far as it says; none brings nothing in", () => {
  const now = new Date("2026-07-10T12:00:00.000Z");
  assert.equal(historyCutoff("none", now, "2026-03-26"), undefined);
  assert.equal(historyCutoff("all", now, "2026-03-26"), null);
  assert.equal(historyCutoff("d30", now, "2026-03-26")!.toISOString(), "2026-06-10T12:00:00.000Z");
  assert.equal(historyCutoff("d90", now, "2026-03-26")!.toISOString(), "2026-04-11T12:00:00.000Z");
  assert.equal(historyCutoff("season", now, "2026-03-26")!.toISOString(), "2026-03-26T00:00:00.000Z");
  assert.equal(seasonStartDay({ calendar: { openingDay: "2026-03-26" } }, 2026), "2026-03-26");
  assert.equal(seasonStartDay({}, 2027), "2027-03-01", "no calendar: Mar 1 of the season year");
  assert.equal(seasonStartDay({ calendar: { openingDay: "soon" } }, null, now), "2026-03-01");
  const options = historyOptions("2026-03-26");
  assert.deepEqual(options.map((o) => o.id), ["none", "d30", "d90", "season", "all"]);
  assert.equal(options[0].label, "Do Not Import");
  assert.equal(options[3].desc, "Everything since Mar 26.");
});

test("a Discord id says when it was made, so history can be read back from a moment", () => {
  const at = new Date("2026-07-10T12:00:00.000Z");
  assert.equal(snowflakeTime(snowflakeAt(at)).toISOString(), at.toISOString());
  assert.ok(BigInt(snowflakeAt(new Date(at.getTime() + 1))) > BigInt(snowflakeAt(at)));
});

test("an import's stored state reads back, and says where it stands", () => {
  const state: ImportState = { choice: "d30", cutoff: "2026-06-10T12:00:00.000Z", before: "1", startedAt: "2026-07-10T12:00:00.000Z", done: false, channels: { "10001": { oldest: "5", read: 120, saved: 118, done: true }, "10002": { oldest: null, read: 0, saved: 0, done: false } } };
  assert.deepEqual(parseImportState(JSON.stringify(state)), state);
  assert.equal(parseImportState("{"), null);
  assert.equal(parseImportState(JSON.stringify({ choice: "weekly" })), null);
  assert.equal(parseImportState(undefined), null);
  const running = importView(state, true);
  assert.deepEqual(running, { choice: "d30", running: true, done: false, stopped: false, read: 120, saved: 118, channels: 2, channelsDone: 1 });
  assert.equal(importLine(running), "Importing: 118 messages so far, 1 of 2 channels done. It keeps going if you leave this page.");
  assert.equal(importLine(importView({ ...state, done: true }, false)), "118 messages imported from 2 channels.");
  assert.equal(importLine(importView({ ...state, stopped: true }, false)), "Import stopped. 118 messages came in.");
  assert.equal(importLine(null), "No past messages were imported.");
});

test("the flow's address", () => {
  assert.equal(setupHref(), "?tab=settings&settings=league&group=messages&discordSetup=server");
  assert.equal(setupHref("managers"), "?tab=settings&settings=league&group=messages&discordSetup=managers");
});

test("a save of the matches can reach every team of the biggest league twice over, and gives up after a few refusals", () => {
  assert.ok(MATCH_ROLE_MEMBERS_MAX >= 2 * TEAM_COUNT_MAX, "the cap sits above any real league");
  assert.ok(MATCH_ROLE_REFUSALS_MAX >= 1 && MATCH_ROLE_REFUSALS_MAX <= 5);
});
