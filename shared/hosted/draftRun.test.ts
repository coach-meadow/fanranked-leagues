import { test } from "node:test";
import assert from "node:assert/strict";
import { MINORS_PICK_SLOT, bestSpot, canPassPick, passedOutLine, pickSkipped, filledCounts, fullAtOf, openSpots, passedOutWith, passedOutWithout, rosterSlotForPick, spotProblem, spotsFor, teamOut, anyTeamStillIn, yahooRoundOneOrder } from "./draftRun";
import { normalizeDraftOptions } from "./draftMath";
import { keeperRoundsProblem, keepersFillLastPicks, keepersTakePicks, keepersUseDraftPicks, keepersUseDraftPicksAsked, validateKeeperExtras } from "./keeperCost";

const SCV = { roster: { slots: { C: 1, P: 4, "1B": 1, "2B": 1, "3B": 1, BN: 9, IF: 1, IL: 5, OF: 4, RP: 2, SP: 3, SS: 1, MiLB: 10, UTIL: 2 } } };

test("a roster is full at its active and bench spots; IL and MiLB never count", () => {
  assert.equal(fullAtOf(SCV), 30);
  assert.equal(fullAtOf({}), 0);
});

test("fullness: what a team held at the start plus its picks, a Minors pick left out", () => {
  const base = { fullAt: 3, held: { A: 1, B: 2 } };
  const filled = filledCounts(base, [{ pickNo: 1, franchiseId: "A" }, { pickNo: 2, franchiseId: "B" }, { pickNo: 3, franchiseId: "A" }], { "3": "MiLB" });
  assert.deepEqual(filled, { A: 2, B: 3 });
  const o = { skipFull: true, fillBase: base };
  assert.equal(teamOut(o, "B", filled), "full");
  assert.equal(teamOut(o, "A", filled), null);
  assert.equal(teamOut({ fillBase: base }, "B", filled), null, "a draft that does not skip full teams lets them pick");
  assert.equal(teamOut({ passedOut: ["A"] }, "A", filled), "passed");
  assert.equal(anyTeamStillIn(o, ["A", "B"], filled), true);
  assert.equal(anyTeamStillIn(o, ["B"], filled), false);
});

test("pass ends a team's draft until it is put back in", () => {
  const out = passedOutWith({}, "A");
  assert.deepEqual(out, ["A"]);
  assert.deepEqual(passedOutWith({ passedOut: out }, "A"), ["A"], "a second pass does not list it twice");
  assert.equal(passedOutWithout({ passedOut: out }, "A"), undefined);
  assert.deepEqual(passedOutWithout({ passedOut: ["A", "B"] }, "A"), ["B"]);
});

test("roster spots: the open spots, the ones a player fits, and why a spot is refused", () => {
  const settings = { roster: { slots: { C: 1, OF: 2, UTIL: 1, BN: 1, IL: 2, MiLB: 1 } } };
  const open = openSpots(settings, { C: 1, MiLB: 1 }, ["OF"]);
  assert.deepEqual(open, [{ key: "C", open: 0 }, { key: "OF", open: 1 }, { key: "UTIL", open: 1 }, { key: "BN", open: 1 }, { key: "MiLB", open: 0 }]);
  const outfielder = { positions: ["OF"], minorsOk: true };
  assert.deepEqual(spotsFor(outfielder, open), ["OF", "UTIL", "BN"]);
  assert.equal(spotProblem(outfielder, "OF", open), null);
  assert.equal(spotProblem(outfielder, "C", open), "No C spot is open on this roster.");
  assert.equal(spotProblem(outfielder, "MiLB", open), "No Minors spot is open on this roster.");
  assert.equal(spotProblem(outfielder, "IL", open), "Pick a roster spot for this player.");
  const roomy = openSpots(settings, {}, []);
  assert.equal(spotProblem({ positions: ["SP"], minorsOk: false }, "OF", roomy), "This player does not fit the OF spot.");
  assert.equal(spotProblem({ positions: ["SP"], minorsOk: false }, "MiLB", roomy), "This player does not qualify for a Minors spot.");
  assert.deepEqual(["BN", "MiLB", "OF"].map(rosterSlotForPick), ["bench", "minors", "OF"]);
});

test("the Yahoo draft order: each slot's team across last season's odd rounds", () => {
  const teams = ["t1", "t2", "t3"];
  const picks = [8, 9, 10, 11].flatMap((round) => teams.map((t, i) => ({ round, pick: (round - 1) * 3 + (round % 2 ? i + 1 : 3 - i), franchiseId: t })));
  assert.deepEqual(yahooRoundOneOrder(picks, teams), ["t1", "t2", "t3"]);
  assert.equal(yahooRoundOneOrder(picks.filter((p) => p.franchiseId !== "t3"), teams), null, "no full odd round, no order");
  assert.equal(yahooRoundOneOrder([], teams), null);
});

test("Keepers Use Draft Picks: unset is Yes, as before; No takes a No Cost league's keepers out of the draft", () => {
  const noCost = { keepers: { count: 25, costType: "none" }, draftSetup: { keeperPicks: "outside" } };
  assert.equal(keepersUseDraftPicks(noCost), true, "unset: Yes");
  assert.equal(keepersFillLastPicks(noCost), true, "the draft page's keys change nothing");
  assert.equal(keepersTakePicks(noCost), true);
  assert.equal(keepersFillLastPicks({ keepers: { ...noCost.keepers, usePicks: true } }), true);
  const no = { keepers: { count: 25, costType: "none", usePicks: false } };
  assert.equal(keepersFillLastPicks(no), false);
  assert.equal(keepersTakePicks(no), false);
  assert.equal(keeperRoundsProblem(no, 7, "snake", 25), null, "no rounds guard: keepers need no rounds");
  assert.match(keeperRoundsProblem(noCost, 7, "snake", 25) ?? "", /needs at least 25 rounds/, "Yes keeps the guard");
  assert.equal(keepersUseDraftPicksAsked(no), true);
  assert.equal(keepersUseDraftPicksAsked({ keepers: { count: 3, costType: "pick", usePicks: false } }), false, "a pick cost is not asked");
  assert.equal(keepersTakePicks({ keepers: { count: 3, costType: "pick", usePicks: false } }), true, "and still costs a pick");
  assert.equal(keepersTakePicks({ keepers: { count: 3, costType: "salary" } }), false, "a salary cost takes no pick");
  assert.equal(validateKeeperExtras({ usePicks: "no" }), "Keepers Use Draft Picks must be Yes or No.");
  assert.equal(validateKeeperExtras({ usePicks: false }), null);
});

test("bestSpot: the first open starting spot he fits, then the bench, then Minors when he qualifies", () => {
  const open = [{ key: "C", open: 0 }, { key: "SS", open: 1 }, { key: "UTIL", open: 1 }, { key: "BN", open: 1 }, { key: MINORS_PICK_SLOT, open: 2 }];
  assert.equal(bestSpot({ positions: ["SS"], minorsOk: true }, open), "SS", "a starting spot before Minors, prospect or not");
  assert.equal(bestSpot({ positions: ["C"], minorsOk: false }, open), "UTIL", "C is full: the flex spot he fits");
  assert.equal(bestSpot({ positions: ["SP"], minorsOk: false }, open), "BN", "no starting spot fits: the bench");
  const benchFull = open.map((s) => (s.key === "BN" || s.key === "UTIL" || s.key === "SS" ? { ...s, open: 0 } : s));
  assert.equal(bestSpot({ positions: ["SS"], minorsOk: true }, benchFull), MINORS_PICK_SLOT, "Minors only after the bench, when he qualifies");
  assert.equal(bestSpot({ positions: ["SS"], minorsOk: false }, benchFull), "BN", "none takes him: the bench");
});

test("the run rules a client may set; the engine's own keys never come from a client", () => {
  const o = normalizeDraftOptions({ untilFull: true, passEnds: true, placeInSlot: true, spendsSeasonPicks: true, passedOut: ["x"], pickSlots: { "1": "C" }, fillBase: { fullAt: 1, held: {} } });
  assert.deepEqual(o, { untilFull: true, skipFull: true, passEnds: true, placeInSlot: true, spendsSeasonPicks: true });
  assert.deepEqual(normalizeDraftOptions({ skipFull: true }), { skipFull: true });
  assert.deepEqual(normalizeDraftOptions({}), {});
});

test("the room: who may pass, the picks passed over, the teams out", () => {
  const base = { type: "startup", status: "active", passEnds: false, myTurn: true, commissioner: false, offline: false };
  assert.equal(canPassPick(base), false, "no pass in a draft that does not allow one");
  assert.equal(canPassPick({ ...base, passEnds: true }), true);
  assert.equal(canPassPick({ ...base, passEnds: true, myTurn: false }), false, "only the team on the clock");
  assert.equal(canPassPick({ ...base, passEnds: true, myTurn: false, commissioner: true }), true, "or the commissioner");
  assert.equal(canPassPick({ ...base, type: "supplemental", offline: true }), true, "a supplemental draft's pass, as before");
  assert.equal(canPassPick({ ...base, passEnds: true, status: "paused" }), false);
  const on = { untilFull: true };
  assert.equal(pickSkipped(on, 3, { currentPickNo: 5, status: "active" }, false), true);
  assert.equal(pickSkipped(on, 3, { currentPickNo: 5, status: "active" }, true), false, "a pick with a player was made");
  assert.equal(pickSkipped(on, 5, { currentPickNo: 5, status: "active" }, false), false, "the pick on the clock");
  assert.equal(pickSkipped({}, 3, { currentPickNo: 5, status: "active" }, false), false, "a draft on none of the rules");
  assert.equal(pickSkipped(on, 9, { currentPickNo: null, status: "complete" }, false), true);
  assert.equal(passedOutLine([]), null);
  assert.equal(passedOutLine(["Aces"]), "Aces passed and is out of the draft. Their picks are skipped.");
  assert.equal(passedOutLine(["Aces", "Bats"]), "Aces, Bats passed and are out of the draft. Their picks are skipped.");
});
