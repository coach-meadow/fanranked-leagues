import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_MAX, LEAGUE_CHAT_REACTIONS, chatBody, chatImagePath, chatReactionChips, isLeagueChatReaction, mentionTargets, mentionText, withReaction } from "./leagueChat";

const [UP, FIRE, LOL] = LEAGUE_CHAT_REACTIONS;

test("a message is trimmed and cut to 500; blank is nothing", () => {
  assert.equal(chatBody("  hi  "), "hi");
  assert.equal(chatBody("x".repeat(600)).length, CHAT_MAX);
  assert.equal(chatBody(undefined), "");
  assert.equal(chatBody(null), "");
  assert.equal(chatBody("   "), "");
  assert.equal(chatBody(42), "42");
});

test("six reactions, and nothing else is one", () => {
  assert.equal(LEAGUE_CHAT_REACTIONS.length, 6);
  for (const e of LEAGUE_CHAT_REACTIONS) assert.ok(isLeagueChatReaction(e));
  assert.equal(isLeagueChatReaction("\u{1F926}"), false, "a draft room reaction is not a league chat one");
  assert.equal(isLeagueChatReaction(""), false);
});

test("a toggle flips the reader's reaction, as the website's tap does", () => {
  const on = withReaction({}, UP, "a", "toggle");
  assert.deepEqual(on, { reactions: { [UP]: ["a"] }, changed: true });
  const off = withReaction(on.reactions, UP, "a", "toggle");
  assert.deepEqual(off, { reactions: {}, changed: true }, "an emoji nobody holds drops out");
  assert.deepEqual(withReaction(null, UP, "a", "toggle").reactions, { [UP]: ["a"] });
});

test("a set lands once and repeats without a change, on or off", () => {
  const start = { [UP]: ["b"] };
  const on = withReaction(start, UP, "a", true);
  assert.deepEqual(on, { reactions: { [UP]: ["b", "a"] }, changed: true });
  assert.deepEqual(start, { [UP]: ["b"] }, "the input is never edited");
  assert.deepEqual(withReaction(on.reactions, UP, "a", true), { reactions: on.reactions, changed: false });
  const off = withReaction(on.reactions, UP, "a", false);
  assert.deepEqual(off, { reactions: { [UP]: ["b"] }, changed: true });
  assert.equal(withReaction(off.reactions, UP, "a", false).changed, false);
  assert.equal(withReaction({}, FIRE, "a", false).changed, false);
});

test("chips: the six in picker order, counts, and whether the reader is one", () => {
  const chips = chatReactionChips({ [LOL]: ["a", "b"], [UP]: ["b"], [FIRE]: [], "\u{2B50}": ["c"] }, "a");
  assert.deepEqual(chips, [
    { emoji: UP, count: 1, mine: false },
    { emoji: LOL, count: 2, mine: true },
    { emoji: "\u{2B50}", count: 1, mine: false },
  ]);
  assert.deepEqual(chatReactionChips(undefined, "a"), []);
  assert.equal(chatReactionChips({ [UP]: ["a"] }, null)[0].mine, false);
});

test("@everyone reaches every manager, @team its manager, never the author", () => {
  const teams = [{ userId: "a", name: "Rally Boys" }, { userId: "b", name: "Northside Nine" }, { userId: null, name: "Open Seat" }, { userId: "c", name: "Bombers" }];
  assert.deepEqual(mentionTargets("hey @everyone", teams, "a"), ["b", "c"]);
  assert.deepEqual(mentionTargets("nice trade @northside nine", teams, "a"), ["b"]);
  assert.deepEqual(mentionTargets("@Rally Boys you there", teams, "a"), [], "your own team");
  assert.deepEqual(mentionTargets("no mention here", teams, "a"), []);
  assert.deepEqual(mentionTargets("@everyoneelse", teams, "a"), []);
});

test("an @mention reaches the longest team name it spells, not a shorter name inside it", () => {
  const teams = [{ userId: "a", name: "Author" }, { userId: "b", name: "Bob" }, { userId: "c", name: "Bobcats" }, { userId: "d", name: "A.J.'s (Team)" }];
  // "@Bobcats" is Bobcats, never Bob plus "cats" (the Discord copy and the bold in the chat already read it this way).
  assert.deepEqual(mentionTargets("great add @Bobcats", teams, "a"), ["c"]);
  assert.deepEqual(mentionTargets("@bob and @bobcats", teams, "a").sort(), ["b", "c"]);
  assert.deepEqual(mentionTargets("hi @A.J.'s (Team)!", teams, "a"), ["d"]);
});

test("a picture line gives its address; words give none", () => {
  assert.equal(chatImagePath("[image] /api/images/abc"), "/api/images/abc");
  assert.equal(chatImagePath("[image] https://example.com/a.png"), "https://example.com/a.png");
  assert.equal(chatImagePath("look [image] /api/images/abc"), null);
  assert.equal(chatImagePath("[image] javascript:alert(1)"), null);
});

test("the mention notice names the author and the start of the line", () => {
  assert.equal(mentionText("Rally Boys", "hi"), "Rally Boys: hi");
  assert.equal(mentionText(null, "x".repeat(200)), `A manager: ${"x".repeat(140)}`);
});
