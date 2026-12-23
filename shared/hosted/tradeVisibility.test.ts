import { test } from "node:test";
import assert from "node:assert/strict";
import { tradeIsPublic, tradeVisibleTo } from "./trades";
import { txStatusLabel } from "./transactions";

const payload = { assets: [{ kind: "player", from: "B", to: "C", playerId: "p1" }, { kind: "pick", from: "C", to: "B", pickId: "k1" }] };

test("an offer is private to its teams and the commissioner until every team accepts (T14)", () => {
  for (const status of ["offered", "declined", "countered", "withdrawn", "expired", "closed", "taken"]) {
    assert.equal(tradeIsPublic({ status, payload }), false, status);
    assert.equal(tradeVisibleTo({ status, payload }, { franchiseIds: ["A"], isCommissioner: false }), false, status);
    assert.equal(tradeVisibleTo({ status, payload }, { franchiseIds: ["B"], isCommissioner: false }), true, status);
    assert.equal(tradeVisibleTo({ status, payload }, { franchiseIds: [], isCommissioner: true }), true, status);
  }
  for (const status of ["accepted", "executed", "vetoed", "reversed"]) assert.equal(tradeVisibleTo({ status, payload }, { franchiseIds: ["A"], isCommissioner: false }), true, status);
  // An accepted trade that could not go through was public while under review and stays so.
  assert.equal(tradeIsPublic({ status: "expired", payload: { ...payload, closedBy: "blocked" } }), true);
});

test("a closed trade's ledger row says how it closed", () => {
  assert.equal(txStatusLabel("trade", "rejected", "countered"), "Countered");
  assert.equal(txStatusLabel("trade", "rejected", "withdrawn"), "Withdrawn");
  assert.equal(txStatusLabel("trade", "rejected", "declined"), "Declined");
  assert.equal(txStatusLabel("trade", "rejected", "vetoed by league vote (4 vetoes)"), "Vetoed");
  assert.equal(txStatusLabel("waiver", "rejected", "outbid"), "Rejected");
  assert.equal(txStatusLabel("trade", "review"), "Under review");
});
