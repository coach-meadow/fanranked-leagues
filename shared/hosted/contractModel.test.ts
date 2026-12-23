/**
 * The contract model flag. A league that never said is classic and resolves exactly
 * as before; "kept" pins the floating rule (a share of the gap, holds, no limit), team-picked locks and both kinds, and
 * leaves arbitration to the league; a settings save can never change the model; a bad value is refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contractModelOf, keptModel, keepContractMode, resolveContracts, validateContracts, keepersWithContractMode, arbitrationOn } from "./keeperSalaryCap";

const league = (contracts: Record<string, unknown>) => ({ keepers: { costType: "salary", count: 0, salaryCap: { enabled: true, amount: 260 }, contracts: { enabled: true, ...contracts } } });

test("a league that never said is classic, and resolves exactly as it did before the flag", () => {
  const saved = { floatRule: "value", floatSharePct: 80, floatDown: "drops", raiseLimitPct: 25, yearsBy: "same", sameYears: 3, salaryTypes: "static", arbitration: { mode: "bid" } };
  const s = league(saved);
  assert.equal(contractModelOf(s), "classic");
  assert.equal(keptModel(s), false);
  const c = resolveContracts(s);
  assert.equal(c.floatRule, "value");
  assert.equal(c.floatDown, "drops");
  assert.equal(c.raiseLimitPct, 25);
  assert.equal(c.yearsBy, "same");
  assert.equal(c.salaryTypes, "static");
  assert.equal(c.arbitration.mode, "bid");
  assert.equal(contractModelOf(league({ model: "classic" })), "classic");
  assert.equal(contractModelOf({}), "classic");
});

test("the kept model pins the floating rule, team-picked locks and both kinds; arbitration is the league's choice", () => {
  const s = league({ model: "kept", floatRule: "value", floatSharePct: 75, floatDown: "drops", raiseLimitPct: 25, yearsBy: "same", salaryTypes: "static", staticRaisePct: 15, arbitration: { mode: "bid" } });
  assert.equal(contractModelOf(s), "kept");
  assert.equal(keptModel(s), true);
  const c = resolveContracts(s);
  assert.equal(c.floatRule, "gap");
  assert.equal(c.floatDown, "holds");
  assert.equal(c.raiseLimitPct, null);
  assert.equal(c.yearsBy, "team");
  assert.equal(c.salaryTypes, "choice");
  // Arbitration is the league's own choice in the kept model too, off when it never said.
  assert.equal(c.arbitration.mode, "bid");
  assert.equal(arbitrationOn(s), true);
  assert.equal(arbitrationOn(league({ model: "kept" })), false);
  // The commissioner's own knobs still read: the floating share, the locked raise.
  assert.equal(c.floatSharePct, 75);
  assert.equal(c.staticRaisePct, 15);
});

test("keptModel needs contract mode on", () => {
  assert.equal(keptModel({ keepers: { costType: "salary", contracts: { enabled: false, model: "kept" } } }), false);
  assert.equal(keptModel({ keepers: { costType: "round", contracts: { enabled: true, model: "kept" } } }), false);
});

test("a settings save never changes the model", () => {
  const kept: Record<string, any> = { contracts: { enabled: true, model: "kept" } };
  const classic: Record<string, any> = { contracts: { enabled: true } };
  assert.equal(keepContractMode(kept, { contracts: { enabled: true, model: "classic" } } as Record<string, any>).contracts.model, "kept");
  assert.equal(keepContractMode(kept, { contracts: { enabled: true } } as Record<string, any>).contracts.model, "kept");
  assert.equal("model" in keepContractMode(classic, { contracts: { enabled: true, model: "kept" } } as Record<string, any>).contracts, false);
  assert.equal("model" in keepContractMode(classic, { contracts: { enabled: true } } as Record<string, any>).contracts, false);
});

test("contracts.model is validated; a new contract league is still classic until the kept model is turned on", () => {
  assert.equal(validateContracts({ model: "kept" }), null);
  assert.equal(validateContracts({ model: "classic" }), null);
  assert.match(validateContracts({ model: "evergreen" }) ?? "", /classic or kept/);
  assert.equal(contractModelOf({ keepers: keepersWithContractMode({}, 260) }), "classic");
  assert.equal("model" in keepersWithContractMode({}, 260).contracts, false);
});
