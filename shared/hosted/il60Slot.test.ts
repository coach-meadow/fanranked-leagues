/**
 * The 60-day IL spot: a league can carry 60-day IL spots beside its regular IL spots. Only a
 * player on the MLB 60-day IL fits one, whatever the league's Injured List setting says; that setting keeps
 * governing the regular spot.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveRules, ilQualifies, ilQualifiesForSlot, ilStintDays, replacementSpotsFor } from "./rules";
import {
  SLOT_KEYS, DRAFTABLE_SLOTS, ACTIVE_SLOTS, RESERVE_SLOTS, slotEligible, ineligibleReason, planMove, assignSlots, validateRosterSlots,
  normalizeRosterSlots, isIlSlot, isIl60Slot, isReserveSlot, isNonScoringSlot, isScoringSlot, slotLabel, type SlotPlayer,
} from "./rosterSlots";
import { reserveKindOfSlot, reserveFamily, reserveCapacity, reserveRoomProblem, reserveMoveLine, reserveWords, ilAutoParkTarget } from "./reserveSpots";
import { rosterLine, rosterRuleSentences } from "./rulesSummary";

const D60 = { code: "D60", description: "60-Day Injured List", il: true };
const D15 = { code: "D15", description: "15-Day Injured List", il: true };
const D10 = { code: "D10", description: "10-Day Injured List", il: true };
const ACTIVE = { code: "A", description: "Active", il: false };
type SavedRules = Parameters<typeof resolveRules>[0];
const rulesWith = (qualifies: "any" | "il10" | "il60") => resolveRules({ roster: { il: { qualifies } } } as unknown as SavedRules);

test("ilStintDays reads the stint from the code or the description", () => {
  assert.equal(ilStintDays(D60), 60);
  assert.equal(ilStintDays({ code: null, description: "15-Day IL" }), 15);
  assert.equal(ilStintDays({ code: "D7", description: null }), 7);
  assert.equal(ilStintDays({ code: "IL", description: "Injured List" }), 0);
  assert.equal(ilStintDays(null), 0);
});

test("ilQualifiesForSlot: the 60-day spot takes a 60-day stint only, whatever the Injured List setting says", () => {
  for (const q of ["any", "il10", "il60"] as const) {
    const rules = rulesWith(q);
    assert.equal(ilQualifiesForSlot(D60, rules, "IR60"), true, `${q}: 60-day fits`);
    assert.equal(ilQualifiesForSlot(D15, rules, "IR60"), false, `${q}: 15-day does not`);
    assert.equal(ilQualifiesForSlot(D10, rules, "il60"), false, `${q}: 10-day does not (dynasty key)`);
    assert.equal(ilQualifiesForSlot(ACTIVE, rules, "IL60"), false, `${q}: active does not (settings key)`);
    assert.equal(ilQualifiesForSlot({ code: "D60", description: "60-Day IL", il: false }, rules, "IR60"), false, "a stint that is over does not");
  }
});

test("ilQualifiesForSlot: the regular spot keeps the league's Injured List setting", () => {
  for (const q of ["any", "il10", "il60"] as const) {
    const rules = rulesWith(q);
    for (const s of [D60, D15, D10, ACTIVE]) for (const slot of ["IR", "il", "IL", null]) assert.equal(ilQualifiesForSlot(s, rules, slot), ilQualifies(s, rules), `${q} ${s.code} ${slot}`);
  }
  // A player on the 60-day IL may go in either spot when the league takes any stint.
  assert.equal(ilQualifiesForSlot(D60, rulesWith("any"), "IR"), true);
  assert.equal(ilQualifiesForSlot(D15, rulesWith("il60"), "IR"), false);
});

test("IR60 is a reserve slot: never scores, never drafted, an injured-list spot", () => {
  assert.ok((SLOT_KEYS as readonly string[]).includes("IR60"));
  assert.ok(RESERVE_SLOTS.includes("IR60"));
  assert.ok(!DRAFTABLE_SLOTS.includes("IR60"));
  assert.ok(!ACTIVE_SLOTS.includes("IR60"));
  for (const k of ["IR60", "IL60", "il60"]) {
    assert.equal(isIlSlot(k), true, k); assert.equal(isIl60Slot(k), true, k); assert.equal(isReserveSlot(k), true, k);
    assert.equal(isNonScoringSlot(k), true, k); assert.equal(isScoringSlot(k), false, k);
  }
  for (const k of ["IR", "IL", "il"]) { assert.equal(isIlSlot(k), true, k); assert.equal(isIl60Slot(k), false, k); }
  assert.equal(slotLabel("IR60"), "60-Day IL");
});

test("roster slot settings accept IR60 counts up to the per-slot cap; it is not a draftable spot", () => {
  assert.equal(validateRosterSlots({ C: 1, BN: 2, IR: 1, IR60: 2 }), null);
  assert.match(validateRosterSlots({ C: 1, IR60: 16 }) ?? "", /IR60 must be 0-15/);
  assert.deepEqual(normalizeRosterSlots({ C: 1, IR60: 3, IL60: 2 }), { C: 1, IR60: 3 });
  // 40 draftable spots plus 15 reserve spots is still legal: the reserve spots do not count toward the draft cap.
  assert.equal(validateRosterSlots({ BN: 15, UTIL: 15, P: 10, IR60: 15 }), null);
});

const P = (id: string, extra: Partial<SlotPlayer> = {}): SlotPlayer => ({ id, positions: ["OF"], ...extra });

test("slot eligibility: IR60 needs onIl60; a 60-day player may take either IL spot", () => {
  assert.equal(slotEligible(P("a", { onIl: true }), "IR60"), false);
  assert.equal(slotEligible(P("a", { onIl: true, onIl60: true }), "IR60"), true);
  assert.equal(slotEligible(P("a", { onIl: true, onIl60: true }), "IR"), true);
  assert.match(ineligibleReason(P("a", { onIl: true }), "IR60") ?? "", /60-day injured list/);
  const slots = { OF: 1, BN: 1, IR: 1, IR60: 1 };
  const roster = [P("starter"), P("fifteen", { onIl: true }), P("sixty", { onIl: true, onIl60: true })];
  assert.match(planMove(roster, slots, "fifteen", "IR60").error ?? "", /60-day/);
  assert.deepEqual(planMove(roster, slots, "sixty", "IR60").parked, { sixty: "IR60" });
  assert.deepEqual(planMove(roster, slots, "sixty", "IR").parked, { sixty: "IR" });
  assert.match(planMove(roster, { OF: 1, BN: 1, IR: 1 }, "sixty", "IR60").error ?? "", /no IR60 spots/);
  // A parked 60-day player keeps his seat; once he no longer fits he falls back to automatic seating.
  assert.equal(assignSlots([P("sixty", { parked: "IR60", onIl60: true })], slots).slotOf.sixty, "IR60");
  assert.notEqual(assignSlots([P("sixty", { parked: "IR60", onIl: true })], slots).slotOf.sixty, "IR60");
});

test("reserve families: the 60-day IL counts apart from the regular IL", () => {
  assert.deepEqual([...reserveFamily("IR60")], ["IR60", "IL60", "il60"]);
  assert.deepEqual([...reserveFamily("il")], ["IR", "IL", "il"]);
  assert.equal(reserveKindOfSlot("il60"), "il_healthy");
  assert.equal(reserveCapacity({ roster: { slots: { IL: 2, IL60: 1 } } }, "il60"), 1);
  assert.equal(reserveCapacity({ roster: { slots: { IL: 2, IL60: 1 } } }, "il"), 2);
  assert.equal(reserveCapacity({ game: { rosterSlots: { IR: 1, IR60: 3 } } }, "IR60"), 3);
  const rows = [{ playerId: "a", slot: "il" }, { playerId: "b", slot: "il60" }, { playerId: "c", slot: "bench" }];
  assert.equal(reserveRoomProblem("il", 1, rows, "c"), "Every IL spot is taken (1 of 1). Move a player out of one first.");
  assert.equal(reserveRoomProblem("il60", 1, rows, "c"), "Every 60-day IL spot is taken (1 of 1). Move a player out of one first.");
  assert.equal(reserveRoomProblem("il60", 2, rows, "c"), null, "the regular IL holder does not fill a 60-day spot");
  assert.equal(reserveRoomProblem("IR60", 0, rows, "c"), "This league has no 60-day IL spots.");
  assert.equal(reserveRoomProblem("il60", 1, rows, "b"), null, "already there");
});

test("lapse words: the 60-day spot says he is off the 60-day IL", () => {
  assert.equal(reserveMoveLine({ name: "Juan Soto", kind: "il_healthy", slot: "il60" }), "Move Juan Soto out of the 60-day IL spot: he is off the 60-day IL.");
  assert.equal(reserveMoveLine({ name: "Juan Soto", kind: "il_healthy", slot: "il" }), "Move Juan Soto out of the IL spot: he is healthy.");
  assert.equal(reserveMoveLine({ name: "Juan Soto", kind: "il_healthy" }), "Move Juan Soto out of the IL spot: he is healthy.");
  assert.deepEqual(reserveWords("minors_graduated", "il60"), { spot: "the minors spot", why: "he has graduated" });
});

test("auto-park prefers the 60-day spot when he fits it, so the regular spot stays open", () => {
  assert.equal(ilAutoParkTarget(true, { il: 1, il60: 1 }), "il60");
  assert.equal(ilAutoParkTarget(true, { il: 1, il60: 0 }), "il");
  assert.equal(ilAutoParkTarget(false, { il: 1, il60: 1 }), "il");
  assert.equal(ilAutoParkTarget(false, { il: 0, il60: 1 }), null);
  assert.equal(ilAutoParkTarget(true, { il: 0, il60: 0 }), null);
});

test("replacement spots count a player in either IL spot", () => {
  const rules = resolveRules({ roster: { il: { replacementSpots: 2 } } } as unknown as SavedRules);
  assert.equal(replacementSpotsFor(rules, [{ slot: "il" }, { slot: "il60" }, { slot: "bench" }]), 2);
});

test("rules summary: the roster line and the roster rules mention 60-day IL spots", () => {
  assert.equal(rosterLine({ C: 1, OF: 3, SP: 2, BN: 3, IL: 2, IL60: 1, MiLB: 2 }), "4 hitters, 2 pitchers, 3 bench, 2 IL, 1 60-day IL, 2 minors");
  assert.ok(rosterRuleSentences({ roster: { slots: { IL60: 1 } } }).includes("60-day IL spots take only a player on the MLB 60-day IL"));
  assert.ok(!rosterRuleSentences({ roster: { slots: { IL: 1 } } }).some((s) => /60-day/.test(s)));
});
