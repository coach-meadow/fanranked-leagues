import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFormula, evalFormula, checkFormula } from "./scoringFormula";
import {
  derivedStat, categoryValue, rotoStandings, h2hCategories, pointsScore, pointsScoreRaw, roundPoints, scoringContext, isLowerBetter, isPitcherStat,
  validateCustomCats, validateLowerIsBetter, INVERTED_CATS, lowerAfterAdd,
} from "./scoringFormats";
import { STAT_CATALOG, SAMPLE_STAT_LINE, isKnownStat } from "./statCatalog";

const run = (src: string, vals: Record<string, number> = {}) => evalFormula(parseFormula(src), (k) => (k in vals ? vals[k] : 0));

// ── Formula parser ───────────────────────────────────────────────────────────

test("formula: precedence, left associativity, unary minus, parentheses", () => {
  assert.equal(run("2 + 3 * 4"), 14);
  assert.equal(run("(2 + 3) * 4"), 20);
  assert.equal(run("10 - 4 - 3"), 3);
  assert.equal(run("24 / 4 / 2"), 3);
  assert.equal(run("-3 + 5"), 2);
  assert.equal(run("-(2 + 3) * 2"), -10);
  assert.equal(run("1.5 * .5"), 0.75);
  assert.equal(run("K_P - BB_P", { K_P: 10, BB_P: 3 }), 7);
  assert.equal(run("2B + 2 * 3B", { "2B": 4, "3B": 1 }), 6); // "2B" is a key, "2 * 3B" is two times a key
  assert.equal(run("(h + bb) / pa", { H: 3, BB: 1, PA: 8 }), 0.5); // keys are case-insensitive
});

test("formula: division by zero is null and null spreads", () => {
  assert.equal(run("H / AB", { H: 2, AB: 0 }), null);
  assert.equal(run("1 + H / AB", { H: 2 }), null);
  assert.equal(run("5 / (2 - 2)"), null);
});

test("formula: invalid tokens and malformed input are rejected", () => {
  for (const bad of ["", "H +", "(H + BB", "H + BB)", "H ^ 2", "H; BB", "eval(1)", "H BB", "2.5B", "process.exit()", "a[0]", "`x`", "1 ** 2"]) {
    assert.throws(() => parseFormula(bad), `should reject ${JSON.stringify(bad)}`);
  }
  assert.throws(() => parseFormula("x".repeat(201)));
  const chk = checkFormula("HR + FOO", isKnownStat);
  assert.equal(chk.ok, false);
  assert.match((chk as any).error, /Unknown stat FOO/);
  assert.equal(checkFormula("3 + 4", isKnownStat).ok, false); // needs at least one stat
  assert.equal(checkFormula("TB - H", isKnownStat).ok, true); // derived keys are allowed
});

// ── Derived stats ────────────────────────────────────────────────────────────

test("derivedStat: new totals and rates from a sample line, rates from summed components", () => {
  const t = { AB: 20, PA: 24, H: 6, "2B": 2, "3B": 1, HR: 1, BB: 3, HBP: 1, SF: 0, K_B: 6, SB: 3, CS_B: 1 };
  assert.equal(derivedStat("TB", t), 6 + 2 + 2 + 3); // 13
  assert.equal(derivedStat("XBH", t), 4);
  assert.equal(derivedStat("1B", t), 2);
  assert.equal(derivedStat("ISO", t), (13 - 6) / 20);
  assert.equal(derivedStat("BABIP", t), (6 - 1) / (20 - 6 - 1 + 0));
  assert.equal(derivedStat("KPCT", t), 6 / 24);
  assert.equal(derivedStat("BBPCT", t), 3 / 24);
  assert.equal(derivedStat("SLG", t), 13 / 20);
  assert.equal(derivedStat("KPCT", { K_B: 2 }), null); // no PA, no rate

  const p = { OUTS: 27, K_P: 9, BB_P: 3, H_P: 6, HR_P: 1, W: 2, L: 1, QS: 1, SV: 2, HLD: 1, BS: 1 };
  assert.equal(derivedStat("KBB", p), 3);
  assert.equal(derivedStat("H9", p), 6);
  assert.equal(derivedStat("BB9", p), 3);
  assert.equal(derivedStat("HR9", p), 1);
  assert.equal(derivedStat("WQS", p), 3);
  assert.equal(derivedStat("SVHD", p), 3);
  assert.equal(derivedStat("NSVH", p), 2);
  assert.equal(derivedStat("NSV", p), 1);
  assert.equal(derivedStat("NW", p), 1);
  // No walks: the table shows no rate, but the comparisons read it as the best K/BB.
  assert.equal(derivedStat("KBB", { K_P: 5 }), null);
  assert.equal(categoryValue("KBB", { K_P: 5 }), Infinity);

  // A rate over two weeks is the rate of the sums, never the average of the rates.
  const wk1 = { OUTS: 3, H_P: 3 }, wk2 = { OUTS: 24, H_P: 0 };
  assert.equal(derivedStat("H9", { OUTS: 27, H_P: 3 }), 3);
  assert.notEqual(derivedStat("H9", { OUTS: 27, H_P: 3 }), ((derivedStat("H9", wk1) as number) + (derivedStat("H9", wk2) as number)) / 2);
});

test("catalog: every key is short, unique and resolvable; every lower default is in INVERTED_CATS", () => {
  const keys = STAT_CATALOG.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const s of STAT_CATALOG) {
    assert.ok(s.key.length <= 12, s.key);
    assert.equal(s.lower === true, INVERTED_CATS.has(s.key), s.key);
    assert.ok(derivedStat(s.key, SAMPLE_STAT_LINE) !== undefined);
  }
  for (const k of ["ERA", "WHIP", "L", "BS", "CS_B", "E"]) assert.ok(INVERTED_CATS.has(k), k); // the old fixed set survives
});

// ── Custom categories and direction ──────────────────────────────────────────

const settings = {
  scoring: {
    customCats: [
      { key: "KMBB", label: "K Minus BB", formula: "K_P - BB_P", pitcher: true, precision: 0 },
      { key: "BADNESS", label: "Badness", formula: "(ER + BB_P) / IP", lowerIsBetter: true, pitcher: true, precision: 2 },
      { key: "RUNS_PROD", label: "Runs Produced", formula: "R + RBI - HR" },
    ],
  },
};

test("custom categories: evaluate over totals, flag side and direction", () => {
  const ctx = scoringContext(settings);
  assert.equal(derivedStat("KMBB", { K_P: 12, BB_P: 4 }, ctx), 8);
  assert.equal(derivedStat("BADNESS", { ER: 3, BB_P: 3, OUTS: 18 }, ctx), 1); // IP resolves to OUTS / 3
  assert.equal(derivedStat("BADNESS", { ER: 3 }, ctx), null); // no innings, no value
  assert.equal(derivedStat("RUNS_PROD", { R: 5, RBI: 6, HR: 2 }, ctx), 9);
  assert.equal(derivedStat("KMBB", { K_P: 12 }), 0); // without the league context an unknown key reads 0, as before
  assert.equal(isLowerBetter("BADNESS", ctx), true);
  assert.equal(isLowerBetter("KMBB", ctx), false);
  assert.equal(isPitcherStat("KMBB", ctx), true);
  assert.equal(isPitcherStat("RUNS_PROD", ctx), false);
  assert.equal(pointsScore({ K_P: 10, BB_P: 2, H: 3, "2B": 1, HR: 1 }, { KMBB: 2, TB: 1 }, ctx), 16 + 7);
});

test("roto and h2h: a custom lower-is-better category ranks low first", () => {
  const ctx = scoringContext(settings);
  const teams: { franchiseId: string; totals: Record<string, number> }[] = [
    { franchiseId: "A", totals: { ER: 10, BB_P: 10, OUTS: 60 } }, // 1.00
    { franchiseId: "B", totals: { ER: 4, BB_P: 5, OUTS: 54 } },   // 0.50
    { franchiseId: "C", totals: { ER: 20, BB_P: 7, OUTS: 54 } },  // 1.50
    { franchiseId: "D", totals: {} },                             // null, last
  ];
  const r = rotoStandings(teams, ["BADNESS", "KMBB"], ctx);
  const pts = Object.fromEntries(r.categories.BADNESS.map((l) => [l.franchiseId, l.points]));
  assert.deepEqual(pts, { B: 4, A: 3, C: 2, D: 1 });

  const h = h2hCategories({ ER: 2, BB_P: 1, OUTS: 27, K_P: 9 }, { ER: 1, BB_P: 1, OUTS: 27, K_P: 12 }, ["BADNESS", "KMBB"], ctx);
  assert.equal(h.perCategory[0].winner, "b"); // lower badness
  assert.equal(h.perCategory[1].winner, "b"); // more K minus BB
});

test("lowerIsBetter override replaces the default direction for built-in categories", () => {
  const ctx = scoringContext({ scoring: { lowerIsBetter: ["HR"] } });
  assert.equal(isLowerBetter("HR", ctx), true);
  assert.equal(isLowerBetter("ERA", ctx), false); // the override is the whole list
  const h = h2hCategories({ HR: 3, AB: 1, H: 1 }, { HR: 5, AB: 1, H: 1 }, ["HR"], ctx);
  assert.equal(h.perCategory[0].winner, "a");
  const r = rotoStandings([{ franchiseId: "x", totals: { HR: 1 } }, { franchiseId: "y", totals: { HR: 9 } }], ["HR"], ctx);
  assert.equal(r.totals[0].franchiseId, "x");
  // No override: the old behavior.
  assert.equal(h2hCategories({ HR: 3 }, { HR: 5 }, ["HR"]).perCategory[0].winner, "b");
});

test("validateCustomCats: keys, labels, formulas, duplicates", () => {
  assert.equal(validateCustomCats(settings.scoring.customCats), null);
  assert.equal(validateCustomCats(undefined), null);
  assert.match(String(validateCustomCats([{ key: "HR", label: "x", formula: "HR" }])), /built-in/);
  assert.match(String(validateCustomCats([{ key: "lower", label: "x", formula: "HR" }])), /capital/);
  assert.match(String(validateCustomCats([{ key: "TOOLONGKEY123", label: "x", formula: "HR" }])), /capital/);
  assert.match(String(validateCustomCats([{ key: "AA", label: "a", formula: "HR" }, { key: "AA", label: "b", formula: "R" }])), /duplicate/);
  assert.match(String(validateCustomCats([{ key: "AA", label: "", formula: "HR" }])), /label/);
  assert.match(String(validateCustomCats([{ key: "AA", label: "a", formula: "HR + NOPE" }])), /Unknown stat NOPE/);
  assert.match(String(validateCustomCats([{ key: "AA", label: "a", formula: "HR +" }])), /AA/);
  assert.match(String(validateCustomCats([{ key: "AA", label: "a", formula: "HR", precision: 9 }])), /precision/);
  assert.equal(validateLowerIsBetter(["ERA", "HR"]), null);
  assert.ok(validateLowerIsBetter("ERA"));
  // A bad row saved before a rule is skipped by the engine, never thrown.
  const ctx = scoringContext({ scoring: { customCats: [{ key: "BAD", label: "b", formula: "HR +" }, { key: "OK", label: "o", formula: "HR * 2" }] } });
  assert.equal(ctx.custom.has("BAD"), false);
  assert.equal(derivedStat("OK", { HR: 2 }, ctx), 4);
});

test("Lower Wins override: a category added later keeps its default direction", () => {
  // No override saved: the defaults apply, nothing to write.
  assert.equal(lowerAfterAdd(null, "L"), null);
  // The commissioner once touched the toggle, saving ["ERA","WHIP"]; adding L later must not make losses win.
  const next = lowerAfterAdd(["ERA", "WHIP"], "L");
  assert.ok(isLowerBetter("L", scoringContext({ lowerIsBetter: next ?? undefined })));
  // A higher-wins stat adds nothing; a key already listed is not doubled.
  assert.deepEqual(lowerAfterAdd(["ERA"], "HR"), ["ERA"]);
  assert.deepEqual(lowerAfterAdd(["ERA", "L"], "L"), ["ERA", "L"]);
});

test("every catalog stat sits in a group on its own side", async () => {
  const { HITTING_GROUPS, PITCHING_GROUPS } = await import("./statCatalog");
  for (const s of STAT_CATALOG) {
    const side: readonly string[] = s.pitcher ? PITCHING_GROUPS : HITTING_GROUPS;
    assert.ok(side.includes(s.group), `${s.key} has group ${s.group}`);
  }
});

test("isStatAvailable waits for fromSeason", async () => {
  const { isStatAvailable } = await import("./statCatalog");
  assert.equal(isStatAvailable("HR", 2026), true);
  assert.equal(isStatAvailable("HR_DIST", 2026), true);
  assert.equal(isStatAvailable("NOPE", 2027), false);
});

test("P6: a custom category keyed like a later ledger stat scores its formula in points, as in categories", () => {
  const s = { scoring: { weights: { IR: 1 }, customCats: [{ key: "IR", label: "Ironman", formula: "OUTS/3" }] } };
  const ctx = scoringContext(s);
  const line = { OUTS: 9, IR: 2 };
  assert.equal(derivedStat("IR", line, ctx), 3);
  assert.equal(pointsScore(line, s.scoring.weights, ctx), 3);
  // Without the league's custom category the stored stat scores.
  assert.equal(pointsScore(line, s.scoring.weights), 2);
});

test("pointsScoreRaw is pointsScore before its one rounding", () => {
  const w = { IP: 1, K_P: 1 };
  assert.equal(pointsScoreRaw({ OUTS: 1 }, w), 1 / 3);
  assert.equal(pointsScore({ OUTS: 1 }, w), 0.33);
  assert.equal(roundPoints(pointsScoreRaw({ OUTS: 7 }, w) * 1.5), 3.5, "a multiplier on the raw value, rounded once");
});
