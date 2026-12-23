/** A league's pickup rule and its words (shared/hosted/salaryCost.ts), which the app's claim sheet prints. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leaguePickupRule, pickupRuleText, pickupSalary } from "./salaryCost";

const league = (source: any = {}) => ({ keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 200 }, salarySource: source } });

test("leaguePickupRule: the rule in a team cap league, null without a cap", () => {
  assert.deepEqual(leaguePickupRule(league({ pickup: "faab", faabRatio: 0.5 })), { unit: "$", byBid: true, ratio: 0.5, flat: 1, decimals: 0 });
  assert.equal(leaguePickupRule({}), null);
});

test("pickupRuleText: the rule pickupSalary charges, in words", () => {
  const half = leaguePickupRule(league({ pickup: "faab", faabRatio: 0.5 }))!;
  assert.equal(pickupRuleText(half), "A pickup signs at its winning bid times 0.5, never under $1. One added with no bid signs at $1.");
  const flat = leaguePickupRule(league({ pickup: "flat", pickupSalary: 3 }))!;
  assert.equal(pickupSalary(flat, 25).salary, 3);
  assert.equal(pickupRuleText(flat), "Every pickup signs at $3.");
  assert.equal(pickupRuleText({ unit: "$", byBid: false, ratio: 2, flat: 4, decimals: 0 }), "A pickup won with a bid signs at the bid times 2, never under $1. Any other pickup signs at $4.");
  assert.equal(pickupRuleText({ unit: "$", byBid: true, ratio: null, flat: 1, decimals: 0 }), "A pickup signs at its winning bid, never under $1. One added with no bid signs at $1.");
});
