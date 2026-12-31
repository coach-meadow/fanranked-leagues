import test from "node:test";
import assert from "node:assert/strict";
import type { MarketRow } from "./marketLeague";
import type { LeagueFacts } from "@shared/hosted/marketplace";
import { DEFAULT_SORT, NO_FILTERS, filtersOfType, formatChoices, marketTable, marketView, nextSort, scoringChoices, typeOfFilters } from "./marketTable";

const now = new Date(2026, 11, 30, 12, 0);
const facts = (o: Partial<LeagueFacts> = {}): LeagueFacts => ({ scoringFormat: "h2h_categories", scoring: "H2H Categories", categories: 14, rosterSpots: 54, minorsSpots: 20, keepers: null, salaryCap: null, waivers: "FAAB", tradeReview: "No review", dues: null, duesText: null, ...o });
const row = (id: string, o: Partial<MarketRow> = {}): MarketRow => ({ id, number: 1, name: id, kind: "dynasty", format: "dynasty", formatName: "Dynasty", formatGroup: "Dynasty", seasonYear: 2027, state: "predraft", teamCount: 12, members: 1, openSeats: 11, orphans: 0, blurb: "", summary: [], inviteCode: `inv-${id}`, facts: facts(), managers: ["Alpha"], draftAt: null, draftMode: null, ...o });

const half = row("Half", { members: 6, openSeats: 6, facts: facts({ dues: 50, duesText: "$50", salaryCap: "$1,000" }), draftMode: "live", pickClockSeconds: 30 });
const roto = row("Roto", { format: "redraft", formatName: "Redraft", formatGroup: "Redraft", facts: facts({ scoring: "Roto", minorsSpots: null, dues: 100 }), draftMode: "slow", draftAt: new Date(2027, 1, 16, 10, 30).toISOString() });
const room = row("Room", { format: "best_ball", formatName: "Best Ball", formatGroup: "Best Ball", hostedBy: "fanranked", members: 3, openSeats: 9, facts: facts({ scoring: "Points" }), draftMode: "slow", pickClockSeconds: 3600, room: { template: "best_ball_40", name: "Best Ball 40", express: false, state: "open", draftAt: null } });
const full = row("Full", { members: 12, openSeats: 0, state: "in_season" });
const pool = row("Pool", { kind: "october_box", format: "october_box", hostedBy: "fanranked", openSeats: 7, entries: { firstDay: "2026-09-29", closesAt: null, closed: true } });
const rows = [full, pool, roto, room, half];
const ids = (f = NO_FILTERS, sort = DEFAULT_SORT) => marketTable(rows, f, sort, now).map((r) => r.id);

test("the open leagues, nearest to full first; full and closed ones only when asked, and last", () => {
  assert.deepEqual(ids(), ["Half", "Room", "Roto"]);
  assert.deepEqual(ids({ ...NO_FILTERS, showClosed: true }), ["Half", "Room", "Roto", "Full", "Pool"]);
});

test("each filter", () => {
  assert.deepEqual(ids({ ...NO_FILTERS, format: "redraft" }), ["Roto"]);
  assert.deepEqual(ids({ ...NO_FILTERS, runBy: "fanranked" }), ["Room"]);
  assert.deepEqual(ids({ ...NO_FILTERS, runBy: "members" }), ["Half", "Roto"]);
  assert.deepEqual(ids({ ...NO_FILTERS, scoring: "Roto" }), ["Roto"]);
  assert.deepEqual(ids({ ...NO_FILTERS, draft: "slow" }), ["Room", "Roto"]);
  assert.deepEqual(ids({ ...NO_FILTERS, draft: "none", showClosed: true }), ["Full", "Pool"]);
  assert.deepEqual(ids({ ...NO_FILTERS, starts: "set" }), ["Roto"]);
  assert.deepEqual(ids({ ...NO_FILTERS, starts: "week" }), []);
});

test("a column sorts both ways with blanks last either way", () => {
  const dues = nextSort(DEFAULT_SORT, "dues");
  assert.deepEqual(dues, { key: "dues", dir: -1 });
  assert.deepEqual(ids(NO_FILTERS, dues), ["Roto", "Half", "Room"]);
  assert.deepEqual(ids(NO_FILTERS, nextSort(dues, "dues")), ["Half", "Roto", "Room"]);
  assert.deepEqual(ids(NO_FILTERS, nextSort(dues, "name")), ["Half", "Room", "Roto"]);
});

test("format counts follow the other filters; a picked format stays listed at zero", () => {
  assert.deepEqual(formatChoices(rows, NO_FILTERS, now).map((c) => [c.label, c.count]), [["All", 3], ["Dynasty", 1], ["Redraft", 1], ["Best Ball", 1]]);
  assert.deepEqual(formatChoices(rows, { ...NO_FILTERS, format: "redraft", runBy: "fanranked" }, now).map((c) => [c.key, c.count]), [["", 1], ["redraft", 0], ["best_ball", 1]]);
  assert.equal(formatChoices([half], { ...NO_FILTERS, format: "best_ball" }, now)[2].label, "Best Ball", "a ?type=best-ball link with no room listed");
  assert.deepEqual(scoringChoices(rows), ["H2H Categories", "Roto", "Points"]);
});

test("what a row says", () => {
  const h = marketView(half, now);
  assert.deepEqual([h.scoring, h.categories, h.teams, h.roster, h.minors, h.dues, h.draft, h.draftHow, h.seats, h.taken], ["H2H Categories", 14, "12", "54", "20", "$50", "Date Not Set", "Live, 30 sec", "6 Open", "6 of 12 Taken"]);
  assert.deepEqual(h.extraFacts.map((f) => `${f.label}: ${f.value}`), ["Salary Cap: $1,000", "Waivers: FAAB", "Trade Review: No review", "Managers: Alpha"]);
  assert.equal(h.facts[0].label, "Roster Spots");
  assert.match(marketView(roto, now).draft, /^Tue, Feb 16, 10:30/);
  const r = marketView(room, now);
  assert.deepEqual([r.draft, r.draftHow, r.viewHref, r.room], ["When Full", "Slow, 1 hr", "/leagues/join/inv-Room", true]);
  assert.deepEqual([marketView(full, now).seats, marketView(full, now).draft], ["Full", "No Draft"]);
  assert.deepEqual([marketView(pool, now).seats, marketView(pool, now).draft], ["Entries Closed", "No Draft"]);
  const open = marketView(row("Big", { kind: "one_and_done", entryOpen: true, members: 900, teamCount: 5000, openSeats: 0 }), now);
  assert.deepEqual([open.seats, open.taken, open.teams], ["Open", "900 In", "-"]);
  const bare = marketView(row("Bare", { facts: undefined, managers: undefined, summary: ["Rotisserie with 10 categories."] }), now);
  assert.deepEqual([bare.roster, bare.dues, bare.facts.length], ["-", "-", 0], "a row from before the facts were sent still reads");
});

test("?type= links open on the matching filter, and the filters name their link", () => {
  for (const t of ["best-ball", "fanranked", "members"]) assert.equal(typeOfFilters({ ...NO_FILTERS, ...filtersOfType(t) }), t);
  assert.equal(typeOfFilters(NO_FILTERS), null);
  assert.deepEqual(filtersOfType("nope"), { format: "", runBy: "" });
});
