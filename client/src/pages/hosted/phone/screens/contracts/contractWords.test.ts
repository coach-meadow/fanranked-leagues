/** The hosted phone contract panels' wording (spec block `contracts`), on the shapes GET L/contracts/offseason sends. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dealsLine, owedHead, phoneWords, endsLine, firstWithMine, keptDetail, phaseRows, tagLabel } from "./contractWords";

const phases = [
  { key: "rollover", label: "Rollover", state: "past", to: null },
  { key: "decision", label: "Decision Window", state: "now", to: "2026-11-23" },
  { key: "arbitration", label: "Arbitration", state: "next", to: "2027-02-01" },
  { key: "faAuction", label: "Free-Agent Auction", state: "later", to: null },
];

test("phaseRows: the dates still ahead or open, in order; every one when all are past", () => {
  assert.deepEqual(phaseRows(phases).map((p) => p.key), ["decision", "arbitration", "faAuction"]);
  assert.deepEqual(phaseRows([{ state: "past" }, { state: "past" }]).length, 2);
});

test("endsLine: Decision Window Ends Nov 23", () => {
  assert.equal(endsLine({ current: "decision", phases }), "Decision Window Ends Nov 23");
  assert.equal(endsLine({ current: "faAuction", phases }), "Free-Agent Auction");
  assert.equal(endsLine({ current: "season", phases }), null);
  assert.equal(endsLine(null), null);
});

test("firstWithMine: the first three, the viewer's team kept in view", () => {
  const owed = [{ teamId: "a" }, { teamId: "b" }, { teamId: "c" }, { teamId: "me" }];
  assert.deepEqual(firstWithMine(owed, "me", 3).map((o) => o.teamId), ["a", "b", "me"]);
  assert.deepEqual(firstWithMine(owed, "b", 3).map((o) => o.teamId), ["a", "b", "c"]);
  assert.deepEqual(firstWithMine(owed, null, 3).map((o) => o.teamId), ["a", "b", "c"]);
});

test("tagLabel: Tag $26, Tag Used once the tag is spent, else Tag", () => {
  assert.equal(tagLabel({ allowed: true, salary: 26 }, "$"), "Tag $26");
  assert.equal(tagLabel({ allowed: false, why: "Your team has used its tag for 2027." }, "$"), "Tag Used");
  assert.equal(tagLabel({ allowed: false, why: "Only deals that ran out can be tagged." }, "$"), "Tag");
});

test("keptDetail: Next Season $66 · Cut Costs $30 dead money, or the read's own words", () => {
  assert.deepEqual(keptDetail({ next: "$66", cut: "$30 dead money", cutFree: false }), { next: "Next Season $66", cut: "Cut Costs $30 dead money", free: false });
  assert.deepEqual(keptDetail({ next: "Contract ends", cut: "Free", cutFree: true }), { next: "Contract ends", cut: "Cut Is Free", free: true });
});

test("dealsLine: what to do, the closing day and the shared tag sentence; outside the window, the window's line", () => {
  const w = { open: true, closesOn: "2026-11-23", line: "The Decision Window is open through Nov 23 (10 days left)." };
  assert.equal(dealsLine({ kept: false, window: w, sharedTag: "Your team has used its tag for 2027." }), "Tag one for a year or let him go to the Free-Agent Auction. Anyone not tagged by Nov 23 is let go. Your tag for 2027 is used.");
  assert.equal(dealsLine({ kept: true, window: w, sharedTag: null }), "Tag one for a year, re-sign him or let him go to the Free-Agent Auction. Anyone with no decision by Nov 23 is let go.");
  assert.equal(dealsLine({ kept: false, window: { open: false, closesOn: "2026-11-23", line: "The Decision Window opens Nov 9." }, sharedTag: null }), "The Decision Window opens Nov 9.");
});

test("owedHead: 8 Teams, 145 Decisions; one of each; nobody owes", () => {
  assert.equal(owedHead(8, 145), "8 Teams, 145 Decisions");
  assert.equal(owedHead(1, 1), "1 Team, 1 Decision");
  assert.equal(owedHead(0, 0), null);
});

test("phoneWords: the spec's shorter tag sentence; any other sentence as the read sends it", () => {
  assert.equal(phoneWords("Your team has used its tag for 2027."), "Your tag for 2027 is used.");
  assert.equal(phoneWords("He was tagged last season."), "He was tagged last season.");
  assert.equal(phoneWords(null), null);
});
