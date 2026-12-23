import { test } from "node:test";
import assert from "node:assert/strict";
import { FAAB_ADJUST_WORDS, commishToolsCan, faabAdjustAmountOk, faabAdjustRefusal, faabAdjustUndo, faabLeftLine, rosterEditDated, rosterEditSeat, rosterEditShown, waiverTools } from "./commishTools";
import { NO_WAIVER_BUDGET } from "./keeperSalaryCap";

test("Edit a Roster: draft pools in season, dynasty in season and before or between seasons", () => {
  assert.equal(rosterEditShown("dynasty", "in_season"), true);
  assert.equal(rosterEditShown(null, "offseason"), true, "a league with no kind is dynasty");
  for (const st of ["setup", "predraft", "offseason"]) assert.equal(rosterEditShown("dynasty", st), true, st);
  assert.equal(rosterEditShown("dynasty", "drafting"), false);
  assert.equal(rosterEditShown("long_ball", "in_season"), true);
  assert.equal(rosterEditShown("long_ball", "predraft"), false);
  assert.equal(rosterEditShown("one_and_done", "in_season"), false);
});

test("a dated move is in season only, never in Long Ball; the seat is dynasty's", () => {
  assert.equal(rosterEditDated("dynasty", "in_season"), true);
  assert.equal(rosterEditDated("dynasty", "offseason"), false);
  assert.equal(rosterEditDated("long_ball", "in_season"), false);
  assert.equal(rosterEditDated("playoff_draft", "in_season"), true);
  assert.equal(rosterEditSeat("playoff_draft", "in_season"), false);
  assert.equal(rosterEditSeat("dynasty", "in_season"), true);
});

test("waiver tools follow the mode; a first-come league runs only with a claim pending; best ball has none", () => {
  assert.deepEqual(waiverTools("faab", false), { run: true, order: false, faab: true });
  assert.deepEqual(waiverTools("rolling", false), { run: true, order: true, faab: false });
  assert.deepEqual(waiverTools("continual", false), { run: false, order: false, faab: false });
  assert.deepEqual(waiverTools("continual", true), { run: true, order: false, faab: false });
  assert.deepEqual(waiverTools("faab", true, { bestBallLeague: { enabled: true } }), { run: false, order: false, faab: false });
});

test("Adjust FAAB is off wherever the server refuses it: bids out of cap room leave no budget to adjust", () => {
  const CAP = { enabled: true, amount: 260, dropPct: 25 };
  const contract = { keepers: { count: 0, costType: "salary", salaryCap: CAP, contracts: { enabled: true } }, faab: { budget: 100 } };
  const keeper = (from?: string) => ({ keepers: { count: 5, costType: "salary", raisePct: 10, salaryCap: CAP }, faab: { budget: 100, ...(from ? { from } : {}) } });
  assert.equal(faabAdjustRefusal(contract), NO_WAIVER_BUDGET.adjust);
  assert.equal(faabAdjustRefusal(keeper("cap_room")), NO_WAIVER_BUDGET.adjust);
  assert.equal(faabAdjustRefusal(keeper()), null);
  assert.equal(faabAdjustRefusal({}), null);
  // The Waivers screen's button and the app's `can` read the same rule.
  assert.equal(waiverTools("faab", false, contract).faab, false);
  assert.equal(waiverTools("faab", false, keeper("cap_room")).faab, false);
  assert.equal(waiverTools("faab", false, keeper()).faab, true);
  assert.equal(commishToolsCan({ kind: "dynasty", state: "in_season", settings: contract, waiverMode: "faab", anyPendingClaim: false, isOwner: true, multiTeam: false }).faabAdjust, false);
});

test("the can block: owner-only seat tools, guards off in best ball", () => {
  const base = { kind: "dynasty", state: "in_season", settings: {}, waiverMode: "faab", anyPendingClaim: false, isOwner: false, multiTeam: false };
  const co = commishToolsCan(base);
  assert.equal(co.coCommissioners, false);
  assert.equal(co.transfer, false);
  assert.equal(co.cantDrop && co.teamLocks && co.faabAdjust && co.runWaivers && co.rosterEditDated && co.members && co.log, true);
  const owner = commishToolsCan({ ...base, isOwner: true, multiTeam: true });
  assert.equal(owner.coCommissioners && owner.transfer && owner.assignTeam, true);
  const bb = commishToolsCan({ ...base, settings: { bestBallLeague: { enabled: true } } });
  assert.equal(bb.cantDrop || bb.teamLocks || bb.runWaivers || bb.faabAdjust, false);
  assert.equal(commishToolsCan({ ...base, kind: "long_ball" }).cantDrop, false, "the guards are a dynasty league's settings");
});

test("Adjust FAAB: the amounts it takes, the line over its fields, and Undo as the opposite adjustment", () => {
  for (const n of [10, -10, 0.5, 100_000, -100_000]) assert.equal(faabAdjustAmountOk(n), true, String(n));
  for (const n of [0, Number.NaN, Number.POSITIVE_INFINITY, 100_001, -100_001]) assert.equal(faabAdjustAmountOk(n), false, String(n));
  assert.equal(faabLeftLine("Bronx Bombers", 72, 100, 2027), "Bronx Bombers has $72 of $100 left for 2027.");
  assert.equal(faabLeftLine("Bronx Bombers", -5, 100, 2028), "Bronx Bombers has -$5 of $100 left for 2028.");
  // Undo puts back exactly what the save changed: the same team and season, the opposite amount, said as an Undo.
  assert.deepEqual(faabAdjustUndo({ franchiseId: "f1", amount: 10, season: 2027 }), { franchiseId: "f1", amount: -10, season: 2027, reason: FAAB_ADJUST_WORDS.undoReason });
  assert.deepEqual(faabAdjustUndo({ franchiseId: "f2", amount: -2.5, season: 2028 }), { franchiseId: "f2", amount: 2.5, season: 2028, reason: "Undo" });
});
