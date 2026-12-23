import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultTurnedOff, pickDefaultBoard, unpinnedModes, listedDefaultOff } from "./userBoards";

const b = (id: string, mode: string, createdAt: string, updatedAt: string, isDefault = false, defaultOff = false) => ({ id, mode, createdAt, updatedAt, isDefault, defaultOff });

test("default board: the marked one, else the most recently edited (what features read before defaults)", () => {
  const boards = [b("new", "dynasty", "2026-07-20", "2026-07-21"), b("old", "dynasty", "2026-07-12", "2026-09-01"), b("red", "season_long", "2026-08-01", "2026-08-01")];
  assert.equal(pickDefaultBoard(boards, "dynasty")?.id, "old");
  assert.equal(pickDefaultBoard(boards, "season_long")?.id, "red");
  assert.equal(pickDefaultBoard(boards, "prospects"), null);
  assert.equal(pickDefaultBoard([...boards, b("pick", "dynasty", "2026-09-05", "2026-09-05", true)], "dynasty")?.id, "pick");
  // Two marked (a race): the oldest marked board, so a later edit never flips it.
  const twoMarked = [b("m1", "dynasty", "2026-07-01", "2026-07-01", true), b("m2", "dynasty", "2026-08-01", "2026-10-01", true)];
  assert.equal(pickDefaultBoard(twoMarked, "dynasty")?.id, "m1");
  assert.deepEqual(unpinnedModes([...boards, b("pick", "dynasty", "2026-09-05", "2026-09-05", true)]), ["season_long"]);
});

test("a default turned off: no board for the mode, nothing pinned, and picking one turns it back on", () => {
  const off = [b("d1", "dynasty", "2026-07-12", "2026-09-01", false, true), b("d2", "dynasty", "2026-07-20", "2026-10-01", false, true), b("red", "season_long", "2026-08-01", "2026-08-01")];
  assert.equal(defaultTurnedOff(off, "dynasty"), true);
  assert.equal(pickDefaultBoard(off, "dynasty"), null);
  // The other modes are untouched: redraft still falls back and is still pinned.
  assert.equal(defaultTurnedOff(off, "season_long"), false);
  assert.equal(pickDefaultBoard(off, "season_long")?.id, "red");
  assert.deepEqual(unpinnedModes(off), ["season_long"]);
  // A board made later carries no tag yet: the mode stays off while any board of it does.
  const withNew = [...off, b("d3", "dynasty", "2026-11-13", "2026-11-13")];
  assert.equal(pickDefaultBoard(withNew, "dynasty"), null);
  assert.deepEqual(unpinnedModes(withNew), ["season_long"]);
  // A marked board wins over a stale off tag.
  const backOn = [...off, b("d4", "dynasty", "2026-11-13", "2026-11-13", true, true)];
  assert.equal(defaultTurnedOff(backOn, "dynasty"), false);
  assert.equal(pickDefaultBoard(backOn, "dynasty")?.id, "d4");
  assert.equal(defaultTurnedOff([], "dynasty"), false);
});

test("a board list reads as turned off when the mode has boards and no default", () => {
  const list = [{ mode: "dynasty", isDefault: false }, { mode: "dynasty", isDefault: false }, { mode: "season_long", isDefault: true }];
  assert.equal(listedDefaultOff(list, "dynasty"), true);
  assert.equal(listedDefaultOff(list, "season_long"), false);
  assert.equal(listedDefaultOff(list, "prospects"), false); // no board yet is not "off"
});
