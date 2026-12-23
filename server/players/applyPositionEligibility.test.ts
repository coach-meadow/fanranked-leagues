import { test } from "node:test";
import assert from "node:assert/strict";
import { diffPositionUpdates, SKIP_BASES } from "./applyPositionEligibility";

const current = [
  { id: "schwarber", name: "Kyle Schwarber", positions: ["OF", "DH"] },
  { id: "witt", name: "Bobby Witt Jr.", positions: ["SS"] },
  { id: "closer", name: "A Closer", positions: ["SP"] },
  { id: "dsl", name: "DSL Teen", positions: ["SS"] },
  { id: "legacy", name: "Legacy Arm", positions: ["P"] },
  { id: "order", name: "Order Only", positions: ["SS", "2B"] },
];

test("diffPositionUpdates: writes the standard list, primary first", () => {
  const changes = diffPositionUpdates(current, [
    { playerId: "schwarber", positions: ["DH"], basis: "games" },
    { playerId: "closer", positions: ["RP"], basis: "games" },
    { playerId: "legacy", positions: ["RP"], basis: "fallback_mlb_primary" },
  ]);
  assert.deepEqual(changes.map((c) => [c.playerId, c.oldPositions, c.newPositions, c.basis]), [
    ["schwarber", ["OF", "DH"], ["DH"], "games"],
    ["closer", ["SP"], ["RP"], "games"],
    ["legacy", ["P"], ["RP"], "fallback_mlb_primary"],
  ]);
  assert.equal(changes[0].name, "Kyle Schwarber");
});

test("diffPositionUpdates: skips unchanged, fallback_manual / none, empty lists and unknown players", () => {
  assert.ok(SKIP_BASES.has("fallback_manual") && SKIP_BASES.has("none"));
  const changes = diffPositionUpdates(current, [
    { playerId: "witt", positions: ["SS"], basis: "games" },
    { playerId: "dsl", positions: ["2B"], basis: "fallback_manual" },
    { playerId: "dsl", positions: [], basis: "none" },
    { playerId: "schwarber", positions: [], basis: "games" },
    { playerId: "retired-guy", positions: ["C"], basis: "games" },
  ]);
  assert.deepEqual(changes, []);
});

test("diffPositionUpdates: a new primary (order change) is a change; override rows apply like any row", () => {
  const changes = diffPositionUpdates(current, [
    { playerId: "order", positions: ["2B", "SS"], basis: "games" },
    { playerId: "witt", positions: ["SS", "3B"], basis: "override" },
  ]);
  assert.deepEqual(changes.map((c) => c.playerId), ["order", "witt"]);
});

test("diffPositionUpdates: a locked player is never touched, even by a stale games row", () => {
  const changes = diffPositionUpdates(current, [
    { playerId: "schwarber", positions: ["DH"], basis: "games" },
    { playerId: "closer", positions: ["RP"], basis: "games" },
  ], new Set(["schwarber"]));
  assert.deepEqual(changes.map((c) => c.playerId), ["closer"]);
});
