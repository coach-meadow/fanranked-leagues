/**
 * Salary sources on the keeper engine's team cap: the auction bid, the Salary by Draft Round table,
 * a pickup's FAAB bid times the ratio (at least $1) or a flat pickup salary, and Player Values surplus.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedCapConfig } from "./contracts";
import { costForDraftPick, costForPickup, validateCostSettings, faabRatioOf, pickupRuleOf, pickupSalary, pickupSignsLine } from "./salaryCost";

const league = (source: any = {}) => ({ keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 200 }, salarySource: source } });

test("costForDraftPick: the auction bid in an auction draft, the round table, then the default scale", () => {
  const s = league({ roundTable: { 1: 40, 2: 30 } });
  const cap = hostedCapConfig(s)!;
  assert.deepEqual(costForDraftPick(s, cap, { round: 2, slotInRound: 3, teamCount: 12 }), { salary: 30, years: 1, contractType: "standard", source: "draft" });
  // Round 5 is not in the league's table: the default scale for a $200 cap.
  assert.equal(costForDraftPick(s, cap, { round: 5, slotInRound: 1, teamCount: 12 }).salary, 18);
  // An auction lot's bid is written by the draft fill directly (rosterEngine), not through the round table.
  assert.equal(costForDraftPick(s, cap, { round: 1, slotInRound: 1, teamCount: 12, bid: 47 }).salary, 40);
});

test("costForPickup: the FAAB bid times the ratio, at least $1; a flat pickup salary; surplus; validation", () => {
  const faab = league({ pickup: "faab", faabRatio: 0.5 });
  assert.equal(faabRatioOf(faab), 0.5);
  assert.deepEqual(costForPickup(faab, hostedCapConfig(faab)!, 21), { salary: 11, years: 1, contractType: "standard", source: "faab" });
  assert.equal(costForPickup(faab, hostedCapConfig(faab)!, 0).salary, 1, "a zero bid still signs for $1");
  assert.equal(costForPickup(faab, hostedCapConfig(faab)!, null).salary, 1);
  const flat = league({ pickup: "flat", pickupSalary: 3 });
  assert.equal(costForPickup(flat, hostedCapConfig(flat)!, 17).salary, 3);
  assert.equal(costForPickup(flat, hostedCapConfig(flat)!, null).salary, 3);
  assert.equal(validateCostSettings({ roundTable: { 1: 40, 2: -1 } }), "cap.roundTable salary for round 2 must be >= 0");
  assert.equal(validateCostSettings({ faabRatio: 0 }), "cap.faabRatio must be more than 0 and at most 100");
});

test("the add and claim confirms print the salary the move signs for: the bid times the ratio, the same as the waiver run", () => {
  const s = league({ pickup: "faab", faabRatio: 0.5 });
  const cap = hostedCapConfig(s)!;
  const rule = pickupRuleOf(s, cap);
  assert.deepEqual(rule, { unit: "$", byBid: true, ratio: 0.5, flat: 1, decimals: 0 });
  // A $9 bid at half signs for $5 (4.5 rounds up), never the old "$1 or the winning bid".
  assert.equal(pickupSignsLine(rule, 9), "Signs at $5 under the league's cap rules.");
  for (const bid of [0, 1, 9, 40, null]) assert.equal(pickupSalary(rule, bid).salary, costForPickup(s, cap, bid).salary, `bid ${bid}`);
  assert.equal(pickupSignsLine(rule, null), "Signs at $1 under the league's cap rules.", "a free agent add with no bid");
  // A flat pickup salary ignores the bid.
  const flat = league({ pickup: "flat", pickupSalary: 3 });
  const flatRule = pickupRuleOf(flat, hostedCapConfig(flat)!);
  assert.equal(pickupSignsLine(flatRule, 25), "Signs at $3 under the league's cap rules.");
  // Winning Bid Pays $1 More Than the Next Bid: a salary the bid prices is the most he signs for; a flat one is not.
  assert.equal(pickupSignsLine(rule, 9, true), "Signs at up to $5 under the league's cap rules.");
  assert.equal(pickupSignsLine(flatRule, 25, true), "Signs at $3 under the league's cap rules.");
  assert.equal(pickupSignsLine(rule, null, true), "Signs at $1 under the league's cap rules.", "an add with no bid has no price to lower");
  assert.equal(costForPickup(flat, hostedCapConfig(flat)!, 25).salary, 3);
});
