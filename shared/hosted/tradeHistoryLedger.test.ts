import { test } from "node:test";
import assert from "node:assert/strict";
import { draftOrder, slotPick, resolveImportedPick, resolveLeaguePicks, applyPickOverride, isPickKey, type DraftRow, type PickMeta } from "./tradeHistoryLedger";

/** A draft from each round's owners in pick order; refs are "y:<round>-<slot>". */
const draft = (rounds: Record<number, string[]>, teams: number): DraftRow[] =>
  Object.entries(rounds).flatMap(([r, owners]) => owners.map((o, i): DraftRow => [Number(r), (Number(r) - 1) * teams + i + 1, o, `y:${r}-${i}`, `P${r}-${i}`]));

test("draftOrder: a straight draft whose round 1 holds traded picks reads its order from the clean rounds", () => {
  // Order A B C D. Round 1: C holds A's pick; round 2: D holds B's; rounds 3 and 4 are clean.
  const rows = draft({ 1: ["C", "B", "C", "D"], 2: ["A", "D", "C", "D"], 3: ["A", "B", "C", "D"], 4: ["A", "B", "C", "D"] }, 4);
  const o = draftOrder(rows)!;
  assert.deepEqual(o.order, ["A", "B", "C", "D"]);
  assert.equal(o.snake, false);
  assert.equal(o.numbered, true);
  // C held A's round 1 pick: A's slot is first, so pick 1 (the old round-1-only reading could not place it).
  assert.equal(resolveImportedPick(rows, 1, "A", "C", "x").ref, "y:1-0");
  assert.equal(resolveImportedPick(rows, 1, "A", "C", "x").note, null);
  // C's own round 1 pick is its slot, the third.
  assert.equal(resolveImportedPick(rows, 1, "C", "C", "x").ref, "y:1-2");
  assert.equal(resolveImportedPick(rows, 2, "B", "D", "x").ref, "y:2-1");
});

test("draftOrder: a snake draft with keeper rounds missing (no round 1 at all)", () => {
  // Order A B C; rounds 1 and 2 were keeper rounds. Round 3 runs A B C, round 4 C B A, round 5 has B holding C's.
  const rows = draft({ 3: ["A", "B", "C"], 4: ["C", "B", "A"], 5: ["A", "B", "B"] }, 3);
  const o = draftOrder(rows)!;
  assert.equal(o.snake, true);
  assert.deepEqual(o.order, ["A", "B", "C"]);
  assert.deepEqual(slotPick(rows, o, 4, "A")?.[3], "y:4-2");
  assert.equal(resolveImportedPick(rows, 5, "C", "B", "x").ref, "y:5-2");
  assert.equal(resolveImportedPick(rows, 5, "B", "B", "x").ref, "y:5-1");
  // No clean round at all: no order, and a holder with two picks falls back to a marked guess.
  const messy = draft({ 1: ["A", "A", "C"], 2: ["B", "B", "C"] }, 3);
  assert.equal(draftOrder(messy), null);
  assert.match(resolveImportedPick(messy, 1, "B", "A", "x").note ?? "", /could not place it/);
});

test("resolveLeaguePicks: pending, next-year reading, keeper rounds", () => {
  // 2018: B traded its own round 2 pick away (A used it), so B has none there.
  const d2018 = draft({ 1: ["A", "B", "C"], 2: ["A", "A", "C"], 3: ["A", "B", "C"] }, 3);
  // 2019: B used C's round 2 slot (the last one), so a "2018" pick B never used there was really 2019's.
  const d2019 = draft({ 1: ["A", "B", "C"], 2: ["A", "B", "B"] }, 3);
  const d2020 = draft({ 3: ["A", "B", "C"], 4: ["A", "B", "C"] }, 3);
  const holders = new Map<string, PickMeta>([
    ["2018|2|C", { holder: "B", year: 2018, round: 2, original: "C" }],
    ["2020|1|A", { holder: "B", year: 2020, round: 1, original: "A" }],
    ["2021|1|A", { holder: "C", year: 2021, round: 1, original: "A" }],
    ["2018|1|A", { holder: "A", year: 2018, round: 1, original: "A" }],
  ]);
  const out = resolveLeaguePicks(holders, { 2018: d2018, 2019: d2019, 2020: d2020 }, 2020, { 2019: "2019-03-01T00:00:00.000Z" });
  const next = out.get("2018|2|C")!;
  assert.equal(next.ref, "y:2-2");
  assert.equal(next.status, "guess");
  assert.equal(next.meta.readYear, 2019);
  assert.equal(next.at, "2019-03-01T00:00:00.000Z");
  assert.equal(out.get("2020|1|A")!.status, "missing");
  assert.match(out.get("2020|1|A")!.note ?? "", /keeper rounds/);
  assert.equal(out.get("2021|1|A")!.status, "pending");
  assert.equal(out.get("2018|1|A")!.status, "certain");
  // The next year's slot is not taken when that year's own pick of the same identity is traded too.
  const both = new Map(holders);
  both.set("2019|2|C", { holder: "B", year: 2019, round: 2, original: "C" });
  assert.equal(resolveLeaguePicks(both, { 2018: d2018, 2019: d2019 }, 2020, {}).get("2018|2|C")!.status, "missing");
});

test("applyPickOverride: a player or unused, confirmed, credited to the holder", () => {
  const base = { ref: "y:1", name: "Guess", owner: "B", at: "2019-03-01T00:00:00.000Z", inferred: true, note: "One of 2", status: "guess" as const };
  const byRef = applyPickOverride(base, { ref: "y:9", name: "Nine", by: "u", at: "t" }, "C", null, (id) => `p:${id}`);
  assert.deepEqual(byRef, { ref: "y:9", name: "Nine", owner: "C", at: "2019-03-01T00:00:00.000Z", inferred: false, note: null, status: "confirmed" });
  assert.equal(applyPickOverride(base, { playerId: "abc", name: "Abc", by: "u", at: "t" }, "C", null, (id) => `p:${id}`).ref, "p:abc");
  const unused = applyPickOverride({ ...base, ref: null, at: null }, { unused: true, name: null, by: "u", at: "t" }, "C", "2019-02-01T00:00:00.000Z", (id) => id);
  assert.equal(unused.ref, null);
  assert.equal(unused.status, "confirmed");
  assert.equal(unused.at, "2019-02-01T00:00:00.000Z");
  assert.ok(isPickKey("2018|4|yh:328.l.61622.t.9") && isPickKey("2019|12|n:west la") && isPickKey("2e0f1a2b-1111-4222-8333-444455556666"));
  assert.ok(!isPickKey("2018|4|a|b") && !isPickKey("x"));
});
