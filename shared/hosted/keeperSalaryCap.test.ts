/**
 * The keeper engine's Team Salary Cap: settings resolve and validate, the cap engine's section is
 * built from them (no contracts, one season of dead money, Minors and IL shares), old settings.cap JSON still
 * reads, the projection prices every keep with the one raise, and the Invitational's prices do not move.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveSalaryCap, resolveSalarySource, capSectionOf, keeperCostTypeOf, validateSalaryCap, validateSalarySource, salaryCapProblem, keeperDraftProblem,
  defaultRoundSalary, roundSalaryFor, pickupSalaryFor, keptSalaryCounts, keptSalaryTotal, overCapMessage, salaryCapDefaults,
  seasonSalaryStays, noCapPickupSalary, SEASON_SALARY_SENTENCE,
} from "./keeperSalaryCap";
import { hostedCapConfig, buildCapSheet, contractSalaryFor, activeIn, capTotalFor, deadMoneySchedule } from "./contracts";
import { resolveEnforcement } from "./capEnforcement";
import { costForPickup, costForDraftPick } from "./salaryCost";
import { resolveKeeperSettings, projectKeeperPrices, keeperRaiseParts, validateKeeperExtras, seasonSalaryOf, pickupLedgerPrice, keeperRuleSentences, type LedgerEntry } from "./keeperCost";

const CAP = { enabled: true, amount: 260, overCap: "blocked", dropPct: 50, minorsPct: 25, floor: 100, perTeam: { t2: -10 }, tradeSpace: false, carryover: { enabled: true, max: 20 }, ilReliefPct: 50 };
const SAL = (extra: any = {}) => ({ keepers: { count: 4, costType: "salary", raisePct: 10, raiseRounding: "dollars", salaryCap: CAP, ...extra } });

test("resolveSalaryCap fills defaults; off when nothing is saved; old settings.cap maps on read", () => {
  assert.equal(resolveSalaryCap({}).enabled, false);
  const r = resolveSalaryCap(SAL());
  assert.deepEqual([r.enabled, r.amount, r.overCap, r.dropPct, r.minorsPct, r.floor, r.tradeSpace, r.carryover.max, r.ilReliefPct], [true, 260, "blocked", 50, 25, 100, false, 20, 50]);
  const legacy = resolveSalaryCap({ cap: { enabled: true, capAmount: 300, capFloor: 50, enforcement: { mode: "soft", luxuryTaxPct: 40 }, deadCap: { enabled: true, currentYearPct: 30, futureYearsPct: 25, taxiCutPct: 10 }, taxi: { countsAgainstCap: true, discountPct: 75 }, irRelief: { type: "full", value: 0 }, rollover: { enabled: true, maxAmount: 15 }, perTeam: { a: 5 } } });
  assert.deepEqual([legacy.enabled, legacy.amount, legacy.overCap, legacy.luxuryTaxPct, legacy.dropPct, legacy.minorsPct, legacy.floor, legacy.ilReliefPct, legacy.carryover.max, legacy.perTeam.a], [true, 300, "luxury_tax", 40, 30, 25, 50, 100, 15, 5]);
  assert.equal(resolveSalaryCap({ cap: { enabled: false, capAmount: 300 } }).enabled, false, "a saved cap that is off is just off");
  const d = salaryCapDefaults(1000);
  assert.deepEqual([d.enabled, d.amount, d.overCap, d.dropPct, d.minorsPct], [true, 1000, "blocked", 50, 0]);
});

test("keeperCostTypeOf: explicit wins; older leagues read it from their fields", () => {
  assert.equal(keeperCostTypeOf({ keepers: { costType: "pick" } }), "pick");
  assert.equal(keeperCostTypeOf({ keepers: { count: 5, raisePct: 0 } }), "none");
  assert.equal(keeperCostTypeOf({ keepers: { cost: { model: "draft_round" } } }), "pick");
  assert.equal(keeperCostTypeOf({ keepers: { priceBasis: "last_price" } }), "salary");
  assert.equal(keeperCostTypeOf({ keepers: { raisePct: 10 } }), "salary");
  assert.equal(resolveKeeperSettings({ keepers: { costType: "salary", cost: { model: "draft_round" } } }).cost.model, "none", "a salary league has no pick cost");
});

test("validation refuses bad cap values and a cap without salary keepers", () => {
  assert.equal(validateSalaryCap(CAP), null);
  assert.match(String(validateSalaryCap({ amount: 0 })), /^Team Salary Cap must be from \$1 to/);
  assert.match(String(validateSalaryCap({ overCap: "maybe" })), /overCap/);
  assert.match(String(validateSalaryCap({ dropPct: 120 })), /Dropping a Kept Player/);
  assert.match(String(validateSalaryCap({ minorsPct: -1 })), /Minors Salary Counts/);
  assert.match(String(validateSalaryCap({ floor: 300, amount: 260 })), /^Cap Floor cannot be above the Team Salary Cap\.$/);
  assert.match(String(validateSalarySource({ pickup: "auction" })), /Pickup Salary/);
  assert.match(String(validateSalarySource({ roundTable: { 0: 5 } })), /round 0/);
  assert.match(String(validateKeeperExtras({ costType: "contract" })), /Cost to Keep must be/);
  assert.match(String(validateKeeperExtras({ salaryCap: { dropPct: 101 } })), /Dropping a Kept Player/);
  assert.equal(salaryCapProblem(SAL()), null);
  assert.match(String(salaryCapProblem({ keepers: { costType: "pick", salaryCap: { enabled: true } } })), /needs keepers that cost a salary/);
});

test("capSectionOf builds the cap engine's section: no contracts, dead money this season only, Minors and IL shares", () => {
  const s = SAL();
  const cap = hostedCapConfig(s, 2027)!;
  assert.ok(cap);
  assert.equal(cap.config.contracts.enabled, false);
  assert.equal(cap.config.annualRaise.type, "none");
  assert.equal(cap.config.rookies.enabled, false);
  assert.deepEqual([cap.config.deadCap.currentYearPct, cap.config.deadCap.futureYearsPct], [50, 0]);
  assert.deepEqual([cap.config.taxi.countsAgainstCap, cap.config.taxi.discountPct], [true, 75]);
  assert.deepEqual(cap.config.irRelief, { type: "percent", value: 50 });
  assert.deepEqual([cap.dropKeptOnly, cap.tradeSpace], [true, false]);
  assert.equal(capTotalFor(cap, 2027, "t2"), 250, "per-team change");
  assert.equal(capTotalFor(cap, 2030), 260, "no cap growth");
  const e = resolveEnforcement(s);
  assert.deepEqual([e.mode, e.floorEnforced, e.maxRetainedPct, e.cutPenaltyClears], ["hard", true, 0, true]);
  assert.equal(resolveEnforcement(SAL({ salaryCap: { ...CAP, overCap: "luxury_tax" } })).mode, "soft");
  assert.equal(resolveEnforcement(SAL({ salaryCap: { ...CAP, overCap: "shown" } })).mode, "none");
  assert.equal(hostedCapConfig(SAL({ salaryCap: { ...CAP, enabled: false } })), null, "cap off: no cap engine");
  const old = hostedCapConfig({ cap: { enabled: true, capAmount: 200, contracts: { enabled: true } } })!;
  assert.deepEqual([old.config.capAmount, old.config.contracts.enabled], [200, false], "an old settings.cap league reads the keeper engine's cap: its contracts are gone");
  assert.deepEqual(capSectionOf({ keepers: { salaryCap: { enabled: false } }, cap: { luxuryTaxBooked: { 2026: true } } }).luxuryTaxBooked, { 2026: true }, "engine bookkeeping rides along");
});

test("salary sources: the round table, the default curve, FAAB times the ratio at least $1, a flat pickup salary", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 10, 11, 23, 24, 31].map((r) => defaultRoundSalary(r)), [45, 38, 32, 27, 23, 12, 12, 2, 2, 1, 1]);
  assert.equal(defaultRoundSalary(1, 520), 90, "scaled to the cap");
  // A full snake draft fits the cap the salary template sets, at the usual caps and lengths.
  const spent = (rounds: number, cap: number) => Array.from({ length: rounds }, (_, i) => defaultRoundSalary(i + 1, cap)).reduce((a, b) => a + b, 0);
  for (const cap of [260, 300, 1000]) for (const rounds of [23, 26, 31]) assert.ok(spent(rounds, cap) <= cap, `${rounds} rounds on a cap of ${cap} spend ${spent(rounds, cap)}`);
  assert.equal(spent(23, 260), 251);
  const s = SAL({ salarySource: { roundTable: { 1: 50 }, pickup: "faab", faabRatio: 2 } });
  assert.equal(roundSalaryFor(s, 1), 50);
  assert.equal(roundSalaryFor(s, 2), 38);
  assert.deepEqual([pickupSalaryFor(s, 6), pickupSalaryFor(s, 0), pickupSalaryFor(s, null)], [12, 1, 1]);
  const cap = hostedCapConfig(s)!;
  assert.deepEqual([costForPickup(s, cap, 6).salary, costForPickup(s, cap, 0).salary, costForPickup(s, cap, null).salary], [12, 1, 1], "the cap engine's pickup cost is the same rule");
  assert.equal(costForDraftPick(s, cap, { round: 2, slotInRound: 1, teamCount: 12 }).salary, 38);
  assert.equal(costForDraftPick(s, cap, { round: 1, slotInRound: 1, teamCount: 12 }).salary, 50);
  const flat = SAL({ salarySource: { pickup: "flat", pickupSalary: 3 } });
  assert.deepEqual([pickupSalaryFor(flat, 40), costForPickup(flat, hostedCapConfig(flat)!, 40).salary], [3, 3]);
  assert.deepEqual(resolveSalarySource({ cap: { enabled: true, faabRatio: 0.5, roundTable: { 3: 7 } } }), { roundTable: { 3: 7 }, pickup: "faab", faabRatio: 0.5, pickupSalary: 1, keepSeasonSalary: false });
});

test("the cap sheet: a kept player stays on next season's sheet at one salary (no annual raise), Minors and IL count their share", () => {
  const s = SAL();
  const cap = hostedCapConfig(s, 2027)!;
  const rows = [
    { playerId: "a", franchiseId: "t1", salary: 40, years: 1, startSeason: 2026, slot: "bench" },
    { playerId: "m", franchiseId: "t1", salary: 20, years: 1, startSeason: 2027, slot: "minors" },
    { playerId: "il", franchiseId: "t1", salary: 10, years: 1, startSeason: 2027, slot: "il" },
  ];
  assert.equal(activeIn(rows[0], 2027, cap.config), true, "the one-year row no longer drops a kept player off the sheet");
  assert.equal(activeIn(rows[0], 2027), false, "with contracts the term still runs out");
  assert.equal(contractSalaryFor(rows[0], 2028, cap.config), 40, "no annual raise without contracts");
  const sheet = buildCapSheet("t1", rows, [], cap, 2027);
  assert.equal(sheet.salaries, 40 + 5 + 10, "Minors counts 25%");
  assert.equal(sheet.irCredit, 5, "IL relief 50%");
  assert.equal(sheet.used, 50);
  assert.equal(sheet.room, 210);
  assert.equal(sheet.floorShortfall, 50);
  assert.deepEqual(deadMoneySchedule(rows[0], 2027, cap), { 2027: 20 }, "half his salary, this season only");
});

test("kept salaries against the cap and the over-cap line", () => {
  assert.equal(keptSalaryCounts(40, true, { minorsPct: 25 }), 10);
  assert.equal(keptSalaryCounts(40, false, { minorsPct: 25 }), 40);
  assert.equal(keptSalaryTotal([{ price: 53, minors: false }, { price: 2, minors: true }], { minorsPct: 0 }), 53);
  assert.equal(overCapMessage(12), "Over the cap by $12. Keep fewer or cheaper players.");
  assert.equal(overCapMessage(5, "auction budget"), "Over the auction budget by $5. Keep fewer or cheaper players.");
});

test("projectKeeperPrices: one raise per keep in whole dollars, finish tiers and the yearly limit, then back to the draft", () => {
  const rules = resolveKeeperSettings(SAL({ escalator: { tiers: [{ top: 10, add: 25 }, { top: 25, add: 15 }, { top: 60, add: 10 }], tierUnit: "percent", maxRaise: 50, maxRaiseUnit: "percent" }, years: { maxConsecutive: 3 } }));
  assert.equal(rules.priceBasis, "contract", "a salary league with its cap on prices from the stored salary");
  const witt = projectKeeperPrices(rules, { via: "draft", round: 1, kept: 0, keptTotal: 0, salary: 48, finish: { rank: 2, posRank: 1, earned: 50 } }, [2027, 2028, 2029, 2030]);
  assert.deepEqual(witt.map((x) => (x.out ? "out" : x.price)), [65, 88, 119, "out"], "$48 +$5 raise +$12 top 10; then +$7 +$16; then +$9 +$22; then the seasons limit");
  assert.deepEqual([witt[0].parts!.raise, witt[0].parts!.tier, witt[0].parts!.limited], [5, 12, 0]);
  // A huge tier is limited to +50% of last year's salary, never below the base raise.
  const big = resolveKeeperSettings(SAL({ raisePct: 10, escalator: { tiers: [{ top: 10, add: 100 }], tierUnit: "percent", maxRaise: 50, maxRaiseUnit: "percent" } }));
  const p = projectKeeperPrices(big, { via: "draft", round: 1, kept: 0, keptTotal: 0, salary: 20, finish: { rank: 1, posRank: 1, earned: 40 } }, [2027])[0];
  assert.deepEqual([p.price, p.parts!.limited], [30, 12]);
  // Pick mode: the round he went in, earlier each season kept, out once it would pass round 1.
  const pick = resolveKeeperSettings({ keepers: { count: 3, costType: "pick", cost: { model: "draft_round", escalation: 1, floor: "not_keepable" } } });
  assert.deepEqual(projectKeeperPrices(pick, { via: "draft", round: 2, kept: 0, keptTotal: 0, salary: null }, [2027, 2028, 2029]).map((x) => (x.out ? "out" : (x.cost as any).round)), [2, 1, "out"]);
  // Free keepers: only the seasons limit.
  const free = resolveKeeperSettings({ keepers: { count: 3, costType: "none", years: { maxConsecutive: 1 } } });
  assert.deepEqual(projectKeeperPrices(free, { via: "draft", round: 2, kept: 0, keptTotal: 0, salary: null }, [2027, 2028]).map((x) => x.out), [false, true]);
});

test("the Invitational (keeper-salary league, cap off) prices exactly as before the merge", () => {
  // Saved settings.keepers of Fantasy Baseball Leagues Dynasty Invitational (prod, Oct 8 2026).
  const inv = { keepers: { min: 0, caps: { minors: null, hitters: null, pitchers: null }, cost: { floor: "not_keepable", model: "none", rounds: [], collision: "earlier", undrafted: { kind: "last_round", round: null }, escalation: 1 }, late: "keep_none", count: 25, years: { maxTotal: null, maxConsecutive: null }, raisePct: 10, escalator: { tiers: [{ add: 40, top: 10 }, { add: 25, top: 25 }, { add: 12, top: 60 }], market: null, rankBy: "league", maxRaise: 60 }, inflation: null, raiseFlat: 1, priceBasis: "last_price", visibility: "hidden", priceMinimum: 1, prospectSpots: 5, raiseFlatMode: "at_least" } };
  const rules = resolveKeeperSettings(inv);
  assert.deepEqual([rules.costType, rules.priceBasis, rules.raiseRounding, hostedCapConfig(inv)], ["salary", "last_price", "cents", null]);
  const top = { rank: 2, posRank: 1, earned: 60 };
  assert.equal(keeperRaiseParts(48, { kept: 0 }, rules, top).price, 92.8, "$48 + $4.80 + $40 tier, under the $60 limit");
  assert.equal(keeperRaiseParts(5, { kept: 0 }, rules, null).price, 6, "10% of $5 is under the $1 minimum raise");
  assert.equal(keeperRaiseParts(3, { kept: 0 }, rules, { rank: 50, posRank: 9, earned: 4 }).price, 16, "$3 + $1 + $12 top 60");
  const proj = projectKeeperPrices(rules, { via: "draft", round: null, kept: 0, keptTotal: 0, salary: 48, finish: top }, [2027, 2028]);
  assert.deepEqual(proj.map((x) => x.price), [92.8, 142.08], "the projection is the same raise, season after season");
});

test("keeperDraftProblem: pick costs need a snake draft; salaries with no cap need an auction; no draft, no check (audit W035)", () => {
  const PICK = "Pick costs need a snake draft. Switch to a snake draft or pick another cost.";
  const SALARY = "A snake draft has no auction budget for kept salaries to come off. Turn on the team salary cap, switch to an auction draft or pick another cost.";
  const found: string[] = [];
  for (const costType of ["none", "pick", "salary"] as const) {
    for (const cap of [false, true]) {
      for (const draft of ["auction", "snake", null] as const) {
        const problem = keeperDraftProblem({ keepers: { count: 4, costType, salaryCap: { enabled: cap, amount: 260 } } }, draft);
        if (problem) found.push(`${costType} ${cap ? "cap" : "no cap"} ${draft}: ${problem}`);
      }
    }
  }
  assert.deepEqual(found, [`pick no cap auction: ${PICK}`, `pick cap auction: ${PICK}`, `salary no cap snake: ${SALARY}`]);
  // An older salary league with its cap in settings.cap counts as capped.
  assert.equal(keeperDraftProblem({ keepers: { count: 4, priceBasis: "last_price" }, cap: { enabled: true, capAmount: 260 } }, "snake"), null);
});

test("Salary Stays All Season: off by default, a salary keeper league outside contract mode, validated as on or off", () => {
  assert.equal(resolveSalarySource({}).keepSeasonSalary, false);
  assert.equal(seasonSalaryStays(SAL()), false, "off unless saved on");
  assert.equal(seasonSalaryStays(SAL({ salarySource: { keepSeasonSalary: true } })), true);
  assert.equal(seasonSalaryStays({ keepers: { count: 3, costType: "pick", salarySource: { keepSeasonSalary: true } } }), false, "a draft pick cost has no salary");
  assert.equal(seasonSalaryStays(SAL({ salarySource: { keepSeasonSalary: true }, contracts: { enabled: true } })), false, "a contract league's pickups follow the contract rules");
  assert.equal(validateSalarySource({ keepSeasonSalary: true }), null);
  assert.match(validateSalarySource({ keepSeasonSalary: "yes" }) ?? "", /Salary Stays All Season/);
  assert.equal(validateKeeperExtras({ salarySource: { keepSeasonSalary: 1 } }), "Salary Stays All Season must be on or off");
});

test("Salary Stays All Season: a league without a cap reads A Set Salary only with the switch on; the rules say so", () => {
  const noCap = (src: any) => ({ keepers: { count: 3, costType: "salary", raisePct: 10, salarySource: src } });
  assert.equal(noCapPickupSalary(noCap({ pickup: "flat", pickupSalary: 5 })), null, "off: the saved set salary is not read");
  assert.equal(noCapPickupSalary(noCap({ pickup: "flat", pickupSalary: 5, keepSeasonSalary: true })), 5);
  assert.equal(noCapPickupSalary(noCap({ pickup: "faab", pickupSalary: 5, keepSeasonSalary: true })), null);
  assert.equal(noCapPickupSalary(SAL({ salarySource: { pickup: "flat", pickupSalary: 5, keepSeasonSalary: true } })), null, "a cap league signs through the cap section");
  const on = keeperRuleSentences(noCap({ pickup: "flat", pickupSalary: 5, keepSeasonSalary: true }));
  assert.ok(on.includes(SEASON_SALARY_SENTENCE));
  assert.ok(on.some((x) => x.includes("or $5 for a pickup")));
  const off = keeperRuleSentences(noCap({ pickup: "flat", pickupSalary: 5 }));
  assert.ok(!off.includes(SEASON_SALARY_SENTENCE));
  assert.ok(off.some((x) => x.includes("the waiver bid for a pickup")), "the sentence as before");
  assert.ok(keeperRuleSentences(SAL({ salarySource: { keepSeasonSalary: true } })).includes(SEASON_SALARY_SENTENCE), "a cap league too");
});

test("seasonSalaryOf: this season's price, a price frozen at this season's cut, nothing from a past season", () => {
  const E = (o: Partial<LedgerEntry>): LedgerEntry => ({ via: "draft", round: 1, season: 2027, kept: 0, keptTotal: 0, lockedRound: null, at: "2027-03-20T00:00:00Z", source: "draft", ...o });
  assert.equal(seasonSalaryOf(E({ price: 30 }), 2027), 30);
  assert.equal(seasonSalaryOf(E({ price: 30, season: 2026 }), 2027), null, "a new season starts fresh");
  assert.equal(seasonSalaryOf(E({ price: 20, lockedPrice: 24, season: 2026 }), 2027), 24, "kept at this season's cut, before an auction rewrote him");
  assert.equal(seasonSalaryOf(E({ price: null }), 2027), null);
  assert.equal(seasonSalaryOf(null, 2027), null);
  const rules = { priceMinimum: 1 };
  assert.equal(pickupLedgerPrice({ signed: 7, carried: 30, flat: 5, bid: 2 }, rules), 7, "a cap league's signed salary already carries");
  assert.equal(pickupLedgerPrice({ signed: null, carried: 30, flat: 5, bid: 2 }, rules), 30);
  assert.equal(pickupLedgerPrice({ signed: null, carried: null, flat: 5, bid: 2 }, rules), 5);
  assert.equal(pickupLedgerPrice({ signed: null, carried: null, flat: null, bid: 12 }, rules), 12);
  assert.equal(pickupLedgerPrice({ signed: null, carried: null, flat: null, bid: null }, { priceMinimum: 3 }), 3);
});
