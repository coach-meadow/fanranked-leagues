import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultDraftStart, fixChoices, keepersLine, picksBoard, plainRule, savedSetupOf, sectionNumbers, setupRequest, setupStart, setupToSave, typeCards,
  type DraftSetupFacts, type SetupTeam,
} from "./draftSetupPage";

const team = (id: string, x: Partial<SetupTeam> = {}): SetupTeam => ({
  id, name: `Team ${id}`, abbrev: id, color: "#2563EB", manager: null, mine: false, record: null, pct: null, finish: null,
  declared: false, kept: 0, keptMinors: 0, minorsNow: 0, activeNow: 0, ...x,
});

// Three teams, rosters full at 4, keepers of 2 that cost salary (so they take no picks), teams trading picks in rounds 1 and 2 (A holds C's 1st).
const facts = (x: Partial<DraftSetupFacts> = {}): DraftSetupFacts => ({
  leagueId: "L", season: 2027, lastSeason: 2026, leagueType: "keeper", contract: false, fixedFormat: {},
  holdsPlayers: true, fullAt: 4, minorsSpots: 2, keepers: { count: 2, cost: "other", usePicks: true, minorsAssume: 1 },
  heldRounds: 2, pickRounds: 30,
  teams: [team("A", { declared: true, kept: 2 }), team("B", { declared: true, kept: 1 }), team("C", { minorsNow: 1, activeNow: 5 })],
  picks: [{ round: 1, original: "C", current: "A" }],
  orders: { seats: ["A", "B", "C"] }, hostName: null,
  dates: { keeperDeadline: null, draftDate: "2027-03-07", seasonStart: null },
  defaultBoard: "dynasty", defaultRounds: 23, rookieRounds: null, savedAuction: null, auctionDefault: false, saved: null,
  ...x,
});

test("a keeper league opens on a Keeper Draft that runs until rosters are full, with keepers outside the picks", () => {
  const c = setupStart(facts());
  assert.equal(c.type, "keeper");
  assert.equal(c.length, "full");
  assert.equal(c.keeperPicks, "outside");
  assert.equal(c.orderFrom, "seats");
  // An empty league can only hold a startup; the Keeper Draft card is off.
  const empty = facts({ holdsPlayers: false });
  assert.equal(setupStart(empty).type, "startup");
  assert.equal(typeCards(empty).find((o) => o.value === "keeper")?.disabled, true);
});

test("the Picks Board runs the engine's way: traded picks, full teams skipped, rounds added while a team still picks", () => {
  const f = facts();
  const b = picksBoard(f, setupStart(f), 1);
  const holders = b.rows.map((row) => row.map((x) => (x ? `${x.holder}${x.status === "skip" ? "-" : ""}` : ".")));
  // A starts on 2 kept, B on 1, C undeclared on 2 less 1 counted in Minors. A takes C's 1st and is full before 2.03.
  assert.deepEqual(holders, [["A", "B", "A"], ["C", "B", "A-"], [".", "B", "C"], ["C", ".", "."]]);
  assert.equal(b.end, 4);
  assert.equal(b.made, 8);
  assert.equal(b.skipped, 1);
  assert.deepEqual(b.teams.map((t) => [t.team.id, t.made, t.added, t.need]), [["A", 2, 0, 2], ["B", 3, 1, 3], ["C", 3, 2, 3]]);
  assert.equal(b.rows[0][2]?.original, "C");
});

test("fixed rounds keep the board's length; Pick Anyway, Then Drop leaves every pick in", () => {
  const f = facts();
  const c = fixChoices(f, { ...setupStart(f), length: "fixed", rounds: 3, fullTeams: "drop" });
  const b = picksBoard(f, c, 1);
  assert.equal(b.end, 3);
  assert.equal(b.made, 9);
  assert.equal(b.skipped, 0);
});

test("the keeper rule is the league's, read only: No Cost keepers take the last picks, and the page never saves it", () => {
  const f = facts({ keepers: { count: 2, cost: "none", usePicks: true, minorsAssume: 1 } });
  const c = setupStart(f);
  assert.equal(c.keeperPicks, "last");
  assert.equal(c.length, "fixed", "keepers in the last picks need a fixed board");
  assert.equal(c.rounds, 30, "at least the season's pick rows, so the keepers sit in the last ones");
  assert.equal(fixChoices(f, { ...c, keeperPicks: "outside" }).keeperPicks, "last", "a choice sent from elsewhere is put back");
  assert.match(keepersLine(f), /No Cost\. Keepers Use Draft Picks is Yes: each keeper takes one of his team's picks, starting from its last/);
  assert.match(keepersLine(facts()), /cost salary, so they use no draft picks/);
  assert.equal("keeperPicks" in setupToSave(f, c), false);
  assert.equal("keeperPicks" in savedSetupOf({ type: "keeper", keeperPicks: "outside" }), false);
});

test("Keepers Use Draft Picks at No: a No Cost league's keepers take no picks, so the draft runs only the real picks", () => {
  const f = facts({ keepers: { count: 2, cost: "none", usePicks: false, minorsAssume: 1 } });
  const c = setupStart(f);
  assert.equal(c.keeperPicks, "outside");
  assert.equal(c.length, "full", "until rosters are full, on the held rounds");
  assert.equal(c.rounds, 2, "the held rounds, not the season's pick rows");
  const b = picksBoard(f, c, 1);
  assert.ok(b.rows.flat().every((x) => x?.status !== "keeper"), "no keeper sits in a pick");
  assert.match(keepersLine(f), /Keepers Use Draft Picks is No: keepers stay on their rosters/);
  assert.equal(setupRequest(f, c, null).rounds, 2);
});

test("Rounds Teams Hold starts on the highest traded round; set by hand, the board, the words and the request follow it", () => {
  const f = facts();
  const c = setupStart(f);
  assert.equal(c.heldRounds, 2);
  const c1 = fixChoices(f, { ...c, heldRounds: 1 });
  assert.equal(picksBoard(f, c1, 1).held, 1);
  assert.equal(setupRequest(f, c1, null).rounds, 1);
  assert.match(plainRule(f, c1), /rounds 1 to 1 on the picks teams hold/);
  // Kept with the season it was set for; a new season starts on its own traded picks again.
  assert.equal(setupStart({ ...f, saved: { ...savedSetupOf({ type: "keeper", heldRounds: 5, season: 2027 }) } }).heldRounds, 5);
  assert.equal(setupStart({ ...f, saved: { ...savedSetupOf({ type: "keeper", heldRounds: 5, season: 2026 }) } }).heldRounds, 2);
});

test("keepers that use picks take each team's last picks, and force fixed rounds", () => {
  const f = facts({ keepers: { count: 1, cost: "pick", usePicks: true, minorsAssume: 0 } });
  const c = setupStart(f);
  assert.equal(c.keeperPicks, "last");
  assert.equal(c.length, "fixed");
  const b = picksBoard(f, { ...c, rounds: 2 }, 0);
  // A declared 2 (its 2.03 and the 1.03 it got from C), B declared 1, C counts the league's 1 on its only pick.
  assert.deepEqual(b.rows.map((row) => row.map((x) => x?.status)), [["made", "made", "keeper"], ["keeper", "keeper", "keeper"]]);
});

test("the request: until full sends the held rounds and the run rules; fixed rounds name the traded rounds they drop", () => {
  const f = facts();
  const body = setupRequest(f, setupStart(f), "2027-03-07T19:00");
  assert.equal(body.type, "startup");
  assert.equal(body.rounds, 2);
  assert.deepEqual(body.draftOrder, ["A", "B", "C"]);
  const o = body.options as Record<string, unknown>;
  assert.equal(o.untilFull, true);
  assert.equal(o.passEnds, true);
  assert.equal(o.placeInSlot, true);
  assert.equal(o.spendsSeasonPicks, undefined);
  assert.equal(body.dropsTradedRounds, undefined);
  assert.equal(typeof body.scheduledAt, "string");
  const fixed = setupRequest(f, fixChoices(f, { ...setupStart(f), length: "fixed", rounds: 3 }), null);
  const fo = fixed.options as Record<string, unknown>;
  assert.equal(fo.untilFull, undefined);
  assert.equal(fo.skipFull, true);
  assert.equal(fo.spendsSeasonPicks, true);
  assert.equal(fixed.dropsTradedRounds, true);
  assert.equal(fixed.scheduledAt, null);
  // A Rookie Draft does not spend the rows past its last round, so it never asks DS3 to let a traded round go.
  const rookie = setupRequest(f, fixChoices(f, { ...setupStart(f), type: "rookie", length: "fixed", rounds: 1 }), null);
  assert.equal(rookie.dropsTradedRounds, undefined);
  // A Supplemental Draft never ends a team's draft on a pass: passing is how it ends.
  const supp = setupRequest(f, fixChoices(f, { ...setupStart(f), type: "supplemental", length: "fixed", rounds: 1 }), null);
  assert.equal((supp.options as Record<string, unknown>).passEnds, undefined);
});

test("a saved setup reads back only the keys that check, and the sections number around the ones shown", () => {
  assert.deepEqual(savedSetupOf({ type: "keeper", rounds: 999, style: "slow", timezone: "America/Chicago", daysOff: [0, 9, 6], season: 2027 }),
    { type: "keeper", style: "slow", timezone: "America/Chicago", daysOff: [0, 6], season: 2027 });
  const f = facts();
  assert.deepEqual(sectionNumbers(f, setupStart(f)), { keepers: 2, length: 3, place: 4, format: 5, style: 6 });
  assert.deepEqual(sectionNumbers(f, { ...setupStart(f), type: "rookie", format: "auction" }), { keepers: null, length: 2, place: null, format: 3, style: 4 });
});

test("the Draft Start opens on 7 PM of the Draft date while it is ahead in the league's zone", () => {
  // 9:30 PM Eastern on Mar 13 is already Mar 14 in UTC: a draft set for Mar 14 still fills in.
  const evening = Date.parse("2027-03-14T01:30:00Z");
  assert.equal(defaultDraftStart("2027-03-14", "America/New_York", evening), "2027-03-14T19:00");
  // The Draft date is today and 7 PM has passed: blank, not a start in the past the server refuses.
  assert.equal(defaultDraftStart("2027-03-13", "America/New_York", evening), "");
  assert.equal(defaultDraftStart("2027-03-13", "America/New_York", Date.parse("2027-03-13T15:00:00Z")), "2027-03-13T19:00");
  assert.equal(defaultDraftStart(null, "America/New_York", evening), "");
});
