import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSalaries, rankCurveDollars, resolveSalaryGenOptions, validateSalaryGenOptions, roundSalary, convertSalaries, convertedSalary, resolveSalaryConvertOptions, salaryConvertPhrase, validateSalaryConvertOptions } from "./salaryGen";

const players = [
  { playerId: "a", franchiseId: "T1", hasContract: false, currentSalary: null, dollars: 40.4, rank: 1 },
  { playerId: "b", franchiseId: "T1", hasContract: true, currentSalary: 12, dollars: 10.26, rank: 5 },
  { playerId: "c", franchiseId: "T2", hasContract: false, currentSalary: null, dollars: null, rank: null },
  { playerId: "d", franchiseId: "T2", hasContract: false, currentSalary: null, dollars: 0.2, rank: 10 },
];

test("values source: dollars times the scale, at least the minimum, rounded; contracted players only with the toggle", () => {
  const rows = generateSalaries(players, resolveSalaryGenOptions({ source: "values", scale: 1.1, minSalary: 1 }), 400);
  assert.deepEqual(rows.map((r) => [r.playerId, r.salary, r.fallback]), [["a", 44, false], ["c", 1, true], ["d", 1, false]]);
  const all = generateSalaries(players, resolveSalaryGenOptions({ source: "values", roundTo: 0.5, includeContracted: true }), 400);
  assert.equal(all.find((r) => r.playerId === "b")!.salary, 10.5);
  assert.equal(all.find((r) => r.playerId === "b")!.current, 12);
});

test("rank source: the league budget spreads over ranked players, steepest at the top; unranked sign at the minimum", () => {
  const curve = rankCurveDollars(new Map([["a", 1], ["b", 5], ["d", 10], ["c", null]]), 400);
  const total = [...curve.values()].reduce((s, n) => s + n, 0);
  assert.ok(Math.abs(total - 400) < 1e-6);
  assert.ok(curve.get("a")! > curve.get("b")! && curve.get("b")! > curve.get("d")!);
  assert.equal(curve.has("c"), false);
  const rows = generateSalaries(players, resolveSalaryGenOptions({ source: "rank", includeContracted: true, minSalary: 2 }), 400);
  assert.equal(rows.find((r) => r.playerId === "c")!.salary, 2);
  assert.equal(rows.reduce((s, r) => s + r.salary, 0) >= 398, true);
});

test("options: defaults, validation and rounding", () => {
  assert.deepEqual(resolveSalaryGenOptions({}), { source: "values", rankSource: "staff", scale: 1, minSalary: 1, roundTo: 1, includeContracted: false });
  assert.equal(validateSalaryGenOptions({ source: "auction" }), "source must be values or rank");
  assert.equal(validateSalaryGenOptions({ scale: 0 }), "scale must be more than 0 and at most 10");
  assert.equal(validateSalaryGenOptions({ roundTo: 0.25 }), "round to 1 or 0.5");
  assert.equal(roundSalary(7.3, 0.5), 7.5);
  assert.equal(roundSalary(7.3, 1), 7);
});

test("converter: dollars and percent move a salary, to the step, and never under the minimum", () => {
  const o = { mode: "percent", amount: 10, franchiseId: null, minSalary: 1, roundTo: 1 } as const;
  assert.deepEqual(convertedSalary(20, o), { salary: 22, atMinimum: false });
  // 15 x 1.1 is 16.500000000000004 in floats: to the cent first, so a half rounds as a half.
  assert.equal(convertedSalary(15, { ...o, roundTo: 0.5 }).salary, 16.5);
  assert.equal(convertedSalary(15, o).salary, 17);
  assert.deepEqual(convertedSalary(3, { ...o, mode: "dollars", amount: -5 }), { salary: 1, atMinimum: true });
  assert.deepEqual(convertedSalary(1, { ...o, mode: "dollars", amount: -1, minSalary: 0 }), { salary: 0, atMinimum: false });
  // The minimum itself rounds to the step, as Generate Salaries rounds it.
  assert.equal(convertedSalary(2, { ...o, mode: "dollars", amount: -2, minSalary: 1.25, roundTo: 0.5 }).salary, 1.5);
});

test("converter: one team only, and a salary that would not move is counted, not listed", () => {
  const players = [
    { playerId: "a", franchiseId: "t1", currentSalary: 20 },
    { playerId: "b", franchiseId: "t1", currentSalary: 1 },
    { playerId: "c", franchiseId: "t2", currentSalary: 30 },
  ];
  const cut = { mode: "dollars", amount: -1, franchiseId: "t1", minSalary: 1, roundTo: 1 } as const;
  const r = convertSalaries(players, cut);
  assert.deepEqual(r.rows.map((x) => [x.playerId, x.salary]), [["a", 19]]);
  assert.equal(r.unchanged, 1);
  assert.deepEqual(convertSalaries(players, { ...cut, franchiseId: null }).rows.map((x) => x.playerId), ["a", "c"]);
});

test("converter: options are validated and the sentence names the change", () => {
  assert.match(validateSalaryConvertOptions({ mode: "percent", amount: 0 })!, /not zero/);
  assert.match(validateSalaryConvertOptions({ mode: "dollars" })!, /not zero/);
  assert.match(validateSalaryConvertOptions({ mode: "percent", amount: -100 })!, /percent must be/);
  assert.match(validateSalaryConvertOptions({ mode: "dollars", amount: 5000 })!, /at most 1000/);
  assert.match(validateSalaryConvertOptions({ mode: "weeks", amount: 5 })!, /dollars or percent/);
  assert.match(validateSalaryConvertOptions({ amount: 5, roundTo: 0.25 })!, /round to/);
  assert.equal(validateSalaryConvertOptions({ mode: "percent", amount: -99, minSalary: 0, roundTo: 0.5 }), null);
  assert.equal(resolveSalaryConvertOptions({ amount: 5, minSalary: 0 }).minSalary, 0);
  assert.equal(salaryConvertPhrase({ mode: "percent", amount: 10 }, null, "$"), "raised every salary by 10%");
  assert.equal(salaryConvertPhrase({ mode: "dollars", amount: -2 }, "The Bombers", "$"), "cut salaries for The Bombers by $2");
});
