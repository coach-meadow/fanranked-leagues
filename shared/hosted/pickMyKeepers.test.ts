import { test } from "node:test";
import assert from "node:assert/strict";
import { moneyLabelValue, pickedSalary, sortKeeperRows } from "./pickMyKeepers";

const row = (playerId: string, name: string, now: string, cost: string, surplus: string, minors = false) => ({ playerId, name, now, earned: "-", cost, value: "$10.0", surplus, minors });
const rows = [row("a", "Zed", "$6", "$8", "+$33.5"), row("b", "Abe", "$48", "$53", "-$19.6"), row("c", "Moe", "$1,204", "Not Keepable", "-")];

test("a money label reads back as its number, words read as none", () => {
  assert.deepEqual(["$1,204", "-$3.5", "+$19.0", "Not Keepable", "Round 5", "-", null].map(moneyLabelValue), [1204, -3.5, 19, null, null, null, null]);
});

test("picked salary adds the keeper costs of the picked players only", () => {
  const settings = { keepers: { count: 8, costType: "salary" }, salaryCap: { enabled: true, amount: 260 } };
  assert.equal(pickedSalary(rows, new Set(["a", "b"]), settings), 61);
  assert.equal(pickedSalary(rows, new Set(["a", "c"]), settings), 8, "a player with no price adds nothing");
  assert.equal(pickedSalary(rows, new Set(), settings), 0);
});

test("rows sort by money, by name and by keeper round, a blank last either way", () => {
  const ids = (r: { playerId: string }[]) => r.map((x) => x.playerId).join("");
  assert.equal(ids(sortKeeperRows(rows, "surplus")), "abc");
  assert.equal(ids(sortKeeperRows(rows, "surplus", true)), "bac");
  assert.equal(ids(sortKeeperRows(rows, "name")), "bca");
  assert.equal(ids(sortKeeperRows([row("x", "X", "$1", "Round 2", "-"), row("y", "Y", "$1", "Round 12", "-")], "cost")), "yx");
});
