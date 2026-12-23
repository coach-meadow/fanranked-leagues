// C1 (sparse lines read NaN), C2 (K/BB with no walks),
// C3 (the innings minimum voids every pitching rate) and C6 (pool views follow the league's own direction).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  derivedStat, categoryValue, categoryWinner, h2hCategories, rotoStandings, scoringContext,
  bestCategoryValue, beatsCategoryValue, poolCategoryScale, type StatLine,
} from "./scoringFormats";
import { categoriesVsMedian, medianOf } from "./scoringExtras";
import { RATE_PITCHING, ratePitchingCats, resolveRules, underIpMinimum } from "./rules";

// The ledger never stores a zero, so a 0-for-4 day has AB and no H key.
const OH_FOR_FOUR = { AB: 4, PA: 4, K_B: 2 };

test("C1: a line with at-bats and no hits reads .000, never NaN, in every derived rate", () => {
  assert.equal(derivedStat("AVG", OH_FOR_FOUR), 0);
  assert.equal(derivedStat("SLG", OH_FOR_FOUR), 0);
  assert.equal(derivedStat("ISO", OH_FOR_FOUR), 0);
  assert.equal(derivedStat("OBP", OH_FOR_FOUR), 0);
  assert.equal(derivedStat("OPS", OH_FOR_FOUR), 0);
  // A pitcher line with outs and nothing else.
  for (const k of ["ERA", "WHIP", "K9", "H9", "BB9", "HR9"]) assert.equal(derivedStat(k, { OUTS: 3 }), 0, k);
  // No derived stat ever returns NaN or Infinity from a sparse or junk line.
  const junk = { AB: 4, H: Number.NaN, OUTS: 3, BB_P: Number.NaN } as Record<string, number>;
  for (const k of ["AVG", "OBP", "SLG", "OPS", "ISO", "BABIP", "ERA", "WHIP", "K9", "KBB", "FIP", "HR", "XYZ"]) {
    const v = derivedStat(k, junk);
    assert.ok(v == null || Number.isFinite(v), `${k} read ${v}`);
  }
});

test("C1: the 0-for-4 side loses AVG in head-to-head, ranks last in roto and loses to the median", () => {
  const good = { AB: 30, H: 6 };
  const h = h2hCategories(good, OH_FOR_FOUR, ["AVG"]);
  assert.equal(h.perCategory[0].winner, "a");
  assert.equal(h.perCategory[0].b, 0);
  const ro = rotoStandings([{ franchiseId: "A", totals: { AB: 30, H: 9 } }, { franchiseId: "B", totals: OH_FOR_FOUR }, { franchiseId: "C", totals: good }], ["AVG"]);
  assert.deepEqual(Object.fromEntries(ro.categories.AVG.map((l) => [l.franchiseId, l.points])), { A: 3, C: 2, B: 1 });
  const med = categoriesVsMedian(new Map<string, StatLine>([["A", { AB: 30, H: 9 }], ["B", OH_FOR_FOUR], ["C", good]]), ["AVG"]);
  assert.equal(med.sides.get("B")!.perCategory[0].outcome, "l");
});

test("C1: a NaN value never wins a category", () => {
  assert.equal(categoryWinner("AVG", 0.2, Number.NaN), "a");
  assert.equal(categoryWinner("AVG", Number.NaN, 0.2), "b");
  assert.equal(categoryWinner("AVG", Number.NaN, Number.NaN), "tie");
  assert.equal(categoryWinner("ERA", Number.NaN, 4.5), "b");
  assert.equal(medianOf([Number.NaN, 1, 3]), 2);
});

test("C2: K/BB with strikeouts and no walks is the best value: it wins, and two of them tie", () => {
  const clean = { OUTS: 18, K_P: 9, ER: 1, H_P: 4 }; // 0 BB_P: the ledger stores no key
  const walky = { OUTS: 18, K_P: 4, BB_P: 4, ER: 3, H_P: 6 };
  assert.equal(derivedStat("KBB", clean), null, "tables still show no rate");
  assert.equal(categoryValue("KBB", clean), Infinity);
  assert.equal(h2hCategories(clean, walky, ["KBB"]).perCategory[0].winner, "a");
  assert.equal(h2hCategories(walky, clean, ["KBB"]).perCategory[0].winner, "b");
  assert.equal(h2hCategories(clean, { ...clean }, ["KBB"]).perCategory[0].winner, "tie");
  const ro = rotoStandings([{ franchiseId: "A", totals: walky }, { franchiseId: "B", totals: clean }, { franchiseId: "C", totals: { OUTS: 9, K_P: 2, BB_P: 1 } }], ["KBB"]);
  assert.deepEqual(Object.fromEntries(ro.categories.KBB.map((l) => [l.franchiseId, l.points])), { B: 3, C: 2, A: 1 });
  const tie = rotoStandings([{ franchiseId: "A", totals: clean }, { franchiseId: "B", totals: { ...clean } }, { franchiseId: "C", totals: walky }], ["KBB"]);
  assert.deepEqual(Object.fromEntries(tie.categories.KBB.map((l) => [l.franchiseId, l.points])), { A: 2.5, B: 2.5, C: 1 });
  const med = categoriesVsMedian(new Map<string, StatLine>([["A", walky], ["B", clean], ["C", { OUTS: 9, K_P: 2, BB_P: 1 }]]), ["KBB"]);
  assert.equal(med.medians.KBB, 2);
  assert.equal(med.sides.get("B")!.perCategory[0].outcome, "w");
  // No strikeouts and no walks stays no value, and loses to any staff with one.
  assert.equal(categoryValue("KBB", { OUTS: 3 }), null);
  assert.equal(h2hCategories({ OUTS: 3 }, walky, ["KBB"]).perCategory[0].winner, "b");
});

test("C2: BB/K with walks and no strikeouts is the best value (BB/K wins high)", () => {
  const patient = { AB: 20, H: 5, BB: 4 }, free = { AB: 20, H: 5, BB: 2, K_B: 4 };
  assert.equal(derivedStat("BB_PER_K", patient), null);
  assert.equal(categoryValue("BB_PER_K", patient), Infinity);
  assert.equal(h2hCategories(patient, free, ["BB_PER_K"]).perCategory[0].winner, "a");
  assert.equal(categoryValue("BB_PER_K", { AB: 4 }), null);
});

test("C3: the innings minimum voids every pitching rate category, catalog and custom", () => {
  for (const k of ["ERA", "WHIP", "K9", "BB9", "H9", "HR9", "KBB", "FIP", "KPCT_P", "OAVG", "OOBP"]) assert.ok(RATE_PITCHING.includes(k), k);
  for (const k of ["K_P", "W", "SV", "IP", "K_MINUS_BB", "AVG", "OBP"]) assert.ok(!RATE_PITCHING.includes(k), k);
  const ctx = scoringContext({ customCats: [
    { key: "KPERBB", label: "K per Walk", formula: "K_P / (BB_P + 1)", pitcher: true },
    { key: "ERAX", label: "ERA Plus", formula: "ERA + 1", pitcher: true, lowerIsBetter: true },
    { key: "KW", label: "K Plus W", formula: "K_P + W", pitcher: true },
    { key: "HPER", label: "Hits per AB", formula: "H / AB" },
  ] });
  const voided = ratePitchingCats(ctx);
  assert.ok(voided.includes("KPERBB") && voided.includes("ERAX"), "custom pitcher rates are voided");
  assert.ok(!voided.includes("KW") && !voided.includes("HPER"), "custom counts and hitter rates are not");

  const rules = resolveRules({ ipMinimum: 10 });
  const tiny = { OUTS: 3, K_P: 3 }; // one perfect inning
  const real = { OUTS: 60, K_P: 20, BB_P: 6, H_P: 15, ER: 7, HR_P: 2, TBF: 80, AB_P: 72 };
  assert.equal(underIpMinimum(tiny, rules), true);
  const cats = ["ERA", "WHIP", "K9", "BB9", "H9", "HR9", "FIP", "KPCT_P", "OAVG", "KPERBB", "K_P"];
  const res = h2hCategories(tiny, real, cats, ctx, { a: ratePitchingCats(ctx) });
  for (const c of res.perCategory) assert.equal(c.winner, "b", c.cat);
  assert.ok(res.perCategory.filter((c) => c.cat !== "K_P").every((c) => c.a == null), "every rate reads null for the short staff");
});

test("C6: pool views follow the league's own lower-wins list", () => {
  const ctx = scoringContext({ lowerIsBetter: ["HR"] });
  assert.equal(bestCategoryValue("HR", [3, 1, null, 5], ctx), 1, "HR wins low in this league");
  assert.equal(bestCategoryValue("HR", [3, 1, 5]), 5, "the default is the most");
  assert.equal(bestCategoryValue("ERA", [3.1, 2.4], scoringContext({ lowerIsBetter: [] })), 3.1, "a league that wins ERA high");
  assert.equal(bestCategoryValue("HR", [null, Number.NaN]), null);
  const pool = [{ v: 0 }, { v: 10 }, { v: 5 }];
  const scaledLeague = poolCategoryScale(["HR"], pool, (r) => r.v, ctx);
  assert.equal(scaledLeague("HR", 0), 1);
  assert.equal(scaledLeague("HR", 10), 0);
  const scaledDefault = poolCategoryScale(["HR"], pool, (r) => r.v);
  assert.equal(scaledDefault("HR", 10), 1);
  assert.equal(scaledDefault("HR", null), 0);
  const custom = scoringContext({ customCats: [{ key: "BADS", label: "Bad Stuff", formula: "K_B + CS_B", lowerIsBetter: true }] });
  assert.equal(poolCategoryScale(["BADS"], pool, (r) => r.v, custom)("BADS", 0), 1, "a custom lower-wins category scales low as best");
});

test("beatsCategoryValue: a strictly better value takes the mark, a tie keeps it (the record book's test)", () => {
  assert.equal(beatsCategoryValue(3, null, false), true, "no mark yet");
  assert.equal(beatsCategoryValue(3, undefined, true), true, "no mark yet, lower wins");
  assert.equal(beatsCategoryValue(4, 3, false), true, "higher wins a normal category");
  assert.equal(beatsCategoryValue(2, 3, false), false, "lower loses a normal category");
  assert.equal(beatsCategoryValue(2, 3, true), true, "lower wins a lower-is-better category");
  assert.equal(beatsCategoryValue(4, 3, true), false, "higher loses a lower-is-better category");
  for (const lower of [false, true]) assert.equal(beatsCategoryValue(3, 3, lower), false, "a tie keeps the standing mark");
});

test("beatsCategoryValue folded over a pool ends on bestCategoryValue's value", () => {
  const ctx = (lower: boolean) => scoringContext({ lowerIsBetter: lower ? ["HR"] : [] });
  for (const pool of [[3, 1, 2], [2.5, 2.5], [0.5, -1, 4], [7]]) {
    for (const lower of [false, true]) {
      let best: number | null = null;
      for (const v of pool) if (beatsCategoryValue(v, best, lower)) best = v;
      assert.equal(best, bestCategoryValue("HR", pool, ctx(lower)), `${JSON.stringify(pool)} lower=${lower}`);
    }
  }
});
