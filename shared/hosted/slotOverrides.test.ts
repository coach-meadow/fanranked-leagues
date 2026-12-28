/** The commissioner override: who is covered on a day, what the sheet offers, and its words. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveRules } from "./rules";
import { overrideCounts, overrideEndOptions, overrideLine, overrideOffers, overrideReason, overrideSetText, overrideUntil, slotOverrideFor, slotOverridesOf, staleOverrides, type OverrideFacts, type SlotOverride } from "./slotOverrides";

const rules = resolveRules({ roster: { minors: { rule: "either", abMax: 130, ipMax: 50 } } });
const facts = (o: Partial<OverrideFacts> = {}): OverrideFacts => ({ ilOk: false, il60Ok: false, minorsOk: false, onMlbIl: false, careerAb: 221, careerIp: null, ...o });
const over = (o: Partial<SlotOverride> = {}): SlotOverride => ({ slot: "minors", franchiseId: "f1", ends: "opening_day", until: "2027-03-24", at: "2026-12-28T00:00:00Z", by: "c", ...o });

test("an override holds until its end date, and only in the spot it was made for", () => {
  const o = { p: over() };
  assert.equal(slotOverrideFor(o, "p", "minors", "2027-03-23")?.live, true);
  assert.equal(slotOverrideFor(o, "p", "MiLB", "2027-03-23")?.live, true, "either name of the spot");
  assert.equal(slotOverrideFor(o, "p", "minors", "2027-03-24")?.live, false, "over on Opening Day");
  assert.equal(slotOverrideFor(o, "p", "bench", "2027-01-01"), null);
  assert.equal(slotOverrideFor(o, "p", "il", "2027-01-01"), null);
  assert.equal(slotOverrideFor({ p: over({ ends: "me", until: null }) }, "p", "minors", "2030-01-01")?.live, true);
  assert.deepEqual(slotOverridesOf({ slotOverrides: { a: { slot: "BN" }, b: null, p: over() } }), { p: over() }, "damaged entries are left out");
  assert.deepEqual(staleOverrides({ a: over(), b: over(), c: over() }, [{ playerId: "a", slot: "minors", franchiseId: "f1" }, { playerId: "b", slot: "bench", franchiseId: "f1" }, { playerId: "c", slot: "minors", franchiseId: "f2" }]), ["b", "c"]);
});

test("the sheet offers only the spots the rules refuse, with the player's number and the league's", () => {
  const settings = { roster: { slots: { C: 1, BN: 5, IL: 2, MiLB: 1 } } };
  const rows = [{ playerId: "p", slot: "bench" }, { playerId: "q", slot: "minors" }];
  assert.deepEqual(overrideOffers({ playerId: "p", pitcher: false, facts: facts() }, rows, settings, rules), [
    { slot: "il", reason: "Not on the MLB injured list.", used: 0, capacity: 2, full: false, leavesActive: true },
    { slot: "minors", reason: "221 career at-bats. The limit is 130.", used: 1, capacity: 1, full: true, leavesActive: true },
  ]);
  assert.deepEqual(overrideOffers({ playerId: "p", pitcher: false, facts: facts({ minorsOk: true }) }, rows, settings, rules).map((o) => o.slot), ["il"]);
  assert.deepEqual(overrideOffers({ playerId: "q", pitcher: false, facts: facts() }, rows, settings, rules).map((o) => [o.slot, o.leavesActive]), [["il", false]]);
  assert.equal(overrideReason("minors", facts({ careerAb: 2, careerIp: 88.2 }), rules, true), "88 career innings. The limit is 50.");
  assert.equal(overrideReason("minors", facts({ careerAb: 40, age: 27 }), resolveRules({ roster: { minors: { ageMax: 25 } } }), false), "Age 27. The limit is 25.");
  assert.equal(overrideReason("il", facts({ onMlbIl: true }), rules, false), "This injured list stint does not fit the league's IL rule.");
  const [il] = overrideOffers({ playerId: "p", pitcher: false, facts: facts() }, rows, settings, rules);
  assert.deepEqual(overrideCounts(il, { count: 34, max: 35 }), [{ label: "Active Roster", from: 34, to: 33, of: 35 }, { label: "IL Spots", from: 0, to: 1, of: 2 }]);
});

test("the ends: Opening Day only while it is ahead, a date only after today", () => {
  assert.deepEqual(overrideEndOptions("2027-03-24", "2026-12-28").map((o) => o.label), ["Opening Day", "A Date", "I Remove It"]);
  assert.deepEqual(overrideEndOptions("2027-03-24", "2027-03-24").map((o) => o.label), ["A Date", "I Remove It"]);
  assert.deepEqual(overrideUntil({ ends: "opening_day" }, "2027-03-24", "2026-12-28"), { ends: "opening_day", until: "2027-03-24" });
  assert.ok("error" in overrideUntil({ ends: "opening_day" }, "2027-03-24", "2027-05-01"));
  assert.deepEqual(overrideUntil({ ends: "date", until: "2027-07-15" }, null, "2027-05-01"), { ends: "date", until: "2027-07-15" });
  for (const until of ["2027-05-01", "2027-02-31", "", null, "soon"]) assert.ok("error" in overrideUntil({ ends: "date", until }, null, "2027-05-01"), String(until));
  assert.ok("error" in overrideUntil({}, null, "2027-05-01"));
});

test("words", () => {
  assert.equal(overrideLine(over()), "Commissioner override until Opening Day");
  assert.equal(overrideLine(over({ ends: "date", until: "2027-07-15" })), "Commissioner override until Jul 15, 2027");
  assert.equal(overrideSetText("Kid", "Mud Hens", over({ slot: "il", ends: "me", until: null })), "The commissioner put Kid (Mud Hens) in an IL spot until the commissioner removes it");
});
