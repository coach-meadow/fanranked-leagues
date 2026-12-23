import { test } from "node:test";
import assert from "node:assert/strict";
import { assignSlots, assignSlotsKeeping, planMove, draftableCount, validateRosterSlots, STANDARD_SLOTS, normalizeRosterSlots, ineligibleReason, isReserveSlot, isIlSlot, isMinorsSlot, pinSeats, slotCode, slotLabel, isPitcherSlot, isPitcherOnlyPos, rosterStarterProblem, ROSTER_NEEDS_STARTER, inSeatOrder, scoringStartersChanged, matchSeats } from "./rosterSlots";
import { ROSTER_PRESETS } from "./setup";

test("assignSlotsKeeping (A1/A2, Oct 12 2026): kept seats hold, departed kept players still fill theirs, the rest seat around them", () => {
  const slots = { OF: 1, UTIL: 1, BN: 3 } as any;
  const roster = [
    { id: "e1", positions: ["OF"], parked: null },
    { id: "b1", positions: ["1B"], parked: null },
  ];
  // Unkept, the 1B can only play UTIL and the matching gives it to him, sending an outfielder to the bench.
  assert.equal(assignSlots([...roster, { id: "e2", positions: ["OF"], parked: null }], slots).slotOf.b1, "UTIL");
  // e2 left the team after his game began from UTIL: his seat stays his, so b1 sits.
  const kept = assignSlotsKeeping(roster, slots, [], { e1: "OF", e2: "UTIL" });
  assert.deepEqual(kept.slotOf, { e1: "OF", e2: "UTIL", b1: "BN" });
  // Nothing kept is plain assignSlots.
  assert.deepEqual(assignSlotsKeeping(roster, slots, [], {}).slotOf, assignSlots(roster, slots).slotOf);
});

test("pinSeats keeps every player in today's seat, so a move elsewhere never reshuffles a locked player", () => {
  // Two SP spots and one P spot; three pitchers all stored at SP, so the third (Z) sits in P only by the auto pass.
  const slots = { ...STANDARD_SLOTS, SP: 2, RP: 0, P: 1, BN: 3 } as any;
  const roster = [
    { id: "a", positions: ["SP"], parked: "SP" },
    { id: "b", positions: ["SP"], parked: "SP" },
    { id: "z", positions: ["SP"], parked: "SP" },
    { id: "x", positions: ["SP"], parked: "BN" },
  ];
  const before = assignSlots(roster, slots).slotOf;
  assert.equal(before.z, "P");
  // Move x into SP over b. Without pinning, z's seat is decided again by the matching; with pinning it is his.
  const pinned = pinSeats(roster, slots, new Set(["z"]));
  assert.equal(pinned[0].id, "z"); assert.equal(pinned[0].parked, "P");
  const plan = planMove(pinned, slots, "x", "SP", "b");
  assert.ok(!plan.error);
  const after = assignSlots(pinned.map((p) => ({ ...p, parked: p.id in plan.parked ? plan.parked[p.id] : p.parked })), slots).slotOf;
  assert.equal(after.z, "P"); assert.equal(after.x, "SP"); assert.equal(after.a, "SP"); assert.equal(after.b, "BN");
});

const P = (id: string, positions: string[], extra: Partial<{ parked: string; onIl: boolean; prospect: boolean; taxiOk: boolean }> = {}) => ({ id, positions, ...extra });

test("standard slots: 19 draftable, validation accepts it", () => {
  assert.equal(draftableCount(STANDARD_SLOTS), 19);
  assert.equal(validateRosterSlots(STANDARD_SLOTS), null);
  assert.match(validateRosterSlots({ C: 99 }) ?? "", /0-15/);
  assert.match(validateRosterSlots({ XX: 1 }) ?? "", /not a slot/);
  assert.deepEqual(normalizeRosterSlots({ C: "2", BN: 0, junk: 4 }), { C: 2 });
});

test("assignSlots fills every starting slot it can and benches the rest (bench is elastic)", () => {
  const slots = { C: 1, "1B": 1, OF: 2, UTIL: 1, SP: 1, BN: 1 };
  const a = assignSlots([
    P("rice", ["1B", "C"]), P("contreras", ["C"]), P("judge", ["OF"]), P("soto", ["OF"]),
    P("acuna", ["OF"]), P("skubal", ["SP"]), P("harper", ["1B"]), P("extra", ["2B"]),
  ], slots);
  const all = Object.values(a.slotOf);
  assert.equal(a.slotOf.contreras, "C");
  assert.equal(a.slotOf.skubal, "SP");
  assert.deepEqual([a.slotOf.rice, a.slotOf.harper].sort(), ["1B", "BN"]);
  assert.equal(all.filter((s) => s === "OF").length, 2);
  assert.equal(all.filter((s) => s === "UTIL").length, 1);
  // Two players left over, one configured bench spot: both still sit on the bench.
  assert.equal(all.filter((s) => s === "BN").length, 2);
  assert.deepEqual(a.open, {});
});

test("explicit slots stick: a benched starter stays benched, a chosen UTIL stays at UTIL", () => {
  const slots = { "1B": 1, UTIL: 1, BN: 1 };
  const a = assignSlots([
    P("harper", ["1B"], { parked: "BN" }),      // manager benched him
    P("rice", ["1B", "C"], { parked: "UTIL" }), // manager put him at UTIL
    P("olson", ["1B"]),                          // auto -> takes the open 1B
  ], slots);
  assert.equal(a.slotOf.harper, "BN");
  assert.equal(a.slotOf.rice, "UTIL");
  assert.equal(a.slotOf.olson, "1B");
  // A stale explicit slot the player is not eligible for falls back to auto.
  const b = assignSlots([P("skubal", ["SP"], { parked: "1B" })], { "1B": 1, SP: 1 });
  assert.equal(b.slotOf.skubal, "SP");
  // Legacy values ("bench"/"active"/"auto") mean automatic seating.
  const c = assignSlots([P("olson", ["1B"], { parked: "bench" })], { "1B": 1 });
  assert.equal(c.slotOf.olson, "1B");
});

test("parked IR/MiLB players keep their spot only when eligible and room exists", () => {
  const slots = { UTIL: 1, IR: 1, MiLB: 1 };
  const a = assignSlots([
    P("hurt", ["OF"], { parked: "IR", onIl: true }),
    P("healthy", ["OF"], { parked: "IR", onIl: false }), // not eligible -> auto -> UTIL
    P("kid", ["SS"], { parked: "MiLB", prospect: true }),
  ], slots);
  assert.equal(a.slotOf.hurt, "IR");
  assert.equal(a.slotOf.healthy, "UTIL");
  assert.equal(a.slotOf.kid, "MiLB");
});

test("RO3: a player parked past a reserve spot's count stays parked as an extra and is never auto-seated to score", () => {
  // The commissioner cut MiLB from 2 to 1 and removed TAXI: the second prospect and the taxi player keep their spots.
  const a = assignSlots([
    P("kid1", ["OF"], { parked: "MiLB", prospect: true }),
    P("kid2", ["OF"], { parked: "MiLB", prospect: true }),
    P("cab", ["OF"], { parked: "TAXI", taxiOk: true }),
  ], { OF: 2, MiLB: 1 });
  assert.deepEqual([a.slotOf.kid1, a.slotOf.kid2, a.slotOf.cab], ["MiLB", "MiLB", "TAXI"]);
  assert.equal(a.open.OF, 2, "both OF spots stay open for active players");
});

test("planMove: eligibility, capacity, displacement, bench always open", () => {
  const slots = { C: 1, OF: 1, BN: 1, IR: 1 };
  const roster = [P("contreras", ["C"], { parked: "C" }), P("judge", ["OF"]), P("rice", ["1B", "C"]), P("hurt", ["OF"], { onIl: true }), P("hoerner", ["SS"])];
  assert.match(planMove(roster, slots, "judge", "C").error ?? "", /not eligible at C/);
  assert.match(planMove(roster, slots, "rice", "C").error ?? "", /C is full/);
  // Dropping onto the holder swaps: holder goes back to auto, mover takes C.
  assert.deepEqual(planMove(roster, slots, "rice", "C", "contreras").parked, { contreras: null, rice: "C" });
  assert.deepEqual(planMove(roster, slots, "judge", "BN").parked, { judge: "BN" });
  assert.match(planMove(roster, slots, "judge", "IR").error ?? "", /injured list/);
  assert.deepEqual(planMove(roster, slots, "hurt", "IR").parked, { hurt: "IR" });
  assert.match(planMove(roster, slots, "hoerner", "SS").error ?? "", /no SS spots/);
  assert.equal(ineligibleReason(P("x", ["SP"]), "P"), null);
});

// A swap is the same move from either side (Cleveland Rocks, Dec 5-6 2026): the swapped player takes the mover's seat
// when he fits it, so a reserve player swapped with an active one keeps the active count. Before, the swapped player went
// to automatic seating (a starter for a minors player landed on the bench, one more active player), and with the bench as
// the target he was not moved at all.
test("planMove swaps both ways: the swapped player takes the mover's seat when he fits it", () => {
  const slots = { SS: 1, OF: 1, BN: 1, MiLB: 1, IR: 1 };
  const roster = [
    P("ss", ["SS"], { parked: "SS", prospect: true }),
    P("of", ["OF"], { parked: "OF", onIl: true }),
    P("bn", ["SS"], { parked: "BN", prospect: true }),
    P("kid", ["SS"], { parked: "MiLB", prospect: true }),
    P("hurt", ["OF"], { parked: "IR", onIl: true }),
  ];
  const seated = (plan: { parked: Record<string, string | null> }) => assignSlots(roster.map((p) => ({ ...p, parked: p.id in plan.parked ? plan.parked[p.id] : p.parked })), slots).slotOf;
  const active = (seat: Record<string, string>) => Object.values(seat).filter((s) => s !== "MiLB" && s !== "IR").length;
  const before = active(assignSlots(roster, slots).slotOf);
  // (a) From the minors player's side onto a starter: the starter takes the minors spot.
  const a = planMove(roster, slots, "kid", "SS", "ss");
  assert.deepEqual(a.parked, { ss: "MiLB", kid: "SS" });
  assert.equal(active(seated(a)), before);
  // (b) The same onto a bench player.
  const b = planMove(roster, slots, "kid", "BN", "bn");
  assert.deepEqual(b.parked, { bn: "MiLB", kid: "BN" });
  assert.deepEqual([seated(b).kid, seated(b).bn], ["BN", "MiLB"]);
  assert.equal(active(seated(b)), before);
  // (c) The IL: the hurt player comes back to OF and the outfielder, now on the IL, takes his IL spot.
  const c = planMove(roster, slots, "hurt", "OF", "of");
  assert.deepEqual(c.parked, { of: "IR", hurt: "OF" });
  assert.equal(active(seated(c)), before);
  // (d) A starter swapped with a bench player from the starter's side: the bench player takes the starter's seat, so the
  // seat is not left empty.
  const d = planMove(roster, slots, "ss", "BN", "bn");
  assert.deepEqual(d.parked, { bn: "SS", ss: "BN" });
  assert.deepEqual([seated(d).ss, seated(d).bn], ["BN", "SS"]);
  // The other way round already worked and still does, now with the starter benched in so many words.
  assert.deepEqual(planMove(roster, slots, "bn", "SS", "ss").parked, { ss: "BN", bn: "SS" });
});

test("planMove: a swapped player who does not fit the mover's seat goes to automatic seating, and the plan says why", () => {
  const slots = { SS: 1, OF: 1, BN: 1, MiLB: 1 };
  const roster = [P("vet", ["SS"], { parked: "SS" }), P("bat", ["2B"], { parked: "BN" }), P("kid", ["SS"], { parked: "MiLB", prospect: true })];
  const a = planMove(roster, slots, "kid", "SS", "vet");
  assert.deepEqual(a.parked, { vet: null, kid: "SS" });
  assert.match(a.swapMiss ?? "", /minors spot/);
  // Onto the bench: the bench player stays where he is.
  const b = planMove(roster, slots, "kid", "BN", "bat");
  assert.deepEqual(b.parked, { kid: "BN" });
  assert.match(b.swapMiss ?? "", /minors spot/);
  // A bench target names only a bench player to swap with; anyone else is left alone.
  assert.deepEqual(planMove(roster, slots, "kid", "BN", "vet").parked, { kid: "BN" });
  // A clean swap has no miss.
  assert.equal(planMove(roster, slots, "bat", "SS", "vet").swapMiss, undefined);
});

test("reserve keys match under every vocabulary (hardening plan 0.5)", () => {
  for (const k of ["IR", "IL", "il", "MiLB", "minors"]) assert.equal(isReserveSlot(k), true, k);
  for (const k of ["BN", "bench", "C", "UTIL", "auto", null, undefined, ""]) assert.equal(isReserveSlot(k), false, String(k));
  assert.equal(isIlSlot("MiLB"), false);
  assert.equal(isMinorsSlot("IR"), false);
});

test("slotCode shows the injured spots as IL and IL60 and every other key as itself", () => {
  assert.equal(slotCode("IR"), "IL");
  assert.equal(slotCode("IR60"), "IL60");
  assert.equal(slotCode("BN"), "BN");
  assert.equal(slotCode("MiLB"), "MiLB");
  assert.equal(slotLabel("IR"), "Injured List");
});

// W134 (Oct 2026): draftableCount is the one "spots a draft fills" count, and isPitcherSlot the one pitcher seat list.
test("draftableCount counts each roster shape's draftable spots, and floors a decimal count", () => {
  const counts = Object.fromEntries(ROSTER_PRESETS.map((p) => [p.key, draftableCount(p.slots)]));
  assert.deepEqual(counts, { standard: 23, yahoo: 23, deep: 31, best_ball: 40 });
  const standard = ROSTER_PRESETS.find((p) => p.key === "standard")!.slots;
  assert.equal(draftableCount({ ...standard, BN: 2.5 }), 20, "a stored 2.5 bench count floors to 2");
});

test("isPitcherSlot: SP, RP and P are pitcher seats; UTIL and a missing slot are not", () => {
  for (const s of ["SP", "RP", "P"]) assert.equal(isPitcherSlot(s), true, s);
  assert.equal(isPitcherSlot("UTIL"), false);
  assert.equal(isPitcherSlot(null), false);
});

test("isPitcherOnlyPos agrees with the old keeper rule (every position SP, RP or P, any case, none empty)", () => {
  const oldRule = (positions: string[]) => positions.length > 0 && positions.every((p) => ["SP", "RP", "P"].includes(p.toUpperCase()));
  for (const positions of [["SP"], ["sp", "rp"], ["SP", "OF"], []]) assert.equal(isPitcherOnlyPos(positions), oldRule(positions), JSON.stringify(positions));
});

test("rosterStarterProblem (W040): a roster needs a spot that scores; bench, reserve and minor league spots do not", () => {
  assert.equal(rosterStarterProblem(STANDARD_SLOTS), null);
  assert.equal(rosterStarterProblem({ BN: 10 }), ROSTER_NEEDS_STARTER);
  assert.equal(rosterStarterProblem({ BN: 5, IR: 2, IR60: 1, NA: 1, TAXI: 2, MiLB: 5 }), ROSTER_NEEDS_STARTER);
  assert.equal(rosterStarterProblem({}), ROSTER_NEEDS_STARTER);
  assert.equal(rosterStarterProblem(null), ROSTER_NEEDS_STARTER);
  // A custom starting slot counts.
  assert.equal(rosterStarterProblem({ BN: 5 }, [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 1 }]), null);
  assert.equal(rosterStarterProblem({ BN: 5 }, [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 0 }]), ROSTER_NEEDS_STARTER);
});

test("inSeatOrder: rows by player id, so two equally fitting players seat the same way from any read (replay F10)", () => {
  const rows = [{ playerId: "p-9", slot: null }, { playerId: "p-10", slot: "BN" }, { playerId: "P-1", slot: null }];
  assert.deepEqual(inSeatOrder(rows).map((r) => r.playerId), ["P-1", "p-10", "p-9"], "code-unit order, not a collation");
  assert.deepEqual(rows.map((r) => r.playerId), ["p-9", "p-10", "P-1"], "the input is left as it was");
  const seat = (order: typeof rows) => assignSlots(inSeatOrder(order).map((r) => ({ id: r.playerId, positions: ["SP"] })), { P: 1 }).slotOf;
  assert.deepEqual(seat(rows), seat([...rows].reverse()));
  assert.equal(seat(rows)["P-1"], "P");
});

test("scoringStartersChanged (Grand Prize, Oct 27 2026): only a change in who scores counts", () => {
  const before = { a: "OF", b: "UTIL", c: "BN", d: "IR" };
  assert.equal(scoringStartersChanged(before, { ...before }), false, "same seats");
  assert.equal(scoringStartersChanged(before, { a: "UTIL", b: "OF", c: "BN", d: "IR" }), false, "two starters swap starting slots");
  assert.equal(scoringStartersChanged(before, { a: "OF", b: "BN", c: "UTIL", d: "IR" }), true, "a bench player in for a starter");
  assert.equal(scoringStartersChanged(before, { a: "OF", b: "UTIL", c: "IR", d: "BN" }), false, "bench and reserve moves score nobody new");
  assert.equal(scoringStartersChanged(before, { a: "OF", b: "IR", c: "BN", d: "BN" }), true, "a starter parked on the IL leaves the lineup");
  assert.equal(scoringStartersChanged(before, { a: "OF", c: "BN", d: "IR" }), true, "a starter gone from the seating");
  assert.equal(scoringStartersChanged({}, {}), false);
  const custom = [{ key: "X1" as const, label: "Flex", eligible: ["OF" as const], count: 1 }];
  assert.equal(scoringStartersChanged({ a: "BN" }, { a: "X1" }, custom), true, "a custom starting slot scores");
  assert.equal(scoringStartersChanged({ a: "BN" }, { a: "X1" }), false, "an unknown custom key does not");
});

test("matchSeats initial (Optimize Lineup, Nov 16 2026): a player keeps the instance he holds unless a later player needs it, and nobody seated is unseated", () => {
  const inst = ["OF", "UTIL"];
  const of = { positions: ["OF"] }, bat = { positions: ["1B"] };
  // Unseeded, fewest options first: the 1B takes UTIL, the outfielder OF.
  assert.deepEqual(matchSeats([of, bat], inst, []), [0, 1]);
  // The outfielder starts in UTIL; seating the 1B (who fits only UTIL) moves him to OF rather than leaving the 1B out.
  assert.deepEqual(matchSeats([of, bat], inst, [], { order: [0, 1], initial: [1, null] }), [0, 1]);
  // Two outfielders, one holding UTIL: he keeps it, the other takes OF.
  assert.deepEqual(matchSeats([of, of], inst, [], { order: [1, 0], initial: [1, null] }), [1, 0]);
  // An initial seat he does not fit is ignored.
  assert.deepEqual(matchSeats([bat], ["OF", "UTIL"], [], { initial: [0] }), [1]);
});
