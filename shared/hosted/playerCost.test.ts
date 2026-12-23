/**
 * What a team's player lists show for each player: which cost a league shows (playerCostKind), the
 * words for one player (playerCostView), and a team's cap line (contracts.capRoomLine).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { playerCostKind, playerCostView, PLAYER_COST_HEAD } from "./keeperCost";
import { capRoomLine } from "./contracts";

const CAP = { enabled: true, amount: 260 };

test("playerCostKind: a salary wherever keepers cost one, a pick only with a keeper count, nothing in a free league", () => {
  const lg = (leagueType: string, keepers: any) => ({ kind: "dynasty", leagueType, settings: { keepers } });
  assert.equal(playerCostKind(lg("keeper", { count: 3, costType: "salary", salaryCap: CAP })), "salary", "a keeper count with a cap");
  assert.equal(playerCostKind(lg("keeper", { count: 3, costType: "salary" })), "salary", "a keeper count, last price paid");
  assert.equal(playerCostKind(lg("dynasty", { count: 0, costType: "salary", salaryCap: CAP })), "salary", "a dynasty league's release deadline");
  assert.equal(playerCostKind(lg("redraft", { count: 0, costType: "salary", salaryCap: CAP })), "salary", "a salary cap league with no keeper count");
  assert.equal(playerCostKind(lg("redraft", { count: 0, costType: "salary" })), null, "a salary with no cut and no cap is never charged");
  assert.equal(playerCostKind(lg("keeper", { count: 3, costType: "pick", cost: { model: "draft_round" } })), "pick");
  assert.equal(playerCostKind(lg("keeper", { count: 0, costType: "pick", cost: { model: "draft_round" } })), null, "a pick cost needs a keeper count");
  assert.equal(playerCostKind(lg("keeper", { count: 3, costType: "none" })), null);
  assert.equal(playerCostKind({ kind: "playoff_draft", leagueType: null, settings: {} }), null);
  assert.deepEqual(PLAYER_COST_HEAD, { salary: "Salary", pick: "Keeper Cost" });
});

test("playerCostView: the salary this season and the price kept, or the keeper round; nothing without one", () => {
  const none = { kind: "none" as const };
  assert.deepEqual(playerCostView("salary", { salary: 52, price: 57.2, kept: 1, cost: none }), { kind: "salary", cell: "$52", label: "Salary $52", line: "Salary $52 · Kept 1 Season", keep: "$57.20" });
  assert.deepEqual(playerCostView("salary", { salary: 1250, price: null, kept: 0, cost: none }), { kind: "salary", cell: "$1,250", label: "Salary $1,250", line: "Salary $1250", keep: "$1,250" }, "no keeper price: keeping costs his salary");
  assert.equal(playerCostView("salary", { salary: null, price: null, kept: 0, cost: none }), null, "no salary on the books");
  const rd = { kind: "round" as const, round: 14, plusNext: false };
  assert.deepEqual(playerCostView("pick", { salary: null, price: null, kept: 2, cost: rd }), { kind: "pick", cell: "Rd 14", label: "Keeper Cost Rd 14", line: "Keeper Cost Rd 14 · Kept 2 Seasons", keep: "Rd 14" });
  assert.equal(playerCostView("pick", { salary: null, price: null, kept: 0, cost: { kind: "not_keepable", reason: "x" } })?.cell, "Not keepable");
  assert.equal(playerCostView("pick", { salary: null, price: null, kept: 0, cost: { kind: "slot" } }), null, "a slot cost is decided at the cut");
  assert.equal(playerCostView("pick", { salary: null, price: null, kept: 0, cost: none }), null);
});

test("capRoomLine: used of what the team may carry, and the room or how far over", () => {
  assert.equal(capRoomLine({ used: 205, room: 55, capUnit: "$" }), "Used $205 of $260 · $55 Room");
  assert.equal(capRoomLine({ used: 270, room: -10, capUnit: "$" }), "Used $270 of $260 · $10 Over");
  assert.equal(capRoomLine({ used: 100.5, room: 159.5, capUnit: "$" }), "Used $100.50 of $260 · $159.50 Room");
});
