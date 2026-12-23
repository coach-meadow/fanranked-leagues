/** The League tab's chat card (chatCard.ts, board Chat-Proposed): people's lines in the main channel, the feeds folded into one row. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardTalkLines, channelLabel, feedFold } from "./chatCard";

test("talk: Fantasy Baseball Leagues's lines are left out; the last three things people said, oldest first", () => {
  const line = (id: string, userId: string) => ({ id, userId });
  const main = [line("1", "u1"), line("2", "system"), line("3", "u2"), line("4", "u1"), line("5", "system"), line("6", "u3")];
  assert.deepEqual(cardTalkLines(main).map((m) => m.id), ["3", "4", "6"]);
  assert.deepEqual(cardTalkLines([line("1", "system")]), [], "only Fantasy Baseball Leagues has written: nothing said yet");
});

test("feeds: every feed channel's new lines in all, the busiest first (list order breaks a tie); talk channels never count", () => {
  const view = (slug: string, kind: "talk" | "feed", unread: number) => ({ slug, kind, unread });
  const channels = [view("general", "talk", 4), view("league-updates", "feed", 10), view("trades", "feed", 0), view("injuries", "feed", 5), view("trade-block", "feed", 0), view("rules", "feed", 6), view("trade-talk", "talk", 2)];
  assert.deepEqual(feedFold(channels), { title: "21 League Updates", line: "League Updates 10 · Rules 6 · Injuries 5", openSlug: "league-updates" });
  assert.deepEqual(feedFold([view("injuries", "feed", 1), view("trade-block", "feed", 1)]), { title: "2 League Updates", line: "Injuries 1 · Trade Block 1", openSlug: "injuries" });
  assert.equal(feedFold([view("waivers", "feed", 1)])!.title, "1 League Update");
  assert.equal(feedFold([view("general", "talk", 9), view("rules", "feed", 0)]), null, "nothing new in the feeds: no row");
  assert.equal(channelLabel("league-updates"), "League Updates");
  assert.equal(channelLabel("trade-block"), "Trade Block");
});
