import { test } from "node:test";
import assert from "node:assert/strict";
import { newPickCondition, validateCondition, conditionLimits, conditionTeams, CONDITION_KINDS, CONDITION_OPTIONS, CONDITION_ROUNDS, CONDITION_TERMS } from "./pickConditions";

test("a new condition opens on one set of terms for each kind, from the trade table's menu or its + Condition button (X08)", () => {
  const at = { teams: 12, round: 3 };
  assert.deepEqual(newPickCondition("finish", at), { kind: "finish", place: 6, toRound: 2 });
  assert.deepEqual(newPickCondition("protect", at), { kind: "protect", place: 6, toRound: 2, top: 3 });
  assert.deepEqual(newPickCondition("usage", at), { kind: "usage", place: 6, toRound: 2, games: 20 });
  // An odd league rounds the bottom half up; a first-round pick has no better round to become.
  assert.deepEqual(newPickCondition("finish", { teams: 9, round: 1 }), { kind: "finish", place: 5, toRound: 1 });
  // The opening terms pass the shape check (usage still needs the manager to name the player).
  const ctx = { ...at, rounds: 23, allowed: [...CONDITION_KINDS] };
  assert.equal(validateCondition(newPickCondition("finish", at), ctx), null);
  assert.equal(validateCondition(newPickCondition("protect", at), ctx), null);
  assert.equal(validateCondition({ ...newPickCondition("usage", at), playerId: "p1", franchiseId: "f1" }, ctx), null);
});

test("an open condition's line on the Draft Picks card (moved from PicksBoard.tsx)", async () => {
  const { pendingConditionLine, pendingConditionRest } = await import("./pickConditions");
  const { pickValueTotals, pickValueTotalLabel } = await import("./pickBoard");
  const names = (id: string) => (id === "a" ? "Northside" : "Bob's Team");
  const item = { pick: "2027 1st", originalFranchiseId: "a", holderFranchiseId: "b", text: "top-3 protected" };
  assert.equal(pendingConditionRest(item, names), " from Northside, held by Bob's Team: top-3 protected");
  assert.equal(pendingConditionLine(item, names), "2027 1st from Northside, held by Bob's Team: top-3 protected");
  const totals = pickValueTotals([{ season: 2027, currentFranchiseId: "a", value: 10.1 }, { season: 2027, currentFranchiseId: "a", value: 5.03 }, { season: 2028, currentFranchiseId: "a", value: 9 }, { season: 2027, currentFranchiseId: "b", value: null }], 2027);
  assert.deepEqual([...totals.entries()], [["a", 15.1], ["b", 0]]);
  assert.equal(pickValueTotalLabel(15.1), "15.1 value");
});

test("the condition editor's terms and their bounds are the shape check's, one copy for the website and the app", () => {
  assert.equal(conditionTeams(null), 12);
  assert.equal(conditionTeams(1), 2);
  assert.equal(conditionTeams(10), 10);
  assert.deepEqual(conditionLimits(10), { place: { min: 1, max: 10 }, toRound: { min: 1, max: CONDITION_ROUNDS }, top: { min: 1, max: 10 }, games: { min: 1, max: 162 }, innings: { min: 1, max: 300 } });
  assert.deepEqual(CONDITION_TERMS, { finish: ["place", "toRound"], protect: ["top"], usage: ["games", "toRound"] });
  assert.deepEqual(Object.keys(CONDITION_OPTIONS), ["finish", "protect", "usage"]);
  const ctx = { teams: 10, round: 3, rounds: CONDITION_ROUNDS, allowed: [...CONDITION_KINDS] };
  assert.equal(validateCondition({ kind: "finish", place: 11, toRound: 2 }, ctx), "finish place must be 1 to 10");
  assert.equal(validateCondition({ kind: "protect", top: 0 }, ctx), "protected top must be 1 to 10");
  assert.equal(validateCondition({ kind: "usage", playerId: "p1", franchiseId: "f1", games: 163, toRound: 2 }, ctx), "usage needs games (1 to 162) or innings (1 to 300)");
  assert.equal(validateCondition({ kind: "usage", playerId: "p1", franchiseId: "f1", innings: 300, toRound: 2 }, ctx), null);
});
