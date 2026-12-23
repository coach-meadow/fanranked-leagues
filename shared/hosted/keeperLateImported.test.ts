/**
 * A team that misses the keeper deadline: a league brought over
 * from another host starts on Keep the Best Players by Value, saved as the import writes the league, so every screen
 * and the cut read the same stored rule. A league made on Fantasy Baseball Leagues keeps Keep Nobody, and a saved rule is never moved.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPORTED_LATE_POLICY, LATE_LABELS, resolveKeeperSettings, withImportedKeeperDefaults } from "./keeperCost";
import { keepersView } from "./keeperSections";

test("an imported keeper or dynasty league saves Keep the Best Players by Value, beside the keepers it brought", () => {
  assert.equal(IMPORTED_LATE_POLICY, "keep_top");
  assert.equal(LATE_LABELS[IMPORTED_LATE_POLICY], "Keep the best players by value");
  const keeper = withImportedKeeperDefaults({ scoring: { format: "points" }, keepers: { min: 0, count: 3, prospectSpots: 0 } }, "keeper");
  assert.deepEqual(keeper.keepers, { min: 0, count: 3, prospectSpots: 0, late: "keep_top" });
  assert.deepEqual(keeper.scoring, { format: "points" }, "the rest of the settings stay as they were");
  assert.equal(resolveKeeperSettings(keeper).late, "keep_top");
  // League Settings > Keepers and the setup step read settings.keepers alone (keepersView): the same rule.
  assert.equal(keepersView("keeper", keeper.keepers).rules.late, "keep_top");
  // A league whose host sent no keeper section still gets the rule, for when its count arrives.
  assert.deepEqual(withImportedKeeperDefaults({ scoring: { format: "points" } }, "dynasty").keepers, { late: "keep_top" });
});

test("a rule already in the settings is kept; a redraft league gets no keeper section", () => {
  for (const late of ["keep_none", "keep_last", "keep_top"] as const) {
    const s = { keepers: { count: 3, late } };
    assert.equal(withImportedKeeperDefaults(s, "keeper"), s, `${late} stays as it is`);
    assert.equal(resolveKeeperSettings(withImportedKeeperDefaults(s, "keeper")).late, late);
  }
  // A value the engine does not know is not a saved rule: it is replaced, as the resolver would not read it either.
  assert.equal(withImportedKeeperDefaults({ keepers: { count: 3, late: "nonsense" } }, "keeper").keepers.late, "keep_top");
  const redraft = { scoring: { format: "roto_5x5" } };
  assert.equal(withImportedKeeperDefaults(redraft, "redraft"), redraft);
  assert.equal(withImportedKeeperDefaults(redraft, null), redraft);
});

test("a league made on Fantasy Baseball Leagues keeps Keep Nobody when nothing is saved", () => {
  assert.equal(resolveKeeperSettings({ keepers: { count: 3 } }).late, "keep_none");
  assert.equal(resolveKeeperSettings({}).late, "keep_none");
  // An imported league from before Dec 5 2026 with no rule saved reads what it always read: the rule is the stored one.
  assert.equal(resolveKeeperSettings({ keepers: { count: 3 }, importedFrom: { provider: "fantrax" } }).late, "keep_none");
});
