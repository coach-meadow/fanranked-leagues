/**
 * The Dynasty ledger's words: the stage line and the sheet behind What to Do, the Draft
 * Room's way in, the Contract Slots, the contracts heading. Copy rules: Title Case labels, no em dashes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  arbitrationLine, auctionLine, awayWords, contractsHead, decisionLine, inSeasonLine, lotDetail, lotTimeShort, offseasonLine, preDraftLine, roomLine, slotRows, stageName, yearsLine,
} from "./dynastyLedgerWords";

const noDash = (s: string) => assert.ok(!s.includes("—"), `no em dash: ${s}`);

test("awayWords: Today, Tomorrow, N days", () => {
  assert.equal(awayWords("2026-08-14", "2026-08-14"), "Today");
  assert.equal(awayWords("2026-08-14", "2026-08-15"), "Tomorrow");
  assert.equal(awayWords("2026-08-14", "2026-09-02T04:00:00Z"), "19 days");
  assert.equal(awayWords("2026-08-14", "2026-08-12"), "2 days ago");
  assert.equal(awayWords("2026-08-14", "2026-08-13"), "Yesterday");
});

test("stageName: the startup draft by its format", () => {
  assert.equal(stageName("draft", "auction"), "Auction Live");
  assert.equal(stageName("draft", "snake"), "Draft Live");
  assert.equal(stageName("fa"), "Free-Agent Auction");
  assert.equal(stageName("off"), "Offseason");
});

test("inSeasonLine: the next key date and the room a trade has to fit", () => {
  const l = inSeasonLine({ today: "2026-08-14", calendar: { tradeDeadline: "2026-08-15", playoffsStart: "2026-09-07" }, room: 3, cap: 260, ending: 6, overCapBlocked: true });
  assert.equal(l.k, "In Season");
  assert.equal(l.due, "Sat, Aug 15 · Tomorrow");
  assert.equal(l.calm, false);
  assert.match(l.line, /^You have \$3 of room under the \$260 cap/);
  assert.match(l.info ?? "", /^Trade Deadline: Sat, Aug 15\./);
  assert.match(l.line, /6 deals end after this season\.$/);
  assert.match(l.info ?? "", /blocked in season/);
  const late = inSeasonLine({ today: "2026-10-01", calendar: { tradeDeadline: "2026-08-15" }, room: 10, cap: 260, ending: 1, overCapBlocked: false });
  assert.equal(late.due, "Season Under Way");
  assert.equal(late.calm, true);
  assert.match(late.line, /1 deal end/);
  noDash(l.line);
});

test("offseasonLine: the phase on now and the next one", () => {
  const l = offseasonLine({ today: "2027-02-20", current: "trading", phases: [
    { key: "trading", label: "Offseason Trading", help: "Trades are open.", from: "2026-11-09", state: "now" },
    { key: "rosterDeadline", label: "Roster Deadline", help: "Last cuts.", from: "2027-03-01", state: "next" },
  ] });
  assert.equal(l.k, "Offseason Trading");
  assert.equal(l.due, "Roster Deadline Mar 1 · 9 days");
  assert.equal(l.line, "Trades are open. Next: Roster Deadline, Mon, Mar 1.");
  assert.equal(l.calm, true);
});

test("decisionLine, arbitrationLine: when the window closes and what it asks", () => {
  const d = decisionLine({ window: { closesOn: "2026-11-23", daysLeft: 10 }, kept: false, tagLine: "Your team has used its tag for 2027.", help: "Tag or let go." });
  assert.equal(d.due, "Closes Nov 23 · 10 days left");
  assert.match(d.line, /tag him for one year, or let him go/);
  assert.match(d.line, /used its tag for 2027\.$/);
  assert.match(decisionLine({ window: null, kept: true, tagLine: null, help: null }).line, /re-sign him/);
  assert.equal(decisionLine({ window: null, kept: true, tagLine: null, help: null }).due, "Open Now");
  const a = arbitrationLine({ window: { closesOn: "2027-02-01", daysLeft: 1 }, budgetLine: "$11 of $25 left.", owedLine: "You still owe $2." });
  assert.equal(a.due, "Closes Feb 1 · 1 day left");
  assert.equal(a.line, "$11 of $25 left. Each dollar raises that player's salary when it closes.");
  assert.equal(a.info, "You still owe $2.");
});

test("auctionLine: the next lot's close, the room and top bid, the slots without the no-limit line", () => {
  const l = auctionLine({ nextTimeLeft: "2 hr 28 min left", room: 37, openSpots: 13, topBid: 25, slotsLine: "3-Year Deals: 2 of 6 left · 1-Year Deals: No limit", rules: null });
  assert.equal(l.due, "Next Lot Closes in 2 hr 28 min");
  assert.equal(l.line, "Blind bids. Your room is $37 for 13 open spots, so your top bid is $25. 3-Year Deals: 2 of 6 left.");
  const none = auctionLine({ nextTimeLeft: null, room: 1, openSpots: 1, topBid: 1, slotsLine: null, rules: null });
  assert.equal(none.due, "No Lots Open");
  assert.equal(none.calm, true);
  assert.match(none.line, /for 1 open spot,/);
});

test("lotTimeShort and lotDetail: a lot's time left and its line", () => {
  assert.equal(lotTimeShort("2 hr 28 min left"), "2h 28m");
  assert.equal(lotTimeShort("45 min left"), "45m");
  assert.equal(lotTimeShort("3 hr left"), "3h");
  assert.equal(lotDetail({ closesText: "Dec 6, 2:57 PM ET", price: 12, myBidLine: null }), "Price $12 · Closes Dec 6, 2:57 PM");
  assert.equal(lotDetail({ closesText: "Dec 6, 2:57 PM ET", price: null, myBidLine: "1 year at $8" }), "Your bid: 1 year at $8 · Closes Dec 6, 2:57 PM");
});

test("yearsLine, preDraftLine, roomLine", () => {
  const y = yearsLine({ deadline: "2026-03-20T16:00:00Z", hoursLeft: 30, help: null });
  assert.equal(y.k, "Set Contract Years");
  assert.equal(y.due, "By Fri, Mar 20 · 30 hours left");
  // The last hour reads as the Set Years card reads it (setYearsPlayerNote), never "1 hours left".
  assert.equal(yearsLine({ deadline: "2026-03-20T16:00:00Z", hoursLeft: 1, help: null }).due, "By Fri, Mar 20 · under an hour left");
  assert.equal(yearsLine({ deadline: null, hoursLeft: null, help: null }).due, "Open Now");
  const p = preDraftLine({ today: "2026-03-01", draftAt: "2026-03-08T23:00:00Z", live: true, auction: true, rounds: 26, cap: 260, help: null });
  assert.equal(p.due, "Sun, Mar 8 · 7 days");
  assert.match(p.line, /^Sun, Mar 8, live\. \$260 a team for 26 roster spots\./);
  assert.equal(preDraftLine({ today: "2026-03-01", draftAt: null, live: false, auction: false, rounds: null, cap: 260, help: null }).due, "Draft Not Scheduled");
  assert.equal(roomLine({ rookie: true, auction: false, startedAt: null }).head, "Rookie Draft Is Live");
  assert.equal(roomLine({ rookie: false, auction: true, startedAt: null }).head, "Startup Auction Is Live");
  assert.equal(roomLine({ rookie: false, auction: false, startedAt: null }).when, "Under Way");
  const fa = roomLine({ rookie: false, auction: true, startedAt: null, freeAgent: true });
  assert.equal(fa.head, "Free-Agent Auction Is Live");
  assert.ok(!fa.line.includes("ready for their years"));
  assert.equal(stageName("draft", "auction", true), "Free-Agent Auction");
});

test("slotRows and contractsHead", () => {
  const rows = slotRows([{ years: 3, count: 6, left: 2 }, { years: 1, count: null, left: null }], true);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0][1], "2 of 6 left");
  assert.deepEqual(rows[1][1], "No limit");
  assert.equal(rows[2][0], "Rookie Deals");
  assert.equal(slotRows([], false).length, 0);
  assert.deepEqual(contractsHead("in", 2026), { title: "My Contracts", meta: "Salary" });
  assert.deepEqual(contractsHead("dec", 2027), { title: "My Contracts for 2027", meta: "Salary" });
  assert.deepEqual(contractsHead("years", 2026), { title: "Players You Won", meta: "Price" });
});
