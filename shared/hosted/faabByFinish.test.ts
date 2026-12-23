import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FAAB_BY_FINISH_DEFAULTS, faabByFinishApplies, faabByFinishPreview, faabByFinishRuleText, finishBonuses, finishGrants, finishGrantsChatLine, resolveFaabByFinish, seasonFinish,
  validateFaabByFinish, type FaabByFinish,
} from "./faabByFinish";
import { bracketDraftOrder, bracketFinishOrder } from "./draftOrderBasis";
import { SHARED_SECTION_VALIDATORS } from "./settingsValidation";

const cfg = (o: Partial<FaabByFinish>): FaabByFinish => ({ ...FAAB_BY_FINISH_DEFAULTS, ...o });

test("an older league with no setting: off, nothing given, no preview, no rule line", () => {
  for (const s of [{}, { faab: { budget: 200 } }, null, undefined, { faab: { byFinish: null } }]) {
    assert.deepEqual(resolveFaabByFinish(s), FAAB_BY_FINISH_DEFAULTS);
    assert.equal(faabByFinishApplies(s, "dynasty"), false);
    assert.equal(faabByFinishRuleText(s, 12), null);
  }
  assert.equal(faabByFinishPreview(FAAB_BY_FINISH_DEFAULTS, 12, 100), null);
  assert.deepEqual(finishBonuses(FAAB_BY_FINISH_DEFAULTS, 12, 100), Array(12).fill(0));
});

test("Same Amount for Each: every team from the chosen place down gets the same", () => {
  const c = cfg({ method: "same", fromPlace: 5, amount: 10 });
  assert.deepEqual(finishBonuses(c, 12, 100), [0, 0, 0, 0, 10, 10, 10, 10, 10, 10, 10, 10]);
  assert.equal(faabByFinishPreview(c, 12, 100), "5th through 12th +$10 each");
  assert.equal(faabByFinishPreview(cfg({ method: "same", fromPlace: 12, amount: 10 }), 12, 100), "12th +$10");
});

test("A Step per Place: the first place gets the starting bonus, each place lower the step more", () => {
  const c = cfg({ method: "step", fromPlace: 5, start: 5, step: 5 });
  assert.deepEqual(finishBonuses(c, 12, 100), [0, 0, 0, 0, 5, 10, 15, 20, 25, 30, 35, 40]);
  assert.equal(faabByFinishPreview(c, 12, 100), "5th +$5, 6th +$10, 7th +$15, 8th +$20, 9th +$25, 10th +$30, 11th +$35, 12th +$40");
  // A longer scale names its first two places and its last.
  assert.equal(faabByFinishPreview(c, 20, 100), "5th +$5, 6th +$10, up to 20th +$80");
  // A short scale lists every place.
  assert.equal(faabByFinishPreview(cfg({ method: "step", fromPlace: 10, start: 10, step: 2 }), 12, 100), "10th +$10, 11th +$12, 12th +$14");
});

test("Percent of Budget per Place: the step in percents of the league's budget, rounded to whole dollars", () => {
  const c = cfg({ method: "percent", fromPlace: 5, startPct: 5, stepPct: 5 });
  assert.deepEqual(finishBonuses(c, 12, 100), [0, 0, 0, 0, 5, 10, 15, 20, 25, 30, 35, 40]);
  assert.deepEqual(finishBonuses(c, 12, 250).slice(4, 6), [13, 25], "5% of $250 is $12.50, rounded to $13");
  assert.equal(faabByFinishPreview(c, 12, 1000), "5th +$50, 6th +$100, 7th +$150, 8th +$200, 9th +$250, 10th +$300, 11th +$350, 12th +$400");
});

test("Set Each Place: an amount for every place, 1st first; a place past the list gets nothing", () => {
  const c = cfg({ method: "each", places: [0, 0, 0, 0, 0, 0, 10, 20, 30] });
  assert.deepEqual(finishBonuses(c, 12, 100), [0, 0, 0, 0, 0, 0, 10, 20, 30, 0, 0, 0]);
  assert.equal(faabByFinishPreview(c, 12, 100), "7th +$10, 8th +$20, 9th +$30");
  assert.equal(faabByFinishPreview(cfg({ method: "each", places: [] }), 12, 100), "No team gets extra.");
});

test("the bracket finish: playoff teams by finish, then the toilet bowl's places, then the standings; the draft order is unchanged", () => {
  const standings = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
  const teams = [...standings];
  const playoffFinish = { t3: 1, t1: 2, t2: 3, t4: 4 };
  const withToilet = { playoffFinish, nonPlayoffPlaces: { t8: 1, t5: 2, t6: 3, t7: 4 } };
  assert.deepEqual(bracketFinishOrder(teams, withToilet, standings), ["t3", "t1", "t2", "t4", "t8", "t5", "t6", "t7"]);
  // No toilet bowl places: the teams that missed follow the playoff teams in the standings' order.
  assert.deepEqual(bracketFinishOrder(teams, { playoffFinish, nonPlayoffPlaces: null }, standings), ["t3", "t1", "t2", "t4", "t5", "t6", "t7", "t8"]);
  assert.equal(bracketFinishOrder(teams, { playoffFinish: null, nonPlayoffPlaces: null }, standings), null);
  // The draft order (#4411) reads the same brackets as it did.
  assert.deepEqual(bracketDraftOrder(teams, withToilet), ["t8", "t5", "t6", "t7", "t4", "t2", "t1", "t3"]);
  assert.equal(bracketDraftOrder(teams, { playoffFinish, nonPlayoffPlaces: null }), null);
  assert.deepEqual(bracketDraftOrder(["t1", "t2", "t3", "t4"], { playoffFinish, nonPlayoffPlaces: null }), ["t4", "t2", "t1", "t3"]);
});

test("final finish vs regular season, and the fallback to the standings with no finish", () => {
  const standings = ["t1", "t2", "t3", "t4"];
  const results = { playoffFinish: { t4: 1, t3: 2 }, nonPlayoffPlaces: null };
  assert.deepEqual(seasonFinish(standings, standings, results, "final"), { order: ["t4", "t3", "t1", "t2"], by: "final" });
  assert.deepEqual(seasonFinish(standings, standings, results, "regular"), { order: standings, by: "regular" });
  assert.deepEqual(seasonFinish(standings, standings, { playoffFinish: null, nonPlayoffPlaces: null }, "final"), { order: standings, by: "regular" }, "no finish: the standings");
  // A team that joined since and is in neither comes last.
  assert.deepEqual(seasonFinish([...standings, "new"], standings, { playoffFinish: null, nonPlayoffPlaces: null }, "final").order, [...standings, "new"]);
});

test("finishGrants: each team that earned extra, with its place and the reason, and the chat line", () => {
  const settings = { faab: { budget: 100, byFinish: { method: "step", fromPlace: 3, start: 5, step: 5 } } };
  const grants = finishGrants(settings, { order: ["a", "b", "c", "d"], by: "final" });
  assert.deepEqual(grants, [
    { franchiseId: "c", place: 3, amount: 5, reason: "Extra FAAB for finishing 3rd" },
    { franchiseId: "d", place: 4, amount: 10, reason: "Extra FAAB for finishing 4th" },
  ]);
  assert.equal(finishGrantsChatLine(2028, "final", grants.map((g) => ({ ...g, name: g.franchiseId.toUpperCase() }))), "Extra FAAB for 2028 by the final finish: C (3rd) +$5, D (4th) +$10.");
  assert.match(faabByFinishRuleText(settings, 4)!, /3rd \+\$5, 4th \+\$10\.$/);
});

test("nothing is given where bids come from cap room or the league does not bid", () => {
  const on = { method: "same", amount: 10 };
  assert.equal(faabByFinishApplies({ faab: { byFinish: on } }, "dynasty"), true, "a FAAB league (the standard waiver mode)");
  assert.equal(faabByFinishApplies({ faab: { byFinish: on }, waivers: { mode: "rolling" } }, "dynasty"), false, "rolling priority: no FAAB");
  assert.equal(faabByFinishApplies({ faab: { byFinish: on }, keepers: { costType: "salary", contracts: { enabled: true }, salaryCap: { enabled: true, amount: 260 } } }, "dynasty"), false, "a contract league bids from cap room");
  assert.equal(faabByFinishApplies({ faab: { byFinish: on, from: "cap_room" }, keepers: { costType: "salary", salaryCap: { enabled: true, amount: 260 } } }, "dynasty"), false, "a salary-cap league that bids from cap room");
});

test("the save's check: the whole section, a partial object and bad values", () => {
  assert.equal(validateFaabByFinish(undefined), null);
  assert.equal(validateFaabByFinish({ method: "step" }), null);
  assert.equal(validateFaabByFinish({ ...FAAB_BY_FINISH_DEFAULTS, method: "each", places: [0, 5, 10] }), null);
  assert.match(validateFaabByFinish({ method: "double" })!, /Extra FAAB by Finish must be/);
  assert.match(validateFaabByFinish({ fromPlace: 0 })!, /First Place That Earns Extra/);
  assert.match(validateFaabByFinish({ startPct: 150 })!, /Starting Percent/);
  assert.match(validateFaabByFinish({ places: [5, -1] })!, /Amount for Each Place/);
  assert.match(validateFaabByFinish({ finish: "playoffs" })!, /Finish Means/);
  assert.match(SHARED_SECTION_VALIDATORS.faab({ budget: 100, byFinish: { step: 2.5 } })!, /Step per Place/);
  assert.equal(SHARED_SECTION_VALIDATORS.faab({ budget: 100, byFinish: { method: "percent", startPct: 5, stepPct: 5 } }), null);
});
