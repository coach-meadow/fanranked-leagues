import { test } from "node:test";
import assert from "node:assert/strict";
import { pickerSides, afterCategoryAdd, categoriesFull, categorySummary, lowerAfterSet, afterCustomCatsChange, afterCustomCatAdded, afterCustomCatsEdit, YOUR_STATS, type PickerInput } from "./statPicker";
import { ALL_CATEGORIES } from "./setup";
import { DEFAULT_POINTS_WEIGHTS, MAX_CATEGORIES } from "./scoringFormats";
import { HITTING_GROUPS, PITCHING_GROUPS, STAT_CATALOG, STAT_BY_KEY } from "./statCatalog";

const base = (over: Partial<PickerInput> = {}): PickerInput => ({ season: 2027, showAll: false, query: "", standard: ALL_CATEGORIES, picked: [], customCats: [], ...over });
const keys = (groups: { stats: { key: string }[] }[]) => groups.flatMap((g) => g.stats.map((s) => s.key));
const all = (r: ReturnType<typeof pickerSides>) => [...keys(r.hitting), ...keys(r.pitching)];

test("default view: the standard set, split by side, in standard order, as one unlabeled list per side", () => {
  const r = pickerSides(base());
  assert.deepEqual(all(r).sort(), [...ALL_CATEGORIES].sort());
  assert.equal(r.hitting.length, 1);
  assert.equal(r.hitting[0].name, null);
  assert.deepEqual(keys(r.hitting), ALL_CATEGORIES.filter((k) => !STAT_BY_KEY.get(k)!.pitcher));
  assert.ok(keys(r.pitching).every((k) => STAT_BY_KEY.get(k)!.pitcher));
  assert.equal(r.count, ALL_CATEGORIES.length);
  const k = r.pitching[0].stats.find((s) => s.key === "K_P")!;
  assert.equal(k.short, "K");
  assert.equal(k.name, "Strikeouts (Pitching)");
});

test("default view adds picks from outside the standard set, then the league's custom stats", () => {
  const customCats = [{ key: "KBBP", label: "Strikeouts Minus Walks", formula: "K_P - BB_P", pitcher: true }, { key: "RP", label: "Runs Produced", formula: "R + RBI - HR" }];
  const r = pickerSides(base({ picked: ["R", "CS_B", "L"], customCats }));
  const hit = keys(r.hitting);
  assert.ok(hit.indexOf("CS_B") > hit.indexOf("OPS"), "a pick outside the standard set follows it");
  assert.equal(hit[hit.length - 1], "RP");
  assert.ok(keys(r.pitching).includes("L"));
  const kbb = r.pitching[0].stats.find((s) => s.key === "KBBP")!;
  assert.deepEqual({ custom: kbb.custom, short: kbb.short, name: kbb.name }, { custom: true, short: "KBBP", name: "Strikeouts Minus Walks" });
});

test("Show All Stats: every category stat the season can score, by catalog group in order", () => {
  const r = pickerSides(base({ showAll: true }));
  const offered = STAT_CATALOG.filter((s) => s.category !== false);
  assert.equal(r.count, offered.length);
  assert.ok(!all(r).includes("OUTS"));
  const order = (groups: { name: string | null }[], ref: readonly string[]) => groups.map((g) => ref.indexOf(g.name!));
  const h = order(r.hitting, HITTING_GROUPS), p = order(r.pitching, PITCHING_GROUPS);
  assert.ok(h.every((i) => i >= 0) && h.every((v, i) => i === 0 || v > h[i - 1]));
  assert.ok(p.every((i) => i >= 0) && p.every((v, i) => i === 0 || v > p[i - 1]));
  assert.ok(r.hitting.find((g) => g.name === "Speed")!.stats.some((s) => s.key === "NSB"));
});

test("Show All puts the custom stats first under Your Stats", () => {
  const r = pickerSides(base({ showAll: true, customCats: [{ key: "WQS2", label: "Wins and Starts", formula: "W + QS", pitcher: true }] }));
  assert.equal(r.pitching[0].name, YOUR_STATS);
  assert.deepEqual(keys([r.pitching[0]]), ["WQS2"]);
  assert.ok(!r.hitting.some((g) => g.name === YOUR_STATS));
});

test("a search covers every stat whatever the toggle, by key, short name or name, case-insensitive", () => {
  const byName = pickerSides(base({ query: "caught", season: 2026 }));
  assert.deepEqual(all(byName), ["CS_B"]);
  assert.equal(byName.hitting[0].name, "Speed");
  assert.deepEqual(all(pickerSides(base({ query: "caught" }))).sort(), ["CS_B", "CS_C", "CS_P", "CS_PCT_C"]);
  assert.deepEqual(all(pickerSides(base({ query: "k/9" }))), ["K9"]);
  assert.deepEqual(all(pickerSides(base({ query: "BABIP", showAll: true }))), ["BABIP"]);
  const saves = all(pickerSides(base({ query: "saves" })));
  assert.ok(saves.includes("SV") && saves.includes("NSV") && saves.includes("SVHD"));
  assert.equal(pickerSides(base({ query: "zzz" })).count, 0);
  assert.deepEqual(all(pickerSides(base({ query: "minus walks", customCats: [{ key: "KBB2", label: "Strikeouts Minus Walks", formula: "K_P - BB_P", pitcher: true }] }))), ["KBB2", "K_MINUS_BB"]);
});

test("season filter: a stat that starts in a later season stays hidden unless already picked", () => {
  // The catalog grows (2027 box score fields); the rule is what matters, so pretend one stat starts in 2030.
  const def = STAT_BY_KEY.get("PC")!;
  const was = def.fromSeason;
  def.fromSeason = 2030;
  try {
    assert.ok(!all(pickerSides(base({ showAll: true }))).includes("PC"));
    assert.ok(!all(pickerSides(base({ query: "pitches" }))).includes("PC"));
    assert.ok(all(pickerSides(base({ showAll: true, season: 2030 }))).includes("PC"));
    assert.ok(all(pickerSides(base({ showAll: true, picked: ["PC"] }))).includes("PC"), "a picked stat can always be unpicked");
    assert.ok(all(pickerSides(base({ picked: ["PC"] }))).includes("PC"));
  } finally { def.fromSeason = was; }
});

test("points: components show too (H_P, BB_P) and OUTS never does; a weighted key from outside the defaults is listed", () => {
  const std = Object.keys(DEFAULT_POINTS_WEIGHTS);
  const r = pickerSides(base({ standard: std, picked: [...std, "SVHD"], components: true }));
  const shown = all(r);
  for (const k of std) assert.ok(shown.includes(k), k);
  assert.ok(shown.includes("SVHD"));
  const everything = all(pickerSides(base({ standard: std, picked: std, components: true, showAll: true })));
  assert.ok(everything.includes("IP") && !everything.includes("OUTS"));
});

test("a picked key the catalog does not know still shows, so it can be unpicked", () => {
  const r = pickerSides(base({ picked: ["K"] }));
  assert.ok(keys(r.pitching).includes("K"), "the legacy K reads as a pitching stat");
  assert.ok(all(pickerSides(base({ picked: ["K"], showAll: true }))).includes("K"));
});

test("afterCustomCatsChange drops a removed custom stat from the categories and the weights", () => {
  const a = { key: "AAA", label: "A", formula: "R + RBI" }, b = { key: "BBB", label: "B", formula: "W + QS", pitcher: true };
  const out = afterCustomCatsChange([a, b], [b], ["R", "AAA", "BBB"], { R: 1, AAA: 2, BBB: 1 });
  assert.deepEqual(out, { categories: ["R", "BBB"], weights: { R: 1, BBB: 1 } });
  assert.deepEqual(afterCustomCatsChange([a], [a, b], ["R"], { R: 1 }), { categories: ["R"], weights: { R: 1 } });
});

test("categoriesFull: a categories league is full at the most it can score (W009)", () => {
  assert.equal(categoriesFull(Array.from({ length: 19 }, (_, i) => `S${i}`)), false);
  assert.equal(categoriesFull(Array.from({ length: 20 }, (_, i) => `S${i}`)), true);
});

test("afterCustomCatAdded picks a new stat in a categories league and gives it a point in a points league", () => {
  assert.deepEqual(afterCustomCatAdded(false, "RP", ["R", "HR"], {}), { categories: ["R", "HR", "RP"] });
  assert.deepEqual(afterCustomCatAdded(false, "RP", ["R", "RP"], {}), { categories: ["R", "RP"] });
  const full = Array.from({ length: 20 }, (_, i) => `S${i}`);
  assert.deepEqual(afterCustomCatAdded(false, "RP", full, {}), { categories: full }, "never past the most a league can score");
  assert.deepEqual(afterCustomCatAdded(true, "RP", [], { R: 1 }), { weights: { R: 1, RP: 1 } });
  assert.deepEqual(afterCustomCatAdded(true, "RP", [], { RP: 3 }), { weights: { RP: 3 } });
});

test("afterCustomCatsEdit: an add picks the new stat, a removal drops it, an edit changes neither", () => {
  const a = { key: "AAA", label: "A", formula: "R + RBI" }, b = { key: "BBB", label: "B", formula: "W + QS", pitcher: true };
  assert.deepEqual(afterCustomCatsEdit(false, [a], [a, b], ["R", "AAA"], {}), { categories: ["R", "AAA", "BBB"] });
  assert.deepEqual(afterCustomCatsEdit(true, [a], [a, b], [], { AAA: 2 }), { weights: { AAA: 2, BBB: 1 } });
  assert.deepEqual(afterCustomCatsEdit(false, [a, b], [b], ["AAA", "BBB"], {}), { categories: ["BBB"] });
  assert.deepEqual(afterCustomCatsEdit(false, [a], [{ ...a, label: "A2" }], ["R"], {}), { categories: ["R"] });
});

test("afterCategoryAdd: one result carries the list and the saved Lower Wins list together", () => {
  // In the wizard the two halves went out as two updates from stale state and the pick was lost.
  assert.deepEqual(afterCategoryAdd(["R", "HR"], "ERA", ["WHIP"], []), { categories: ["R", "HR", "ERA"], lowerIsBetter: ["WHIP", "ERA"] });
  assert.deepEqual(afterCategoryAdd(["R"], "H", ["WHIP"], []), { categories: ["R", "H"], lowerIsBetter: ["WHIP"] });
  assert.deepEqual(afterCategoryAdd(["R"], "H", null, []), { categories: ["R", "H"] });
  assert.deepEqual(afterCategoryAdd(["R"], "KBB2", ["WHIP"], [{ key: "KBB2", label: "K Minus BB", formula: "K_P - BB_P", pitcher: true }]), { categories: ["R", "KBB2"] });
  assert.equal(afterCategoryAdd(["R"], "R", null, []), null);
  assert.equal(afterCategoryAdd(Array.from({ length: MAX_CATEGORIES }, (_, i) => `C${i}`), "H", null, []), null);
});

test("categorySummary: each pick by side with its direction; a flipped built-in is changed, a custom stat never is", () => {
  const custom = [{ key: "BRI", label: "Baserunners per Inning", formula: "(H_P + BB_P) / IP", pitcher: true, lowerIsBetter: true }];
  const s = categorySummary(["R", "HR", "ERA", "WHIP", "BRI", "SV"], custom, null);
  assert.deepEqual(s.hitting.map((r) => [r.key, r.lower]), [["R", false], ["HR", false]]);
  assert.deepEqual(s.pitching.map((r) => [r.key, r.lower, r.changed]), [["ERA", true, false], ["WHIP", true, false], ["BRI", true, false], ["SV", false, false]]);
  assert.equal(s.pitching.find((r) => r.key === "BRI")!.name, "Baserunners per Inning");
  assert.equal(s.changed, 0);
  const flipped = categorySummary(["R", "ERA"], [], ["R", "ERA"]);
  assert.deepEqual(flipped.hitting.map((r) => [r.key, r.lower, r.changed]), [["R", true, true]]);
  assert.equal(flipped.changed, 1);
});

test("lowerAfterSet: flips one built-in, keeps unscored entries, and goes back to null at the usual directions", () => {
  assert.deepEqual(lowerAfterSet(["R", "ERA"], [], null, "R", true), ["R", "ERA"]);
  assert.equal(lowerAfterSet(["R", "ERA"], [], ["R", "ERA"], "R", false), null);
  assert.deepEqual(lowerAfterSet(["R", "ERA"], [], ["ERA", "L"], "ERA", false), ["L"]);
  assert.deepEqual(lowerAfterSet(["R", "ERA"], [], null, "ERA", false), []);
});
