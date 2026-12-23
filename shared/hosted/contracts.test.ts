import { test } from "node:test";
import assert from "node:assert/strict";
/**
 * The cap engine's pure math (shared/hosted/contracts.ts), fed CapConfig sections directly. Hosted leagues build
 * theirs from the keeper engine's cap (keeperSalaryCap.capSectionOf, Oct 8 2026); the math still takes any section.
 */
import { hostedCapConfig, contractSalaryFor, capHitFor, deadMoneySchedule, rookieSalary, clampYears, buildCapSheet, capTotalFor, type ContractTerms, type HostedCapSettings } from "./contracts";
import { normalizeCapConfig } from "../salaryCap/types";

/** A cap section as the engine reads it, built straight from raw config (what hostedCapConfig did from settings.cap). */
function capOf(cap: any, season?: number): HostedCapSettings {
  const num = (v: any) => { const o: Record<string, number> = {}; for (const [k, n] of Object.entries(v ?? {})) if (typeof n === "number") o[k] = n; return o; };
  return { enabled: true, config: normalizeCapConfig({ ...cap, capAmount: cap.capAmount ?? cap.total ?? 260 }), draftSalary: Number(cap.draftSalary ?? 1), cutPenaltyTiers: Array.isArray(cap.cutPenaltyTiers) && cap.deadCap == null ? cap.cutPenaltyTiers : null, capSeason: season ?? null, bySeason: Object.fromEntries(Object.entries(num(cap.bySeason)).filter(([k]) => /^\d{4}$/.test(k))), perTeam: num(cap.perTeam) };
}

const LEGACY = { cap: { enabled: true, total: 100, cutPenaltyTiers: [0.75, 0.5, 0.25, 0.1], draftSalary: 5 } };
const WIZARD = { cap: { enabled: true, capAmount: 200, capFloor: 150, annualRaise: { type: "percent", value: 10 }, deadCap: { enabled: true, currentYearPct: 50, futureYearsPct: 25, taxiCutPct: 25 }, rookies: { enabled: true, years: 3, scale: [{ round: 1, salary: 12, endSalary: 6 }, { round: 2, salary: 3 }] }, taxi: { countsAgainstCap: true, discountPct: 50 }, irRelief: { type: "percent", value: 50 }, contracts: { enabled: true, evergreen: false, minYears: 1, maxYears: 4 } } };

test("hostedCapConfig: every hosted league reads the keeper engine's cap; an old settings.cap maps onto it, contracts gone", () => {
  const legacy = hostedCapConfig(LEGACY)!;
  assert.equal(legacy.config.capAmount, 100);
  assert.equal(legacy.config.contracts.enabled, false);
  assert.equal(legacy.cutPenaltyTiers, null);
  const wiz = hostedCapConfig(WIZARD)!;
  assert.deepEqual([wiz.config.capAmount, wiz.config.capFloor, wiz.config.annualRaise.type, wiz.config.deadCap.futureYearsPct], [200, 150, "none", 0]);
  assert.equal(hostedCapConfig({ cap: { enabled: false } }), null);
});

test("contractSalaryFor: contract escalator beats legacy pct beats league raise", () => {
  const cfg = capOf(WIZARD.cap).config;
  const base: ContractTerms = { playerId: "p", franchiseId: "f", salary: 20, years: 3, startSeason: 2027 };
  assert.equal(contractSalaryFor(base, 2029, cfg), 24.2);
  assert.equal(contractSalaryFor({ ...base, escalatorPct: 5 }, 2028, cfg), 21);
  assert.equal(contractSalaryFor({ ...base, escalator: { type: "fixed", value: 3 } }, 2029, cfg), 26);
  assert.equal(contractSalaryFor({ ...base, escalator: { type: "table", salaries: [20, 30, 45] } }, 2029, cfg), 45);
  assert.equal(contractSalaryFor({ ...base, escalator: { type: "none" } }, 2029, cfg), 20);
  // Taxi discount and retained salary reduce the holder's hit.
  assert.equal(capHitFor({ ...base, slot: "minors" }, 2027, cfg), 10);
  // A standard contract parked in a TAXI slot (#2229) gets the same discount.
  assert.equal(capHitFor({ ...base, slot: "TAXI" }, 2027, cfg), 10);
  assert.equal(capHitFor({ ...base, slot: "bench" }, 2027, cfg), 20);
  assert.equal(capHitFor({ ...base, retained: [{ franchiseId: "old", pct: 25, throughSeason: 2027 }] }, 2027, cfg), 15);
  assert.equal(capHitFor({ ...base, retained: [{ franchiseId: "old", pct: 25, throughSeason: 2027 }] }, 2028, cfg), 22);
});

test("deadMoneySchedule: legacy tiers lump this season; wizard splits now and next", () => {
  const legacy = capOf(LEGACY.cap);
  const c: ContractTerms = { playerId: "p", franchiseId: "f", salary: 20, years: 3, startSeason: 2027, escalatorPct: 10 };
  assert.deepEqual(deadMoneySchedule(c, 2027, legacy), { "2027": 16.55 });
  const wiz = capOf(WIZARD.cap);
  // 50% of 20 now; 25% of (22 + 24.2) next season.
  assert.deepEqual(deadMoneySchedule({ ...c, escalatorPct: 0 }, 2027, wiz), { "2027": 10, "2028": 11.55 });
  assert.deepEqual(deadMoneySchedule({ ...c, escalatorPct: 0, slot: "minors" }, 2027, wiz), { "2027": 5 });
  // A declined option year owes its buyout instead of the future share.
  const opt: ContractTerms = { ...c, escalatorPct: 0, escalator: { type: "none" }, options: [{ type: "team", season: 2029, buyoutPct: 10, exercised: false }] };
  assert.deepEqual(deadMoneySchedule(opt, 2027, wiz), { "2027": 10, "2028": 7 });
});

test("rookieSalary slides inside the round; clampYears honors the league", () => {
  const cfg = capOf(WIZARD.cap).config;
  assert.equal(rookieSalary(cfg, 1, 1, 12), 12);
  assert.equal(rookieSalary(cfg, 1, 12, 12), 6);
  assert.equal(rookieSalary(cfg, 2, 5, 12), 3);
  assert.equal(rookieSalary(cfg, 9, 5, 12), 3);
  assert.equal(rookieSalary(capOf(LEGACY.cap).config, 1, 1, 12), 12);
  assert.equal(clampYears(cfg, 9), 4);
  assert.equal(clampYears(cfg, null), 1);
  assert.equal(clampYears({ ...cfg, contracts: { ...cfg.contracts, evergreen: true } }, 3), 0);
});

test("buildCapSheet: used, room, floor, IR credit, retained out, seasons ahead", () => {
  const cap = capOf(WIZARD.cap);
  const contracts: ContractTerms[] = [
    { playerId: "a", franchiseId: "T1", salary: 50, years: 3, startSeason: 2027, escalator: { type: "none" } },
    { playerId: "b", franchiseId: "T1", salary: 20, years: 1, startSeason: 2027, slot: "il", escalator: { type: "none" } },
    { playerId: "c", franchiseId: "T2", salary: 40, years: 2, startSeason: 2027, escalator: { type: "none" }, retained: [{ franchiseId: "T1", pct: 50, throughSeason: 2027 }] },
  ];
  const ledger = [{ franchiseId: "T1", season: 2027, entryType: "dead_cap", amount: 10 }, { franchiseId: "T1", season: 2028, entryType: "dead_cap", amount: 5 }, { franchiseId: "T1", season: 2027, entryType: "cap_trade_in", amount: 15 }];
  const s = buildCapSheet("T1", contracts, ledger, cap, 2027, 2);
  assert.equal(s.salaries, 70);
  assert.equal(s.irCredit, 10);
  assert.equal(s.retainedOut, 20);
  assert.equal(s.deadCap, 10);
  assert.equal(s.used, 90);
  assert.equal(s.room, 200 + 15 - 90);
  assert.equal(s.floorShortfall, 60);
  assert.deepEqual(s.committed, { "2028": 55, "2029": 50 });
  const t2 = buildCapSheet("T2", contracts, ledger, cap, 2027, 1);
  assert.equal(t2.salaries, 20);
});

test("capTotalFor: the wizard's cap growth raises the ceiling once per later season; no base season or looking back reads flat", () => {
  const pct = capOf({ enabled: true, capAmount: 200, capGrowth: { type: "percent", value: 10 } }, 2027);
  assert.equal(capTotalFor(pct, 2027), 200);
  assert.equal(capTotalFor(pct, 2028), 220);
  assert.equal(capTotalFor(pct, 2029), 242);
  assert.equal(capTotalFor(pct, 2026), 200);
  const fixed = capOf({ enabled: true, capAmount: 200, capGrowth: { type: "fixed", value: 15 } }, 2027);
  assert.equal(capTotalFor(fixed, 2029), 230);
  // Whole-unit leagues round each step, the way rollover writes the new cap.
  const odd = capOf({ enabled: true, capAmount: 205, capGrowth: { type: "percent", value: 3 } }, 2027);
  assert.equal(capTotalFor(odd, 2028), 211);
  assert.equal(capTotalFor(odd, 2029), 217);
  const flat = capOf({ enabled: true, capAmount: 200, capGrowth: { type: "percent", value: 10 } });
  assert.equal(flat.capSeason, null);
  assert.equal(capTotalFor(flat, 2029), 200);
  // The sheet reads the grown ceiling and the adjustment rows rollover writes.
  const contracts: ContractTerms[] = [{ playerId: "a", franchiseId: "T1", salary: 50, years: 3, startSeason: 2027, escalator: { type: "none" } }];
  const next = buildCapSheet("T1", contracts, [{ franchiseId: "T1", season: 2028, entryType: "adjustment", amount: 25 }], pct, 2028);
  assert.equal(next.capTotal, 220);
  assert.equal(next.adjustments, 25);
  assert.equal(next.room, 195);
  assert.equal(buildCapSheet("T1", contracts, [], pct, 2027).capTotal, 200);
});

test("capTotalFor: a season in the cap table replaces growth, later seasons grow from it, and a team's change adds on", () => {
  const cap = capOf({ enabled: true, capAmount: 200, capGrowth: { type: "percent", value: 10 }, bySeason: { "2028": 250, bad: 5 }, perTeam: { T1: -20, T2: 15 } }, 2027);
  assert.deepEqual(cap.bySeason, { "2028": 250 });
  assert.equal(capTotalFor(cap, 2027), 200);
  assert.equal(capTotalFor(cap, 2028), 250);
  assert.equal(capTotalFor(cap, 2029), 275);
  assert.equal(capTotalFor(cap, 2028, "T1"), 230);
  assert.equal(capTotalFor(cap, 2028, "T2"), 265);
  assert.equal(capTotalFor(cap, 2028, "T3"), 250);
  // No base season (callers that read the cap flat) still honor a table season.
  const flat = capOf({ enabled: true, capAmount: 200, bySeason: { "2028": 240 } });
  assert.equal(capTotalFor(flat, 2028), 240);
  assert.equal(capTotalFor(flat, 2029), 240);
  // The sheet reads the team's own ceiling.
  const contracts: ContractTerms[] = [{ playerId: "a", franchiseId: "T1", salary: 50, years: 3, startSeason: 2027, escalator: { type: "none" } }];
  const sheet = buildCapSheet("T1", contracts, [], cap, 2027);
  assert.equal(sheet.capTotal, 180);
  assert.equal(sheet.room, 130);
});

test("validateCapTables: seasons map to positive caps, teams to amounts", async () => {
  const { validateCapTables } = await import("./contracts");
  assert.equal(validateCapTables({ bySeason: { "2028": 250 }, perTeam: { t: -10 } }), null);
  assert.equal(validateCapTables({ bySeason: { next: 250 } }), "cap.bySeason key next must be a season");
  assert.equal(validateCapTables({ bySeason: { "2028": 0 } }), "cap.bySeason 2028 must be a positive amount");
  assert.equal(validateCapTables({ perTeam: { t: "x" } }), "cap.perTeam for t must be an amount");
});

test("the Cap Sheet page's figures and words (moved from CapSheet.tsx)", async () => {
  const { byCapRoom, leagueCapOf, capTradedNet, capSurplus, capSurplusLabel, capPlayerLine, capSheetNote, capSheetEmptyLine, capUnderFloorLine } = await import("./contracts");
  const sheets = [{ capTotal: 260, room: 5 }, { capTotal: 280, room: 40 }, { capTotal: 260, room: -3 }];
  assert.deepEqual(byCapRoom(sheets).map((s) => s.room), [40, 5, -3]);
  assert.equal(leagueCapOf(sheets), 260);
  assert.equal(leagueCapOf([]), 0);
  assert.equal(capTradedNet({ tradedIn: 10, tradedOut: 4 }), 6);
  assert.equal(capSurplus(31.26, 12), 19.3);
  assert.equal(capSurplus(null, 12), null);
  assert.equal(capSurplusLabel(4.5), "+4.5");
  assert.equal(capSurplusLabel(-2), "-2");
  assert.equal(capSurplusLabel(0), "+0");
  assert.equal(capPlayerLine({ salary: 52, hit: 52 }, 1, "$"), "Salary $52 · Kept 1 Season");
  assert.equal(capPlayerLine({ salary: 52, hit: 26 }, 0, "$"), "Salary $52, counts $26");
  assert.equal(capSheetNote("$", 260, 0), "Cap $260. Used = salaries + dead money - IL relief. Room = cap + traded in - traded out - used.");
  assert.equal(capSheetNote("$", 260, 200), "Cap $260, floor $200. Used = salaries + dead money - IL relief. Room = cap + traded in - traded out - used.");
  assert.equal(capSheetEmptyLine(2027), "No salaries on the books for 2027.");
  assert.equal(capUnderFloorLine(12, "$"), "under floor by $12");
});
