/**
 * The words of the Keeper, Salary Cap and Dynasty Front Office ledger (direction B, part 2): the stage names, the stage
 * lines and their sheets, the checklists, the Draft Room line, the heads, the empty cards and the pool heads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assetsChecklist, assetsLine, assetsMeta, assetsStageName, dayAway, dayFromIso, emptyPlayers, nextKeeperDeadline, foRoomLine, keeperChecklist, keeperHead, keeperLine, keeperStageName, poolHead,
  type KeeperLineInput,
} from "./foLedgerWords";

const MIDWEST: KeeperLineInput = {
  stage: "kd", cost: "none", values: true, auction: false, season: 2027, count: 2, countLine: "2 of 2 kept",
  suggestLine: "Suggested Keepers picked the two with the most 2027 Proj $.", kept: 2, keptValue: 56.6, room: null, spots: 21, maxBid: null,
  slot: 8, teams: 12, rounds: 23, deadline: { day: "Mon, Mar 1", away: "86 days" }, draft: { day: "Sun, Mar 14", away: "99 days" }, inflation: null, unit: "$",
};
const CAP: KeeperLineInput = { ...MIDWEST, cost: "salary", auction: true, count: 10, countLine: "5 of 10 kept", room: 240, maxBid: 223, spots: 18, rounds: 23 };

test("dayAway and the stage names", () => {
  assert.equal(dayAway({ day: "Mon, Mar 1", away: "9 days" }), "Mon, Mar 1 · 9 days");
  assert.equal(dayAway({ day: "Mon, Mar 1", away: "today" }), "Mon, Mar 1 · Today");
  assert.equal(dayAway({ day: "Mon, Mar 1", away: null }), "Mon, Mar 1");
  assert.deepEqual(["pre", "draft", "in", "kd", "next"].map((s) => keeperStageName(s as "in", false)), ["Pre-Draft", "Draft Live", "In Season", "Keeper Deadline", "Keepers Locked"]);
  assert.equal(keeperStageName("draft", true), "Auction Live");
  assert.deepEqual(["pre", "draft", "in", "off"].map((s) => assetsStageName(s as "in")), ["Pre-Draft", "Draft Live", "In Season", "Offseason"]);
});

test("dayFromIso and nextKeeperDeadline: a calendar day or a draft time as the reads print it", () => {
  assert.deepEqual(dayFromIso("2027-03-01", "2026-12-05"), { day: "Mon, Mar 1", away: "86 days" });
  assert.deepEqual(dayFromIso("2027-03-15T00:30:00.000Z", "2027-03-14"), { day: "Sun, Mar 14", away: "today" }, "a time is read on the Eastern day");
  assert.deepEqual(dayFromIso("2026-03-01", "2026-12-05"), { day: "Sun, Mar 1", away: null });
  assert.equal(dayFromIso(null, "2026-12-05"), null);
  assert.deepEqual(nextKeeperDeadline("2027-03-01", "2026-08-09"), { day: "Mon, Mar 1, 2027", away: "204 days" });
  assert.equal(nextKeeperDeadline("2026-03-01", "2026-08-09"), null, "last spring's deadline: not set yet");
  assert.equal(nextKeeperDeadline(null, "2026-08-09"), null);
});

test("keeperLine at the deadline: the count, what keeping costs, the Suggested Keepers and the time behind (i)", () => {
  const l = keeperLine(MIDWEST);
  assert.deepEqual([l.k, l.due, l.calm, l.line], ["Keeper Deadline", "Mon, Mar 1 · 86 days", false, "2 of 2 kept, free to keep. Everyone else goes back into the draft."]);
  assert.equal(l.info, "Suggested Keepers picked the two with the most 2027 Proj $. Save them by Mon, Mar 1, 11:59 PM ET.");
  assert.equal(keeperLine(CAP).line, "5 of 10 kept. Each keeper costs his 2027 salary, and what is left is your auction money.");
  assert.equal(keeperLine({ ...MIDWEST, cost: "pick" }).line, "2 of 2 kept. Each keeper costs a draft round. Everyone else goes back into the draft.");
  assert.equal(keeperLine({ ...MIDWEST, deadline: null }).due, "Open Now");
});

test("keeperLine in season: next year's deadline on the line, or Not Set", () => {
  const l = keeperLine({ ...MIDWEST, stage: "in", deadline: { day: "Mon, Mar 1, 2027", away: null } });
  assert.deepEqual([l.k, l.due, l.calm], ["In Season", "Keeper Deadline Mon, Mar 1, 2027", true]);
  assert.equal(l.line, "2 of 2 kept, $56.6 of 2027 Frank $. Keeping is free in this league; you can change them until the keeper deadline.");
  assert.equal(keeperLine({ ...MIDWEST, stage: "in", deadline: null }).due, "Keeper Deadline Not Set");
  assert.equal(keeperLine({ ...CAP, stage: "in" }).line, MIDWEST.suggestLine, "a cap league's line is the Suggested Keepers' own");
});

test("keeperLine after the deadline and before a first draft", () => {
  const n = keeperLine({ ...MIDWEST, stage: "next", draft: { day: "Sun, Mar 14", away: "9 days" } });
  assert.deepEqual([n.k, n.due, n.line], ["Keepers Locked", "Sun, Mar 14 · 9 days", "You kept 2. You pick 8th in round 1 and fill 21 spots."]);
  assert.equal(keeperLine({ ...CAP, stage: "next" }).line, "You kept 2. You take $240 into the auction for 18 spots; your top bid is $223.");
  assert.equal(keeperLine({ ...MIDWEST, stage: "next", draft: null }).due, "Draft Not Scheduled");
  const p = keeperLine({ ...MIDWEST, stage: "pre", draft: { day: "Sun, Mar 14", away: "13 days" } });
  assert.equal(p.line, "Sun, Mar 14, snake, 23 rounds. You pick 8th. From next year you may keep up to 2 at no cost.");
  assert.equal(keeperLine({ ...CAP, stage: "pre", room: 260 }).line, "Sun, Mar 14, live. $260 a team for 23 spots. From next year you may keep up to 10, each at his salary plus the league's raise.");
  assert.equal(keeperLine({ ...MIDWEST, stage: "pre", draft: null }).line, "23 rounds. You pick 8th. From next year you may keep up to 2 at no cost.");
});

test("keeperChecklist: the draft order (or budget), the keepers to come, the rounds", () => {
  assert.deepEqual(keeperChecklist(MIDWEST), [
    { title: "Draft Order", line: "You pick 8th of 12", ok: true },
    { title: "Keepers From Next Year", line: "Up to 2, free", ok: true },
    { title: "Rounds", line: "23", ok: false },
  ]);
  assert.deepEqual(keeperChecklist({ ...CAP, room: 260 }).map((c) => c.title + ": " + c.line), ["Your Budget: $260 for 23 spots", "Keepers From Next Year: Up to 10, each at his salary plus the league's raise"]);
  assert.equal(keeperChecklist({ ...MIDWEST, slot: null })[0].ok, false);
});

test("assetsLine: in season, the offseason, before the startup draft", () => {
  const seasons = [2027, 2028, 2029, 2030, 2031, 2032, 2033];
  const o = { team: "Northside Nine", total: 1500, rank: 3, u25Rank: 8, seasons, tradeDeadline: { day: "Sat, Aug 15", away: "36 days" }, draft: null, unit: "$" };
  const i = assetsLine({ ...o, stage: "in" });
  assert.deepEqual([i.k, i.due], ["In Season", "Sat, Aug 15 · 36 days"]);
  assert.equal(i.line, "Northside Nine has $1,500.0 of seven-year Frank $, 3rd in the league, and 8th for players under 25.");
  assert.equal(i.info, "Trade Deadline: Sat, Aug 15. Seven-year Frank $ counts 2027 to 2033.");
  const off = assetsLine({ ...o, stage: "off", draft: { day: "Sun, Mar 14", away: "99 days" } });
  assert.deepEqual([off.k, off.due], ["Offseason", "Draft Sun, Mar 14"]);
  assert.equal(assetsLine({ ...o, stage: "off" }).due, "Trades Are Open");
  assert.equal(assetsLine({ ...o, stage: "pre", draft: { day: "Sun, Mar 14", away: "22 days" } }).line, "Sun, Mar 14. Everyone you take stays year to year, so seven seasons of value count, not just this one.");
  assert.deepEqual(assetsChecklist({ seasons }).map((c) => c.line), ["Not set yet: the commissioner sets it", "The full roster, Minors included", "Seven seasons of Frank $, 2027 to 2033"]);
});

test("foRoomLine: what is live in the Draft Room", () => {
  assert.equal(foRoomLine({ kind: "keeper", auction: false, startup: false, startedAt: null }).head, "Draft Is Live");
  assert.equal(foRoomLine({ kind: "keeper", auction: true, startup: false, startedAt: null }).head, "Auction Draft Is Live");
  assert.equal(foRoomLine({ kind: "dynasty", auction: false, startup: true, startedAt: null }).head, "Startup Draft Is Live");
  assert.equal(foRoomLine({ kind: "keeper", auction: false, startup: false, startedAt: null }).when, "Under Way");
  assert.match(foRoomLine({ kind: "keeper", auction: false, startup: false, startedAt: "2027-03-14T23:00:00.000Z" }).when, /^Started 7:00 PM/);
});

test("the heads, the empty cards and the pool heads", () => {
  assert.deepEqual(keeperHead({ stage: "kd", season: 2027, salary: false, values: true }), { title: "Pick My Keepers", meta: "2027 Frank $" });
  assert.deepEqual(keeperHead({ stage: "in", season: 2027, salary: true, values: true }), { title: "My Keepers for 2027", meta: "2027 Salary" });
  assert.deepEqual(keeperHead({ stage: "draft", season: 2027, salary: false, values: false }), { title: "My Keepers, Locked", meta: "" });
  assert.deepEqual(keeperHead({ stage: "pre", season: 2027, salary: true, values: true }), { title: "My Team", meta: "" });
  assert.equal(assetsMeta(7, true), "Seven-Year Frank $");
  assert.equal(assetsMeta(7, false), "");
  assert.equal(emptyPlayers("keeper", "pre"), "No players yet. Your roster fills at the draft; keepers start next year.");
  assert.equal(emptyPlayers("dynasty", "draft"), "No players yet. Your team shows here when the startup draft ends.");
  assert.deepEqual(poolHead({ kind: "dynasty", stage: "off", season: 2027 }), { title: "Prospects Not on a Roster", meta: "Prospect Rank", short: "Best Prospects Not on a Roster" });
  assert.deepEqual(poolHead({ kind: "keeper", stage: "next", season: 2027 }), { title: "Draft Pool", meta: "2027 Frank $", short: "Best Players Thrown Back" });
  assert.deepEqual(poolHead({ kind: "keeper", stage: "pre", season: 2027 }), { title: "Players by 2027 Frank $", meta: "Frank $", short: "Best Players by 2027 Frank $" });
});
