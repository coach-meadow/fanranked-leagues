/** Commissioner Mode's pick owners: the changes being made, the grid with them, and the words. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeasonBoard } from "./pickBoard";
import { boardWithOwners, ownerChoices, parsePickOwnerChanges, pickOwnerLine, pickOwnersText, pickSheetTitle, withPickOwner, withoutPick } from "./pickOwners";

const pick = { season: 2027, round: 1, original: "a", owner: "a" };

test("a pick changed twice keeps its first owner, and giving it back drops the change", () => {
  let c = withPickOwner([], pick, "b");
  assert.deepEqual(c, [{ season: 2027, round: 1, original: "a", from: "a", to: "b" }]);
  c = withPickOwner(c, { ...pick, owner: "b" }, "c");
  assert.deepEqual(c, [{ season: 2027, round: 1, original: "a", from: "a", to: "c" }]);
  assert.deepEqual(withPickOwner(c, { ...pick, owner: "c" }, "a"), []);
  assert.deepEqual(withoutPick(c, pick), []);
});

test("the board shows the changes in the new owner's row, for its own season only", () => {
  const rows = ["a", "b"].map((id) => ({ season: 2027, round: 1, originalFranchiseId: id, currentFranchiseId: id }));
  const board = buildSeasonBoard(rows, 2027, ["a", "b"], "standings");
  const next = boardWithOwners(board, [{ season: 2027, round: 1, original: "a", from: "a", to: "b" }, { season: 2028, round: 1, original: "b", from: "b", to: "a" }]);
  assert.deepEqual(next.cells.map((c) => [c.label, c.ownerId, c.traded]), [["1.01", "b", true], ["1.02", "b", false]]);
  assert.equal(boardWithOwners(board, []), board);
});

test("a request is read whole or refused", () => {
  const ok = { season: 2027, round: 1, original: "a", from: "a", to: "b" };
  assert.deepEqual(parsePickOwnerChanges([ok]), [ok]);
  for (const bad of [null, [], [{}], [{ ...ok, to: "a" }], [ok, { ...ok, to: "c" }], [{ ...ok, round: 1.5 }], [null]]) assert.ok("error" in parsePickOwnerChanges(bad), JSON.stringify(bad));
});

test("words, and a long save counts what does not fit", () => {
  const name = (id: string) => ({ a: "Mud Hens", b: "Aces" })[id] ?? id;
  assert.equal(pickSheetTitle(pick, "1.01"), "2027 1st Round, 1.01");
  const line = pickOwnerLine({ season: 2027, round: 1, original: "a", from: "a", to: "b" }, name);
  assert.equal(line, "2027 1st (Mud Hens) from Mud Hens to Aces");
  assert.equal(pickOwnersText([line]), `The commissioner set who owns 1 draft pick: ${line}`);
  const long = pickOwnersText(Array(30).fill(line));
  assert.ok(long.length <= 480);
  assert.match(long, /^The commissioner set who owns 30 draft picks: .*; and \d+ more$/);
  assert.deepEqual(ownerChoices([{ id: "a", name: "Zed" }, { id: "b", name: "Bats" }, { id: "c", name: "Aces" }], "a").map((t) => t.id), ["a", "c", "b"]);
});
