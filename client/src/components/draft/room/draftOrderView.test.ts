/**
 * How a draft's order was set (draft room overhaul #12): the classic room's order panel and the live room's sheet and
 * pre-draft card read these lines, word for word what the classic panel said before they moved here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lotteryNote, orderHowLine } from "./draftOrderView";
import type { OrderLog } from "@/pages/hosted/fun/FunDraftRoom";

const at = "2027-03-01T00:00:00Z";
const lottery: OrderLog = {
  method: "lottery", order: ["f2", "f1", "f3", "f4"], by: "c", at, source: "standings",
  lottery: { config: { teams: 3, style: "nba", drawn: 2 }, pool: ["f1", "f2", "f3"], odds: { f1: 50, f2: 30, f3: 20 }, winners: ["f2", "f1"], draws: [], landed: { f2: 1, f1: 2 }, seed: 7 },
};

test("each way the order is set reads as the classic room said it", () => {
  assert.equal(orderHowLine(null), "Team slot order");
  assert.equal(orderHowLine(undefined), "Team slot order");
  assert.equal(orderHowLine({ method: "random", order: [], by: "c", at }), "Random draw");
  // A draw that waited for a full league says when it ran.
  assert.equal(orderHowLine({ method: "random", order: [], by: "system", at, source: "full" }), "Random draw once every team was claimed");
  assert.equal(orderHowLine({ method: "random", order: [], by: "system", at, source: "start" }), "Random draw as the draft started");
  assert.equal(orderHowLine({ method: "manual", order: [], by: "c", at }), "Set by the commissioner");
  assert.equal(orderHowLine({ method: "standings", order: [], by: "c", at, source: "standings" }), "Reverse standings: the worst team picks first");
  assert.equal(orderHowLine({ method: "standings", order: [], by: "c", at, source: "draft_position" }), "Reverse team slots (nothing has scored yet)");
  assert.match(orderHowLine(lottery), /^Lottery: 2 of 3 lottery picks drawn \(.+\), the rest by reverse standings$/);
  assert.match(orderHowLine({ ...lottery, source: "draft_position" }), /the rest by team slot$/);
  // A style the labels do not know shows as itself.
  assert.match(orderHowLine({ ...lottery, lottery: { ...lottery.lottery!, config: { ...lottery.lottery!.config, style: "house" } } }), /\(house\)/);
  for (const log of [null, lottery]) assert.doesNotMatch(orderHowLine(log), /—|\.$/, "no em-dash, and the caller adds the period");
});

test("a lottery team's odds, and the pick it won; nothing for a team outside it or an order without one", () => {
  assert.equal(lotteryNote(lottery, "f1"), "50% odds, won pick 2");
  assert.equal(lotteryNote(lottery, "f3"), "20% odds");
  assert.equal(lotteryNote(lottery, "f4"), null, "the team outside the lottery");
  assert.equal(lotteryNote({ method: "random", order: [], by: "c", at }, "f1"), null);
  assert.equal(lotteryNote(null, "f1"), null);
});
