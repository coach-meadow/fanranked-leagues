import { test } from "node:test";
import assert from "node:assert/strict";
import {
  seasonButtonLabel, tieBreakLine, barWidth, boxClass, dots, headlineCats, homeBoxClass, lastFive, managerWord, moveWords, movesText, pctGbText, powerLine, titleWords, weekDatesLine,
} from "./format";
import type { MoveAsset, MoveModel } from "../../../fun/MoveCard";

test("dots joins the present parts with the spec's separator", () => {
  assert.equal(dots("Sam", null, "Wed, Jul 1", "", false), "Sam · Wed, Jul 1");
  assert.equal(dots(null, undefined), "");
});

test("titleWords capitalizes a read's own words, keeping short joining words lower", () => {
  assert.equal(titleWords("2027 · 10 teams"), "2027 · 10 Teams");
  assert.equal(titleWords("the best of the rest"), "The Best of the Rest");
  assert.equal(titleWords(null), "");
});

test("managerWord says You, Open Team or the manager", () => {
  assert.equal(managerWord({ id: "a" }, "a"), "You");
  assert.equal(managerWord({ id: "b", open: true }, "a"), "Open Team");
  assert.equal(managerWord({ id: "b", manager: " Sam " }, "a"), "Sam");
  assert.equal(managerWord({ id: "b" }, null), null);
  assert.equal(managerWord(null, "a"), null);
});

test("movesText pluralizes", () => {
  assert.equal(movesText(0), "0 Moves");
  assert.equal(movesText(1), "1 Move");
  assert.equal(movesText(2), "2 Moves");
});

test("pctGbText reads Leads for the leader and N GB otherwise", () => {
  assert.equal(pctGbText(0.641, "-"), ".641 · Leads");
  assert.equal(pctGbText(0.544, "38.5"), ".544 · 38.5 GB");
});

test("lastFive keeps the last weeks oldest first and pads weeks still to play", () => {
  assert.deepEqual(lastFive(["W", "L", "T", "W", "W", "L"]), ["l", "t", "w", "w", "l"]);
  assert.deepEqual(lastFive(["W", "L"]), ["w", "l", "", "", ""]);
  assert.deepEqual(lastFive([]), ["", "", "", "", ""]);
});

test("boxClass: navy the left team, green the right, gray tied, whichever side is on the left", () => {
  assert.equal(boxClass("a", "a"), "l");
  assert.equal(boxClass("b", "a"), "r");
  assert.equal(boxClass("b", "b"), "l");
  assert.equal(boxClass("a", "b"), "r");
  assert.equal(boxClass("tie", "a"), "t");
  assert.equal(boxClass(undefined, "a"), "t");
});

test("homeBoxClass: green you won, red they did, plain tied", () => {
  assert.equal(homeBoxClass("b", "b"), "w");
  assert.equal(homeBoxClass("a", "b"), "l");
  assert.equal(homeBoxClass("tie", "a"), "");
});

test("headlineCats picks the classic four, then fills from the band's order", () => {
  assert.deepEqual(headlineCats(["R", "H", "2B", "HR", "RBI", "SB", "AVG", "OBP", "SLG"], false), ["R", "HR", "SB", "AVG"]);
  assert.deepEqual(headlineCats(["W", "L", "K_P", "HLD", "SV", "QS", "ERA", "WHIP", "K9"], true), ["W", "K_P", "ERA", "WHIP"]);
  assert.deepEqual(headlineCats(["OBP", "SLG"], false), ["OBP", "SLG"]);
});

test("barWidth scales to the largest value and clamps", () => {
  assert.equal(barWidth(50, 100), "50.0%");
  assert.equal(barWidth(150, 100), "100.0%");
  assert.equal(barWidth(-3, 100), "0.0%");
  assert.equal(barWidth(5, 0), "0%");
});

test("powerLine reads the place, its move and the last three", () => {
  assert.equal(powerLine({ place: 6, move: 5, form: "2-1 last 3" }), "Standings 6th ▲5 · Last 3: 2-1");
  assert.equal(powerLine({ place: 3, move: 0, form: "2-1" }), "Standings 3rd · Last 3: 2-1");
  assert.equal(powerLine({}), "");
});

test("weekDatesLine joins the two days, empty without both", () => {
  assert.equal(weekDatesLine("2026-07-06", "2026-07-12T00:00:00Z", (d) => d), "2026-07-06 to 2026-07-12");
  assert.equal(weekDatesLine(null, "2026-07-12", (d) => d), "");
});

test("moveWords words today's ledger cards: claims, adds, drops, commissioner moves and trades", () => {
  const at = "2026-07-08T16:00:00Z";
  const p = (name: string, note: string | null = null): MoveAsset => ({ key: name, kind: "player", name, note });
  const done = { status: "executed" };
  const claim: MoveModel = { key: "1", at, kind: "claim", teamName: "Rally Boys", added: [p("Carson Williams", "Won off Waivers for $11")], dropped: [p("Jose Altuve")] };
  assert.deepEqual(moveWords(claim, { ...done, payload: { bid: 11 } }, "Claim"), { teams: ["Rally Boys"], verb: "won Carson Williams for $11", sub: "Dropped Jose Altuve · Wed, Jul 8", tag: "Claim", trade: false });
  const pending: MoveModel = { ...claim, status: { text: "Pending" } };
  assert.deepEqual([moveWords(pending, { status: "pending", payload: { bid: 11 } }, "Claim").verb, moveWords(pending, { status: "pending" }, "Claim").sub], ["claimed Carson Williams", "Dropped Jose Altuve · Pending · Wed, Jul 8"], "a pending claim has won nothing yet");
  // Rally Boys sent Spencer Jones and got Cole Carrigg: the line names what the first team gave up first.
  const trade: MoveModel = { key: "2", at: "2026-06-20T16:00:00Z", kind: "trade", added: [], dropped: [], sides: [{ teamId: "r", teamName: "Rally Boys", assets: [p("Cole Carrigg")] }, { teamId: "b", teamName: "Backdoor Sliders", assets: [p("Spencer Jones")] }] };
  assert.deepEqual(moveWords(trade, done, "Trade"), { teams: ["Rally Boys", "Backdoor Sliders"], verb: "traded", sub: "Spencer Jones for Cole Carrigg · Sat, Jun 20", tag: "Trade", trade: true });
  assert.equal(moveWords({ key: "3", at, kind: "drop", teamName: "Mud Hens", added: [], dropped: [p("Willi Castro")] }, done, "Drop").verb, "dropped Willi Castro");
  assert.deepEqual(moveWords({ key: "4", at, kind: "add_drop", teamName: "Mud Hens", added: [p("Nick Kurtz", "From Free Agents")], dropped: [p("Willi Castro")] }, done, "Add"), { teams: ["Mud Hens"], verb: "added Nick Kurtz", sub: "Dropped Willi Castro · Wed, Jul 8", tag: "Add", trade: false });
  const placed = moveWords({ key: "5", at, kind: "commish", teamName: "Cutter Club", added: [p("Zack Gelof", "Placed by the commissioner")], dropped: [] }, done, "Commish");
  assert.deepEqual([placed.verb, placed.sub, placed.tag], ["got Zack Gelof", "Placed by the commissioner · Wed, Jul 8", "Commish"], "today's ledger lists commissioner moves; so does the card");
  const moved = moveWords({ key: "6", at, kind: "commish", teamName: "Cutter Club", added: [], dropped: [p("Zack Gelof", "Moved to Mud Hens by the commissioner")] }, done, "Commish");
  assert.deepEqual([moved.verb, moved.sub], ["lost Zack Gelof", "Moved to Mud Hens by the commissioner · Wed, Jul 8"]);
});

test("seasonButtonLabel reads the spec's closed button", () => {
  assert.equal(seasonButtonLabel(2026), "2026 Season");
});

test("tieBreakLine words the tiebreakers, never the raw key", () => {
  assert.equal(tieBreakLine(["h2h", "points_for", "division"]), "Ties break by head to head, then points for, then division.");
  assert.equal(tieBreakLine(["category_wins", "odd_key"]), "Ties break by category wins, then odd key.");
});
