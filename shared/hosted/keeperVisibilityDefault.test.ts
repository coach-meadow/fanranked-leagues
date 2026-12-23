/**
 * Keepers Shown: every keeper league that never chose reads Hidden; a saved Public or Hidden is kept.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_KEEPER_VISIBILITY, resolveKeeperSettings } from "./keeperCost";
import { keepersView } from "./keeperSections";

test("a keeper league with no saved choice reads Hidden, on the settings screen too", () => {
  assert.equal(DEFAULT_KEEPER_VISIBILITY, "hidden");
  const mp = { keepers: { min: 0, count: 3, prospectSpots: 0, late: "keep_top" } };
  assert.equal(resolveKeeperSettings(mp).visibility, "hidden");
  assert.equal(keepersView("keeper", mp.keepers).rules.visibility, "hidden");
  assert.equal(resolveKeeperSettings({}).visibility, "hidden", "a league made on Fantasy Baseball Leagues too");
});

test("a saved choice is kept either way", () => {
  assert.equal(resolveKeeperSettings({ keepers: { count: 3, visibility: "public" } }).visibility, "public");
  assert.equal(resolveKeeperSettings({ keepers: { count: 3, visibility: "hidden" } }).visibility, "hidden");
  assert.equal(resolveKeeperSettings({ keepers: { count: 3, visibility: "nonsense" } }).visibility, "hidden");
});
