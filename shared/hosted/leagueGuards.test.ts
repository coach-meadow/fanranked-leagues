/** Team Locks and Permissions' Undo: the save that puts a team back as it was before a switch. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { teamGuardUndo } from "./leagueGuards";

test("Undo of a lock puts the lock back as it stood: off again, or on with its old reason", () => {
  assert.deepEqual(teamGuardUndo({ locked: false, note: null, off: [] }, { kind: "lock", locked: true, note: "Dues not paid" }), { kind: "lock", locked: false, note: null });
  assert.deepEqual(teamGuardUndo({ locked: true, note: "Dues not paid", off: [] }, { kind: "lock", locked: false, note: null }), { kind: "lock", locked: true, note: "Dues not paid" });
  // A new reason saved on a locked team goes back to the reason it had.
  assert.deepEqual(teamGuardUndo({ locked: true, note: "Dues", off: [] }, { kind: "lock", locked: true, note: "Dues not paid by May 1" }), { kind: "lock", locked: true, note: "Dues" });
});

test("Undo of a permission puts back exactly the kinds that were off, in order", () => {
  assert.deepEqual(teamGuardUndo({ locked: false, note: null, off: [] }, { kind: "permissions", off: ["trades"] }), { kind: "permissions", off: [] });
  assert.deepEqual(teamGuardUndo({ locked: false, note: null, off: ["drops", "trades"] }, { kind: "permissions", off: ["trades"] }), { kind: "permissions", off: ["trades", "drops"] });
});
