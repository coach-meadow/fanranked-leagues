import { test } from "node:test";
import assert from "node:assert/strict";
import { capRoomText, capShort, categoryMove, fitChange, fitLine, fitNeedsText, lineupEnters, lineupLeaves, lineupLine, lineupUnchanged, salaryNote, salaryOf } from "./tradePageBlocks";
import { DEAL_METER_TITLE, dealBasisLabel, dealProjectedNote } from "./trades";

test("Roster Fit reads the starters after the deal, and what it fills and opens", () => {
  assert.equal(fitNeedsText({ needs: [], extras: [] }), "starters covered");
  assert.equal(fitNeedsText({ needs: ["C", "SS"], extras: ["OF"] }), "short at C, SS; extra OF");
  assert.equal(fitChange({ before: { needs: ["C", "SS"], extras: [] }, after: { needs: ["SS", "SP"], extras: [] } }), "fills C; opens SP");
  assert.equal(fitChange({ before: { needs: ["C"], extras: [] }, after: { needs: ["C"], extras: [] } }), "");
  assert.equal(fitLine({ franchiseId: "f1", before: { needs: ["C"], extras: [] }, after: { needs: [], extras: ["OF"] } }, "Rally Boys"), "Rally Boys: starters covered; extra OF (fills C)");
  assert.equal(fitLine({ franchiseId: "f1", before: { needs: [], extras: [] }, after: { needs: [], extras: [] } }, "Rally Boys"), "Rally Boys: starters covered");
});

test("the lineup block names who enters and leaves, or says nothing moves", () => {
  const soto = { playerId: "p4", name: "Juan Soto", slot: "OF" }, judge = { playerId: "p2", name: "Aaron Judge", slot: "OF" };
  const both = { franchiseId: "f1", enters: [soto], leaves: [judge] };
  assert.equal(lineupEnters(both), "Juan Soto starts at OF");
  assert.equal(lineupLeaves(both), "Aaron Judge leaves OF");
  assert.equal(lineupLine(both, "Rally Boys"), "Rally Boys: Juan Soto starts at OF; Aaron Judge leaves OF");
  assert.equal(lineupLine({ franchiseId: "f1", enters: [], leaves: [judge] }, "Rally Boys"), "Rally Boys: Aaron Judge leaves OF");
  assert.equal(lineupLine({ franchiseId: "f1", enters: [], leaves: [] }, "Rally Boys"), "Rally Boys: no change");
  assert.equal(lineupUnchanged([{ franchiseId: "f1", enters: [], leaves: [] }]), true);
  assert.equal(lineupUnchanged([both]), false);
});

test("a category place moves up when its rank gets smaller; an unranked side reads the same", () => {
  assert.equal(categoryMove({ before: { value: 10, rank: 3 }, after: { value: 12, rank: 2 } }), "up");
  assert.equal(categoryMove({ before: { value: 10, rank: 2 }, after: { value: 8, rank: 4 } }), "down");
  assert.equal(categoryMove({ before: { value: 10, rank: 2 }, after: { value: 10, rank: 2 } }), "same");
  assert.equal(categoryMove({ before: { value: null, rank: null }, after: { value: 3, rank: 1 } }), "same");
});

test("a team below zero room is over the cap", () => {
  assert.equal(capShort(-1), true);
  assert.equal(capShort(0), false);
});

test("the deal's basis reads as the meter labels it", () => {
  assert.equal(DEAL_METER_TITLE, "Players' Dollars");
  assert.equal(dealBasisLabel({ seasons: { earned: 2026, projected: 2027 } }, "earned"), "2026 $ Earned");
  assert.equal(dealBasisLabel({ seasons: { earned: 2026, projected: 2027 } }, "projected"), "2027 Projected $");
  assert.equal(dealBasisLabel({ seasons: { earned: 2026, projected: null } }, "projected"), "2026 $ Earned", "no projection: earned");
  assert.equal(dealProjectedNote(2027), "Frank's 2027 projection, priced with this league's scoring.");
});

test("salaryOf adds the salaries the players carry, null with none", () => {
  const p = (label: string, salary?: number, years?: string) => ({ kind: "player", label, contract: salary == null ? null : { salary, years } });
  assert.equal(salaryOf([p("Bryan Reynolds", 1, "Final Year"), p("Jonathan Aranda", 1, "Final Year"), { kind: "pick", label: "2027 Round 1" }]), 2);
  assert.equal(salaryOf([p("Bryan Reynolds")]), null);
  assert.equal(salaryOf([]), null);
});

test("salaryNote names who carries the salary and for how long", () => {
  const p = (label: string, years?: string) => ({ kind: "player", label, contract: { salary: 1, years } });
  assert.equal(salaryNote([p("Bryan Reynolds", "Final Year")]), "Reynolds, final year");
  assert.equal(salaryNote([p("Bryan Reynolds", "Final Year"), p("Jonathan Aranda", "Final Year")]), "Both final year");
  assert.equal(salaryNote([p("Bobby Witt Jr.", "3 Years Left"), p("Jonathan Aranda", "Final Year")]), "Witt Jr. and Aranda");
  assert.equal(salaryNote([p("Bryan Reynolds")]), "Reynolds");
  assert.equal(salaryNote([]), "No players");
});

test("capRoomText signs the room with a real minus", () => {
  assert.equal(capRoomText(-9), "−$9");
  assert.equal(capRoomText(31), "$31");
});
