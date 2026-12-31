import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeasonBoard, hostOrderOf, orderNote, pickCardOrder, pickValueOf, pickIsKept, pickNumber, picksHeld, withOrderFrom, type SeasonBoard } from "./pickBoard";

test("pickCardOrder: the viewer's team first, then draft position, then name", () => {
  const frs = [{ id: "a", name: "Zed", draftPosition: 2 }, { id: "b", name: "Bee", draftPosition: 1 }, { id: "c", name: "Cee", draftPosition: null }, { id: "d", name: "Dee", draftPosition: 3 }];
  assert.deepEqual(pickCardOrder(frs, "d").map((f) => f.id), ["d", "b", "a", "c"]);
  assert.deepEqual(pickCardOrder(frs, null).map((f) => f.id), ["b", "a", "d", "c"]);
});

test("pickValueOf: the pick of that season and round first owned by the team, or null", () => {
  const picks = [{ season: 2027, round: 1, originalFranchiseId: "a", value: 21.6 }, { season: 2027, round: 2, originalFranchiseId: "a", value: null }, { season: 2028, round: 1, originalFranchiseId: "a", value: 9 }];
  assert.equal(pickValueOf(picks, 2027, 1, "a"), 21.6);
  assert.equal(pickValueOf(picks, 2027, 2, "a"), null);
  assert.equal(pickValueOf(picks, 2028, 1, "a"), 9);
  assert.equal(pickValueOf(picks, 2027, 3, "a"), null);
});

test("pickNumber counts picks round by round; pickIsKept matches round and original team", () => {
  assert.equal(pickNumber({ round: 1, slot: 3 }, 10), 3);
  assert.equal(pickNumber({ round: 2, slot: 5 }, 10), 15);
  const marks = [{ round: 2, originalId: "f2" }];
  assert.equal(pickIsKept(marks, { round: 2, originalId: "f2" }), true);
  assert.equal(pickIsKept(marks, { round: 2, originalId: "f3" }), false);
  assert.equal(pickIsKept(marks, { round: 3, originalId: "f2" }), false);
  assert.equal(pickIsKept([], { round: 2, originalId: "f2" }), false);
});

// PH7, DR10, DS13: the order an import brought from the league's old host is not "set by the commissioner".
test("hostOrderOf: the host's order stands while the set order equals the teams by draft position", () => {
  const settings = { importedFrom: { provider: "fantrax" }, fantraxOpenDraft: { season: 2027, kind: "snake", rounds: 28, picks: 336, traded: 0 } };
  const teams = [{ id: "c", draftPosition: 3 }, { id: "a", draftPosition: 1 }, { id: "b", draftPosition: 2 }];
  assert.equal(hostOrderOf(settings, 2027, ["a", "b", "c"], teams), "Fantrax");
  assert.equal(hostOrderOf(settings, 2027, ["b", "a", "c"], teams), null, "a shuffle, a lottery or a hand order moved it");
  assert.equal(hostOrderOf(settings, 2028, ["a", "b", "c"], teams), null, "the host sent this season's order only");
  assert.equal(hostOrderOf({ fantraxOpenDraft: settings.fantraxOpenDraft }, 2027, ["a", "b", "c"], teams), null, "not an imported league");
  assert.equal(hostOrderOf({ importedFrom: settings.importedFrom }, 2027, ["a", "b", "c"], teams), null, "the import brought no coming draft");
  assert.equal(hostOrderOf(settings, 2027, ["a", "b"], teams), null);
  assert.equal(hostOrderOf(settings, 2027, null, teams), null);
  assert.equal(hostOrderOf(settings, 2027, ["a", "b", "c"], [{ id: "a", draftPosition: 1 }, { id: "b", draftPosition: null }, { id: "c", draftPosition: 3 }]), null);
});

test("orderNote: a set order that came over from the host says so; one set here is the commissioner's", () => {
  const settings = { importedFrom: { provider: "fantrax" }, fantraxOpenDraft: { season: 2027 } };
  const teams = [{ id: "a", draftPosition: 1 }, { id: "b", draftPosition: 2 }];
  const board = (season: number, order: string[], orderSource: SeasonBoard["orderSource"]): SeasonBoard => ({ season, rounds: 1, order, orderSource, cells: [], counts: {} });
  const host = withOrderFrom(board(2027, ["a", "b"], "set"), settings, teams);
  assert.equal(host.orderFrom, "Fantrax");
  assert.equal(orderNote(host.orderSource, "worst_first", host.orderFrom), "Draft order brought over from Fantrax.");
  const moved = withOrderFrom(board(2027, ["b", "a"], "set"), settings, teams);
  assert.equal(moved.orderFrom, undefined);
  assert.equal(orderNote(moved.orderSource, "worst_first", moved.orderFrom), "Draft order set by the commissioner.");
  // Next season's board is projected, never the host's.
  assert.equal(withOrderFrom(board(2028, ["a", "b"], "standings"), settings, teams).orderFrom, undefined);
  assert.equal(orderNote("standings", "worst_first", "Fantrax"), "Order not set yet: worst record picks first.");
  assert.equal(orderNote("set", null), "Draft order set by the commissioner.");
});

test("picksHeld: a row per team in pick order, each round's picks earliest first, teams outside the order last", () => {
  const cell = (round: number, slot: number, ownerId: string, originalId: string) => ({ round, slot, label: `${round}.0${slot}`, ownerId, originalId, traded: ownerId !== originalId, used: false });
  const board: SeasonBoard = { season: 2027, rounds: 2, order: ["b", "a"], orderSource: "standings", cells: [cell(1, 2, "b", "a"), cell(1, 1, "b", "b"), cell(2, 1, "b", "b"), cell(2, 2, "a", "a")], counts: {} };
  const rows = picksHeld(board, ["a", "b", "c"], 2);
  assert.deepEqual(rows.map((r) => r.franchiseId), ["b", "a", "c"]);
  assert.deepEqual(rows.map((r) => r.rounds.map((x) => x.map((c) => c.label))), [[["1.01", "1.02"], ["2.01"]], [[], ["2.02"]], [[], []]]);
});

// Dec 31 2026: picks a draft had used opened in Commissioner Mode, and Save refused them.
test("buildSeasonBoard: a used pick reads as used from a table row and from the picks list", () => {
  const pick = (over: object) => ({ season: 2027, round: 1, originalFranchiseId: "a", currentFranchiseId: "a", slotNo: 1, ...over });
  const used = (over: object) => buildSeasonBoard([pick(over)], 2027, ["a"], "set").cells[0].used;
  assert.deepEqual([used({ used: true }), used({ used: false }), used({ usedByDraftId: "d1" }), used({ usedByDraftId: null })], [true, false, true, false]);
});
