import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assignSlots, planMove, slotEligible, ineligibleReason, validateRosterSlots, normalizeRosterSlots, isReserveSlot, isNonScoringSlot, isScoringSlot,
  validateCustomSlots, normalizeCustomSlots, isSeatKey, slotLabel, slotRank, draftableCount, activeKeys, pinSeats, type CustomSlot,
} from "./rosterSlots";
import { bestBallLineup, resolveRules, taxiQualifies, validateRules } from "./rules";
import { leaguePositions } from "../baseball/positionEligibility";
import { hasSplitOutfieldSlots } from "./rosterSlots";

const P = (id: string, positions: string[], extra: Record<string, unknown> = {}) => ({ id, positions, ...extra });

test("LF, CF and RF take only players with that spot; an OF-only player fits OF but not the split spots", () => {
  assert.equal(slotEligible({ positions: ["OF"] }, "LF"), false);
  assert.equal(slotEligible({ positions: ["OF", "LF"] }, "LF"), true);
  assert.equal(slotEligible({ positions: ["CF"] }, "OF"), true, "a split-position player still fits OF");
  assert.equal(slotEligible({ positions: ["RF"] }, "CF"), false);
  assert.match(ineligibleReason({ positions: ["OF"] }, "CF") ?? "", /not eligible at CF/);
  const a = assignSlots([P("judge", ["OF", "RF"]), P("buxton", ["OF", "CF"]), P("soto", ["OF", "LF", "RF"]), P("extra", ["OF"])], { LF: 1, CF: 1, RF: 1, OF: 1, BN: 1 });
  assert.equal(a.slotOf.buxton, "CF");
  assert.ok(["LF", "RF"].includes(a.slotOf.judge) && ["LF", "RF"].includes(a.slotOf.soto) && a.slotOf.judge !== a.slotOf.soto);
  assert.equal(a.slotOf.extra, "OF");
});

test("the outfield split comes from games at each spot when the league has LF / CF / RF slots", () => {
  const rules = resolveRules({ eligibility: { hitterCurrent: 5, hitterPrior: 20 } } as any).eligibility;
  const g = (season: number, position: string, games: number) => ({ season, level: "MLB" as const, position: position as any, games, gamesStarted: games });
  const input = { season: 2027, games: [g(2027, "LF", 12), g(2027, "CF", 2), g(2026, "RF", 25)], manual: ["OF"] };
  const pos = leaguePositions(input, rules, { splitOutfield: true });
  // Two games in center is under the threshold; OF comes from the combined games and the spots sit right after it.
  assert.deepEqual(pos, ["OF", "LF", "RF"]);
  // Without split slots the list stays OF only.
  assert.deepEqual(leaguePositions(input, rules), ["OF"]);
  assert.equal(hasSplitOutfieldSlots({ LF: 1, OF: 2 }), true);
  assert.equal(hasSplitOutfieldSlots({ OF: 3, LF: 0 }), false);
  assert.equal(hasSplitOutfieldSlots({ OF: 3 }, [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 1 }]), true);
});

test("DH takes any hitter, never a pitcher-only player", () => {
  assert.equal(slotEligible({ positions: ["C"] }, "DH"), true);
  assert.equal(slotEligible({ positions: ["DH"] }, "DH"), true);
  assert.equal(slotEligible({ positions: ["SP"] }, "DH"), false);
  const a = assignSlots([P("ohtani", ["DH"]), P("skubal", ["SP"])], { DH: 1, SP: 1 });
  assert.equal(a.slotOf.ohtani, "DH"); assert.equal(a.slotOf.skubal, "SP");
});

test("NA holds a player off an active roster; TAXI holds one who meets the taxi rule; neither ever seats by position", () => {
  const slots = { UTIL: 1, NA: 1, TAXI: 1, BN: 1 };
  assert.equal(slotEligible({ positions: ["SS"] }, "NA"), false);
  assert.equal(slotEligible({ positions: ["SS"], notActive: true }, "NA"), true);
  assert.equal(slotEligible({ positions: ["SS"], taxiOk: true }, "TAXI"), true);
  assert.match(ineligibleReason({ positions: ["SS"] }, "NA") ?? "", /league's NA rule/);
  assert.match(ineligibleReason({ positions: ["SS"] }, "TAXI") ?? "", /taxi rule/);
  const a = assignSlots([
    P("kid", ["SS"], { parked: "NA", notActive: true }),
    P("rook", ["2B"], { parked: "TAXI", taxiOk: true }),
    P("vet", ["1B"], { parked: "TAXI", taxiOk: false }), // not eligible: back to auto -> UTIL
  ], slots);
  assert.equal(a.slotOf.kid, "NA"); assert.equal(a.slotOf.rook, "TAXI"); assert.equal(a.slotOf.vet, "UTIL");
  // Nobody is auto-seated into a reserve spot: an unparked NA-eligible player goes to the lineup or the bench.
  const b = assignSlots([P("x", ["SS"], { notActive: true, taxiOk: true })], { NA: 1, TAXI: 1 });
  assert.equal(b.slotOf.x, "BN");
  assert.deepEqual(planMove([P("kid", ["SS"], { notActive: true })], slots, "kid", "NA").parked, { kid: "NA" });
  assert.match(planMove([P("kid", ["SS"])], slots, "kid", "NA").error ?? "", /league's NA rule/);
});

test("reserve and scoring: NA and TAXI never score, whatever vocabulary the row uses", () => {
  for (const k of ["NA", "TAXI", "taxi"]) { assert.equal(isReserveSlot(k), true, k); assert.equal(isNonScoringSlot(k), true, k); assert.equal(isScoringSlot(k), false, k); }
  for (const k of ["LF", "CF", "RF", "DH", "UTIL"]) { assert.equal(isScoringSlot(k), true, k); assert.equal(isReserveSlot(k), false, k); }
  assert.equal(isNonScoringSlot("BN"), true);
  // Best ball never starts a reserve spot.
  const bb = bestBallLineup([{ id: "a", positions: ["SS"], value: 5 }, { id: "b", positions: ["OF", "LF"], value: 4 }], { SS: 1, LF: 1, NA: 1, TAXI: 1, BN: 2 });
  assert.deepEqual(bb.starters.sort(), ["a", "b"]);
  assert.deepEqual(Object.keys(bb.bySlot).sort(), ["LF", "SS"]);
});

test("slot validation knows the new keys; NA and TAXI sit outside the draft count", () => {
  assert.equal(validateRosterSlots({ LF: 1, CF: 1, RF: 1, DH: 1, NA: 2, TAXI: 3 }), null);
  assert.equal(draftableCount({ LF: 1, CF: 1, RF: 1, DH: 1, NA: 2, TAXI: 3 }), 4);
  assert.deepEqual(normalizeRosterSlots({ DH: "1", TAXI: 2, X1: 3 }), { DH: 1, TAXI: 2 });
  assert.equal(slotLabel("TAXI"), "Taxi Squad");
});

test("taxi rule: rookies only by default, an age limit when set", () => {
  const def = resolveRules(null);
  assert.equal(def.roster.taxi.rookiesOnly, true);
  assert.equal(taxiQualifies({ rookie: true, age: 30 }, def), true);
  assert.equal(taxiQualifies({ rookie: false, age: 21 }, def), false);
  const young = resolveRules({ roster: { taxi: { rookiesOnly: false, ageMax: 24 } } } as any);
  assert.equal(taxiQualifies({ rookie: false, age: 23 }, young), true);
  assert.equal(taxiQualifies({ rookie: true, age: 26 }, young), false);
  assert.equal(taxiQualifies({ rookie: false, age: null }, young), true, "an unknown age does not cap");
  assert.match(validateRules({ roster: { taxi: { ageMax: 99 } } }) ?? "", /^Taxi Squad Age Limit must be a whole number from 0 to 50\.$/);
  assert.match(validateRules({ roster: { taxi: { rookiesOnly: "yes" } } }) ?? "", /rookiesOnly/);
});

const CORNER: CustomSlot = { key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 1 };
const FLEX: CustomSlot = { key: "X2", label: "Bat or Arm", eligible: ["UTIL", "P"], count: 1 };

test("custom slots seat like built-in starting slots, by the positions they list", () => {
  assert.equal(slotEligible({ positions: ["OF", "LF"] }, "X1", [CORNER]), true);
  assert.equal(slotEligible({ positions: ["OF", "CF"] }, "X1", [CORNER]), false);
  assert.equal(slotEligible({ positions: ["OF", "LF"] }, "X1"), false, "without the definitions a custom key fits nobody");
  assert.equal(slotEligible({ positions: ["SP"] }, "X2", [FLEX]), true);
  assert.equal(slotEligible({ positions: ["C"] }, "X2", [FLEX]), true);
  const slots = { OF: 1, BN: 2 };
  const a = assignSlots([P("lf", ["OF", "LF"]), P("cf", ["OF", "CF"]), P("sp", ["SP"])], slots, [CORNER, FLEX]);
  assert.equal(a.slotOf.lf, "X1"); assert.equal(a.slotOf.cf, "OF"); assert.equal(a.slotOf.sp, "X2");
  assert.deepEqual(activeKeys([CORNER, { ...FLEX, count: 0 }]).slice(-1), ["X1"]);
  // A parked custom seat sticks, and planMove knows its capacity and label.
  const roster = [P("lf", ["OF", "LF"], { parked: "X1" }), P("rf", ["OF", "RF"])];
  assert.equal(assignSlots(roster, slots, [CORNER]).slotOf.lf, "X1");
  assert.match(planMove(roster, slots, "rf", "X1", null, [CORNER]).error ?? "", /Corner OF is full/);
  assert.deepEqual(planMove(roster, slots, "rf", "X1", "lf", [CORNER]).parked, { lf: null, rf: "X1" });
  assert.match(planMove(roster, slots, "rf", "X3" as any, null, [CORNER]).error ?? "", /not eligible/);
  assert.equal(isSeatKey("X1", [CORNER]), true); assert.equal(isSeatKey("X3", [CORNER]), false);
  assert.equal(isScoringSlot("X1", [CORNER]), true);
  assert.ok(slotRank("X1") > slotRank("P") && slotRank("X1") < slotRank("BN"));
  const pinned = pinSeats(roster, slots, new Set(), [CORNER]);
  assert.equal((pinned.find((p) => p.id === "lf") as any).parked, "X1");
  // Best ball fills custom slots too.
  const bb = bestBallLineup([{ id: "lf", positions: ["OF", "LF"], value: 3 }, { id: "cf", positions: ["OF", "CF"], value: 2 }], { OF: 1 }, [CORNER]);
  assert.deepEqual(bb.bySlot, { OF: ["cf"], X1: ["lf"] });
});

test("custom slot validation: keys X1 to X9, a label, known starting positions, sane counts", () => {
  assert.equal(validateCustomSlots([CORNER, FLEX]), null);
  assert.equal(validateCustomSlots(null), null);
  assert.match(validateCustomSlots({}) ?? "", /list/);
  assert.match(validateCustomSlots([{ ...CORNER, key: "Z1" }]) ?? "", /X1 to X9/);
  assert.match(validateCustomSlots([CORNER, CORNER]) ?? "", /twice/);
  assert.match(validateCustomSlots([{ ...CORNER, label: " " }]) ?? "", /label/);
  assert.match(validateCustomSlots([{ ...CORNER, eligible: [] }]) ?? "", /at least one/);
  assert.match(validateCustomSlots([{ ...CORNER, eligible: ["BN"] }]) ?? "", /not a starting position/);
  assert.match(validateCustomSlots([{ ...CORNER, count: 16 }]) ?? "", /from 0 to 15/);
  // W014: the problems the editor can make are worded by the slot's place and label, never its key.
  assert.equal(validateCustomSlots([CORNER, { ...FLEX, label: " " }]), "Give custom slot 2 a label.");
  assert.equal(validateCustomSlots([{ ...CORNER, eligible: [] }]), `Pick at least one position for ${CORNER.label}.`);
  assert.equal(validateCustomSlots([{ ...CORNER, count: 16 }]), `${CORNER.label} Count must be a whole number from 0 to 15.`);
  assert.equal(validateCustomSlots([{ ...CORNER, count: 1.5 }]), `${CORNER.label} Count must be a whole number from 0 to 15.`);
  assert.equal(validateCustomSlots([{ ...CORNER, count: undefined }]), `${CORNER.label} Count must be a whole number from 0 to 15.`);
  assert.deepEqual(normalizeCustomSlots([{ key: "X1", label: "  Corner OF ", eligible: ["LF", "RF", "IR", "LF"], count: "2" }, { key: "bad" }, { key: "X2", label: "none", eligible: ["BN"], count: 1 }]),
    [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 2 }]);
  assert.equal(draftableCount({ C: 1 }, [CORNER, FLEX]), 3);
});
