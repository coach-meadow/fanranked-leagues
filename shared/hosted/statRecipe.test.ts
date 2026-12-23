import { test } from "node:test";
import assert from "node:assert/strict";
import { RECIPE_TEMPLATES, blankRecipe, builtinTwin, formulaRecipe, recipeFormula, recipeStats, recipeWords, sampleCheck, statProblem, suggestStatKey, cleanStatKey, type Recipe } from "./statRecipe";
import { SAMPLE_STAT_LINE, STAT_BY_KEY } from "./statCatalog";
import { derivedStat } from "./scoringFormats";

const sum = (...terms: [1 | -1, number, string][]): Recipe => ({ ...blankRecipe(true), shape: "sum", top: terms.map(([sign, coef, key]) => ({ sign, coef, key })) });

test("recipe to formula: rows of plus and minus, multipliers, and a sum over a sum", () => {
  assert.equal(recipeFormula(sum([1, 1, "W"], [1, 1, "QS"])), "W + QS");
  assert.equal(recipeFormula(sum([1, 1, "SV"], [1, 0.5, "HLD"])), "SV + 0.5 * HLD");
  assert.equal(recipeFormula(sum([-1, 1, "BB_P"], [1, 1, "K_P"])), "-BB_P + K_P");
  assert.equal(recipeFormula(sum([1, 1, "K_P"], [1, -2, "BB_P"])), "K_P - 2 * BB_P", "a negative multiplier flips the sign");
  const div: Recipe = { ...blankRecipe(true), shape: "divide", top: [{ sign: 1, coef: 1, key: "H_P" }, { sign: 1, coef: 1, key: "BB_P" }], bottom: [{ sign: 1, coef: 1, key: "IP" }] };
  assert.equal(recipeFormula(div), "(H_P + BB_P) / IP");
  assert.equal(recipeFormula({ ...div, top: [{ sign: 1, coef: 1, key: "K_P" }], bottom: [{ sign: 1, coef: 1, key: "TBF" }] }), "K_P / TBF");
  assert.equal(recipeFormula({ ...div, shape: "type", text: "  (K_P - BB_P) / TBF " }), "(K_P - BB_P) / TBF");
});

test("formula to recipe round-trips every plain sum and sum over a sum; anything else opens as Type It", () => {
  for (const f of ["W + QS", "SV + 0.5 * HLD", "R + RBI - HR", "K_P / TBF", "(H_P + BB_P + HBP_P) / IP", "-BB_P + K_P", "K_P - 2 * BB_P"]) {
    const r = formulaRecipe(f, true);
    assert.notEqual(r.shape, "type", f);
    assert.equal(recipeFormula(r), f, f);
  }
  assert.equal(formulaRecipe("SV+HLD*0.5", true).top[1].coef, 0.5);
  assert.equal(formulaRecipe("-(SV + HLD)", true).top.every((t) => t.sign === -1), true);
  for (const f of ["W + QS / 2", "2 * 3 * K_P", "(R + 1) / PA", "K_P * BB_P", "((R + RBI) / PA) / AB", "W +"]) {
    const r = formulaRecipe(f, true);
    assert.equal(r.shape, "type", f);
    assert.equal(r.text, f);
  }
});

test("a recipe that equals a built-in stat names it", () => {
  const twin = (r: Recipe) => builtinTwin(r)?.key ?? null;
  assert.equal(twin(sum([1, 1, "W"], [1, 1, "QS"])), "WQS");
  assert.equal(twin(sum([1, 1, "QS"], [1, 1, "W"])), "WQS");
  assert.equal(twin(sum([1, 1, "SV"], [1, 1, "HLD"])), "SVHD");
  assert.equal(twin(sum([1, 1, "SB"], [-1, 1, "CS_B"])), "NSB");
  assert.equal(twin(sum([1, 1, "W"], [-1, 1, "L"])), "NW");
  assert.equal(twin(sum([1, 1, "SV"], [-1, 1, "BS"])), "NSV");
  assert.equal(twin(sum([1, 1, "SV"], [1, 1, "HLD"], [-1, 1, "BS"])), "NSVH");
  assert.equal(twin(sum([1, 1, "SV"], [1, 0.5, "HLD"])), null, "a multiplier makes it a different stat");
  assert.equal(twin(sum([1, 1, "W"], [1, 1, "QS"], [1, 1, "SV"])), null);
  assert.equal(twin({ ...sum([1, 1, "W"], [1, 1, "QS"]), shape: "divide" }), null);
  assert.equal(builtinTwin(sum([1, 1, "W"], [1, 1, "QS"]))!.name, "Wins Plus Quality Starts");
});

test("words and the sample week: each row's part and the total, or the plain error", () => {
  assert.equal(recipeWords(sum([1, 1, "SV"], [1, 0.5, "HLD"])), "Saves + 0.5 × Holds");
  assert.equal(recipeWords(formulaRecipe("(H_P + BB_P) / IP", true)), "Hits Allowed + Walks Allowed, divided by Innings Pitched");
  const c = sampleCheck(sum([1, 1, "SV"], [1, 0.5, "HLD"]));
  assert.ok(c.ok);
  if (c.ok) {
    assert.equal(c.value, SAMPLE_STAT_LINE.SV + 0.5 * SAMPLE_STAT_LINE.HLD);
    assert.deepEqual(c.top.map((t) => t.value), [SAMPLE_STAT_LINE.SV, 0.5 * SAMPLE_STAT_LINE.HLD]);
  }
  const d = sampleCheck(formulaRecipe("(H_P + BB_P + HBP_P) / IP", true));
  assert.ok(d.ok && Math.abs((d.value ?? 0) - (52 + 18 + 2) / derivedStat("IP", SAMPLE_STAT_LINE)!) < 1e-9);
  assert.ok(d.ok && d.bottom.length === 1 && d.bottom[0].stat === 60);
  const bad = sampleCheck({ ...blankRecipe(true), shape: "type", text: "K_P - NOPE" });
  assert.deepEqual(bad.ok ? null : bad.error, "Unknown stat NOPE");
  const empty = sampleCheck({ ...blankRecipe(true), shape: "type", text: "" });
  assert.equal(empty.ok, false);
});

test("templates: each writes the formula the spec names, on its own side, and checks clean", () => {
  const byLabel = Object.fromEntries(RECIPE_TEMPLATES.map((t) => [t.label, t]));
  assert.equal(recipeFormula(byLabel["Wins + Quality Starts"].recipe), "W + QS");
  assert.equal(recipeFormula(byLabel["Saves + Half Holds"].recipe), "SV + 0.5 * HLD");
  assert.equal(recipeFormula(byLabel["Baserunners per Inning"].recipe), "(H_P + BB_P + HBP_P) / IP");
  assert.equal(byLabel["Baserunners per Inning"].lowerIsBetter, true);
  assert.equal(recipeFormula(byLabel["Runs Produced"].recipe), "R + RBI - HR");
  assert.equal(byLabel["Strikeouts per PA"].lowerIsBetter, true);
  assert.equal(RECIPE_TEMPLATES.filter((t) => t.pitcher).length, 5);
  for (const t of RECIPE_TEMPLATES) {
    assert.ok(sampleCheck(t.recipe).ok, t.label);
    const keys = t.recipe.shape === "divide" ? [...t.recipe.top, ...t.recipe.bottom] : t.recipe.top;
    for (const k of keys) assert.equal(STAT_BY_KEY.get(k.key)!.pitcher, t.pitcher, `${t.label} ${k.key}`);
  }
});

test("row selects list the side's stats for the season, by group", () => {
  const pit = recipeStats(true, 2027);
  assert.equal(pit[0].group, "Results");
  assert.ok(pit.flatMap((g) => g.stats).every((s) => s.pitcher));
  assert.ok(recipeStats(false, 2027).flatMap((g) => g.stats).some((s) => s.key === "CS_B"));
});

test("short name: initials, a number past a taken one, never a built-in", () => {
  assert.equal(suggestStatKey("Runs Produced"), "RP");
  assert.equal(suggestStatKey("Wins Plus Quality Starts"), "W+QS", "Plus becomes a plus sign");
  assert.equal(suggestStatKey("Bases"), "BASE", "four letters at most");
  assert.equal(suggestStatKey("Total Bases Plus Walks Plus Steals"), "TB+W", "plus signs count toward the four");
  assert.equal(suggestStatKey("Wins Quality Starts Holds Saves", ["WQSH"]), "WQS2", "the number takes the fourth place");
  assert.equal(suggestStatKey("Strikeouts Minus Walks", ["SMW"]), "SMW2");
  assert.equal(suggestStatKey("Home Runs"), "HR2", "HR is a built-in stat");
  assert.equal(suggestStatKey("  "), "");
  assert.equal(suggestStatKey("9 Innings"), "I", "a key starts with a letter");
});

test("statProblem: a name, a valid short name, a recipe, then the league's custom stat checks", () => {
  const ok = { key: "RP", label: "Runs Produced", formula: "R + RBI - HR" };
  assert.equal(statProblem(ok, []), null);
  assert.match(statProblem({ ...ok, label: " " }, [])!, /name/);
  assert.match(statProblem({ ...ok, key: "rp" }, [])!, /short name/);
  assert.match(statProblem({ ...ok, formula: "" }, [])!, /recipe/);
  assert.match(statProblem(ok, [{ ...ok }])!, /duplicate/);
  assert.match(statProblem({ ...ok, key: "HR" }, [])!, /built-in/);
});

test("short name: four characters at most, plus signs allowed and counted", () => {
  const ok = { key: "W+QS", label: "Wins Plus Quality Starts", formula: "W + QS" };
  assert.equal(statProblem(ok, []), null);
  assert.equal(statProblem({ ...ok, key: "+W+Q+S+" }, [])!.includes("short name"), true, "starts with a letter");
  assert.equal(statProblem({ ...ok, key: "HR+" }, []), null);
  assert.match(statProblem({ ...ok, key: "W+QS+" }, [])!, /up to 4/);
  assert.match(statProblem({ ...ok, key: "WPQSX" }, [])!, /up to 4/);
  assert.match(statProblem({ ...ok, key: "W_QS" }, [])!, /up to 4/);
  assert.equal(statProblem({ ...ok, key: "WINSQS" }, [], true), null, "a stat saved before the cap keeps its name");
  assert.equal(cleanStatKey("w+qs extra"), "W+QS", "stops at the fourth character");
  assert.equal(cleanStatKey("ab_cdef"), "ABCD");
  assert.equal(cleanStatKey("a+b+c+d+e"), "A+B+");
  assert.equal(suggestStatKey("Home Run Plus", []), "HRP", "a trailing Plus is a word, not a sign");
});
