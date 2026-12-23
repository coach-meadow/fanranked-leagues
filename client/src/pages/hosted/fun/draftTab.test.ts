import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countdownParts, pad2, clockText, draftSummary, roomOpensAtMs, roomIsOpen, isPreDraft, zoneAbbrev, timeWithZone, orderRows,
  fieldTag, groupByDivision, seriesWhen, dayRange, multipliersLine, seatInitials, clockOffset, type DivisionRow,
} from "./draftTab";

const START = "2026-09-29T02:00:00.000Z"; // Mon Sep 28, 7:00 PM PT
const S = Date.parse(START);
const MIN = 60_000;
const draft = { draftId: "d1", draftStatus: "scheduled", draftAt: START, mode: "live", format: "snake", order: "snake", rounds: 12, pickClockSeconds: 60, timezone: "America/Los_Angeles", roomOpensAt: "2026-09-29T01:00:00.000Z" };

test("countdown: days, hours, minutes; the last minute reads 1; done at the start", () => {
  assert.deepEqual(countdownParts(S, S - (24 * 60 + 100) * MIN), { days: 1, hours: 1, minutes: 40, done: false });
  assert.deepEqual(countdownParts(S, S - 30_000), { days: 0, hours: 0, minutes: 1, done: false });
  assert.deepEqual(countdownParts(S, S), { days: 0, hours: 0, minutes: 0, done: true });
  assert.deepEqual(countdownParts(S, S + MIN), { days: 0, hours: 0, minutes: 0, done: true });
  assert.equal(pad2(1), "01");
  assert.equal(pad2(40), "40");
});

test("draft line in the draft's own zone", () => {
  assert.equal(zoneAbbrev(S, "America/Los_Angeles"), "PT");
  assert.equal(zoneAbbrev(S, "America/New_York"), "ET");
  assert.equal(zoneAbbrev(S, "UTC"), "UTC");
  assert.equal(timeWithZone(S, "America/Los_Angeles"), "7:00 PM PT");
  assert.equal(draftSummary(draft, S - 2 * 24 * 60 * MIN), "Mon, Sep 28 · 7:00 PM PT · Live snake · 12 rounds · 60s per pick");
  assert.equal(draftSummary(draft, S - 2 * 60 * MIN), "Tonight · 7:00 PM PT · Live snake · 12 rounds · 60s per pick");
  assert.equal(draftSummary(draft, S - 2 * 24 * 60 * MIN, { clock: false }), "Mon, Sep 28 · 7:00 PM PT · Live snake · 12 rounds");
  assert.equal(draftSummary({ ...draft, mode: "slow", pickClockSeconds: 8 * 3600, order: "linear" }, S - 2 * 24 * 60 * MIN), "Mon, Sep 28 · 7:00 PM PT · Slow linear · 12 rounds · 8 hours per pick");
  assert.equal(clockText(120), "2 min per pick");
  assert.equal(clockText(3600), "1 hour per pick");
  assert.equal(clockText(null), "");
});

test("room gate on the client: server number first, open an hour before, open once running", () => {
  assert.equal(roomOpensAtMs(draft), S - 60 * MIN);
  assert.equal(roomOpensAtMs({ ...draft, roomOpensAt: null }), S - 60 * MIN);
  assert.equal(roomIsOpen(draft, S - 61 * MIN), false);
  assert.equal(roomIsOpen(draft, S - 60 * MIN), true);
  assert.equal(roomIsOpen({ ...draft, draftStatus: "active", roomOpensAt: null }, S - 600 * MIN), true);
  assert.equal(roomIsOpen({ ...draft, draftAt: null, roomOpensAt: null }, S - 600 * MIN), true);
  assert.equal(roomIsOpen({ draftId: null }, S), false);
  assert.equal(isPreDraft("predraft", draft), true);
  assert.equal(isPreDraft("predraft", null), true);
  assert.equal(isPreDraft("predraft", { draftStatus: "active" }), false);
  assert.equal(isPreDraft("in_season", draft), false);
});

test("draft order rows mark open seats", () => {
  const rows = orderRows(["b", "a"], [{ id: "a", name: "Chris Thomas", userId: "u1" }, { id: "b", name: "Team 8", userId: null }]);
  assert.deepEqual(rows, [{ n: 1, id: "b", name: "Team 8", open: true }, { n: 2, id: "a", name: "Chris Thomas", open: false }]);
  assert.equal(seatInitials("Chris Thomas"), "CT");
  assert.equal(seatInitials("T2theC"), "T");
});

test("field tags and division grouping", () => {
  const row = (over: Partial<DivisionRow>): DivisionRow => ({ id: 1, abbrev: "TB", league: "AL", division: "AL East", wins: 98, losses: 64, seed: null, bye: false, in: true, ...over });
  assert.equal(fieldTag(row({ seed: 1, bye: true }), true), "1 Seed · Bye");
  assert.equal(fieldTag(row({ seed: 4 }), true), "4 Seed");
  assert.equal(fieldTag(row({}), true), "In");
  assert.equal(fieldTag(row({}), false), "Alive");
  assert.equal(fieldTag(row({ in: false }), true), "Out");
  const g = groupByDivision([row({ division: "AL West", id: 2 }), row({}), row({ league: "NL", division: "NL Central", id: 3 })]);
  assert.deepEqual(g.map((l) => [l.name, l.divisions.map((d) => d.name)]), [["American League", ["AL East", "AL West"]], ["National League", ["NL Central"]]]);
});

test("Wild Card times in Eastern, round dates, multipliers", () => {
  assert.equal(seriesWhen([
    { date: "2026-09-29", start: "2026-09-29T18:00:00Z" }, { date: "2026-09-30", start: "2026-09-30T18:00:00Z" }, { date: "2026-10-01", start: "2026-10-01T18:00:00Z" },
  ]), "Tue 2:00 PM ET · Wed 2:00 PM · Thu 2:00 PM if needed");
  assert.equal(seriesWhen([{ date: "2026-09-29", start: "2026-09-29T18:00:00Z" }, { date: "2026-09-30", start: null }]), "Tue 2:00 PM ET · Wed Time TBD");
  assert.equal(seriesWhen([{ date: "2026-09-29", start: null }]), "Time TBD");
  assert.equal(seriesWhen([]), "Time TBD");
  assert.equal(dayRange("2026-09-29", "2026-10-01"), "Tue Sep 29 to Thu Oct 1");
  assert.equal(multipliersLine({ WC: 1, DS: 1, LCS: 1.5, WS: 2 }), "WC 1x · DS 1x · LCS 1.5x · WS 2x");
  // A round the league never set shows what the engine applies (shared/hosted/roundMultipliers.ts), not 1x.
  assert.equal(multipliersLine(null), "WC 1x · DS 1x · LCS 1.5x · WS 2x");
  assert.equal(multipliersLine({}), "WC 1x · DS 1x · LCS 1.5x · WS 2x");
  assert.equal(multipliersLine({ WS: 3 }), "WC 1x · DS 1x · LCS 1.5x · WS 3x");
});

test("server clock offset: countdown and room check run on the server's time", () => {
  assert.equal(clockOffset(S, S - 90_000), 90_000); // device 90s behind
  assert.equal(clockOffset(S, S + 120_000), -120_000); // device 2 min fast
  assert.equal(clockOffset(null, S), 0);
  // A device 2 minutes fast at open-minus-1 would show the room open; on the server's clock it stays closed.
  const device = S - 61 * MIN + 2 * MIN;
  assert.equal(roomIsOpen(draft, device), true);
  assert.equal(roomIsOpen(draft, device + clockOffset(S - 61 * MIN, device)), false);
});
