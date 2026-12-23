import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RULES, minorsPastLimits, minorsQualifies, resolveRules, validateRules } from "./rules";
import { minorsLockHolds, minorsLockMessage } from "./reserveSpots";
import { rosterRuleSentences } from "./rulesSummary";

test("off by default, and an old league resolves off", () => {
  assert.equal(DEFAULT_RULES.roster.minors.locked, false);
  assert.equal(resolveRules({}).roster.minors.locked, false);
  assert.equal(resolveRules({ roster: { minors: { abMax: 100 } } }).roster.minors.locked, false);
  assert.equal(minorsLockHolds(resolveRules({}), { minorsOk: true, minorsPast: false }), false);
  assert.deepEqual(rosterRuleSentences({}), []);
});

test("the setting saves as a boolean", () => {
  assert.equal(validateRules({ roster: { minors: { locked: true } } }), null);
  assert.match(String(validateRules({ roster: { minors: { locked: "yes" } } })), /locked must be boolean/);
  assert.equal(resolveRules({ roster: { minors: { locked: true } } }).roster.minors.locked, true);
});

test("the lock holds a player who fits, and lets go of one who has graduated or whose status is unknown", () => {
  const on = resolveRules({ roster: { minors: { locked: true } } });
  assert.equal(minorsLockHolds(on, { minorsOk: true, minorsPast: false }), true);
  assert.equal(minorsLockHolds(on, { minorsOk: false, minorsPast: true }), false, "graduated");
  assert.equal(minorsLockHolds(on, { minorsOk: true, minorsPast: true }), false, "past the limits with Graduate Players off");
  assert.equal(minorsLockHolds(on, null), false, "a failed status read holds nobody");
  assert.equal(minorsLockHolds(on, undefined), false);
});

test("past the limits reads the limits whether or not Graduate Players is on", () => {
  const stay = resolveRules({ roster: { minors: { rule: "prospect", autoGraduate: false, abMax: 130 } } });
  const line = { prospect: true, careerAb: 500, careerIp: 0 };
  assert.equal(minorsQualifies(line, stay), true, "with Graduate Players off he still fits");
  assert.equal(minorsPastLimits(line, stay), true, "but he has passed the limit");
  assert.equal(minorsPastLimits({ prospect: true, careerAb: 40, careerIp: 0 }, stay), false);
  assert.equal(minorsPastLimits({ prospect: true, careerAb: null, careerIp: null }, stay), false, "an unknown career does not graduate him");
  assert.equal(minorsPastLimits({ ...line, onAffiliate: true }, resolveRules({})), false, "sent back to an affiliate, he fits under the default rule");
  assert.equal(minorsPastLimits({ prospect: true, careerAb: 40, careerIp: 0, age: 31 }, resolveRules({ roster: { minors: { ageMax: 25 } } })), true, "a hard cap counts");
});

test("the refusal names the player and the way out; the Rules page says the rule", () => {
  assert.equal(minorsLockMessage("Young Kid"), "Young Kid is locked in his minors spot until he graduates. You can still drop or trade him.");
  assert.equal(minorsLockMessage(null), "That player is locked in his minors spot until he graduates. You can still drop or trade him.");
  assert.deepEqual(rosterRuleSentences({ rules: { roster: { minors: { locked: true } } } }), ["Players in minors spots are locked there until they graduate"]);
});
