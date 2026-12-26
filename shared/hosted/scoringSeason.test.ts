import { test } from "node:test";
import assert from "node:assert/strict";
import { scoringSeasonProblem, unknownScoringKeyProblem, derivedStat } from "./scoringFormats";
import { STAT_BY_KEY, EXTENDED_BOX_FROM_SEASON, isStatAvailable } from "./statCatalog";

const NEW_2027 = ["GO_B", "AO_B", "PKO_B", "CH", "CS_C", "PB", "GOAO_B", "MHG", "CYC", "GSH", "WOH",
  "IR", "IRS", "SB_P", "CS_P", "PKO_P", "GO_P", "AO_P", "STR", "AB_P", "GOAO_P", "IRS_PCT", "STR_PCT", "OAVG", "RW", "NH", "PG", "QA", "QA3", "2B_P", "3B_P", "TB_P", "SB_C", "CS_PCT_C", "GIDP_P"];

test("the 2027 stats carry fromSeason 2027 and wait for it", () => {
  assert.equal(EXTENDED_BOX_FROM_SEASON, 2027);
  for (const k of NEW_2027) {
    assert.equal(STAT_BY_KEY.get(k)?.fromSeason, 2027, k);
    assert.equal(isStatAvailable(k, 2026), false, k);
    assert.equal(isStatAvailable(k, 2027), true, k);
  }
  for (const k of ["MHG", "CYC", "GSH", "WOH"]) assert.equal(STAT_BY_KEY.get(k)?.group, "Game Feats");
  for (const k of ["RW", "NH", "PG"]) assert.equal(STAT_BY_KEY.get(k)?.group, "Game Feats");
  // Quality appearances sit with wins and quality starts, pitching stats that win high.
  for (const k of ["QA", "QA3"]) assert.deepEqual([STAT_BY_KEY.get(k)?.group, STAT_BY_KEY.get(k)?.pitcher, STAT_BY_KEY.get(k)?.lower ?? false, STAT_BY_KEY.get(k)?.source], ["Results", true, false, "feed"], k);
  for (const k of ["IRS", "SB_P", "IRS_PCT", "OAVG", "2B_P", "3B_P", "TB_P"]) assert.equal(STAT_BY_KEY.get(k)?.lower, true, k);
  for (const k of ["2B_P", "3B_P", "TB_P"]) assert.deepEqual([STAT_BY_KEY.get(k)?.group, STAT_BY_KEY.get(k)?.pitcher], ["Run Prevention", true], k);
  // A catcher's steals against win low and his caught stealing rate wins high, with the fielding stats on the hitting side.
  assert.deepEqual([STAT_BY_KEY.get("SB_C")?.group, STAT_BY_KEY.get("SB_C")?.pitcher, STAT_BY_KEY.get("SB_C")?.lower], ["Fielding", false, true]);
  assert.deepEqual([STAT_BY_KEY.get("CS_PCT_C")?.group, STAT_BY_KEY.get("CS_PCT_C")?.pitcher, STAT_BY_KEY.get("CS_PCT_C")?.lower ?? false], ["Fielding", false, false]);
  // Double plays a pitcher gets win high.
  assert.deepEqual([STAT_BY_KEY.get("GIDP_P")?.group, STAT_BY_KEY.get("GIDP_P")?.pitcher, STAT_BY_KEY.get("GIDP_P")?.lower ?? false], ["Batted Balls", true, false]);
});

test("derived 2027 rates read summed components, null on a zero denominator", () => {
  assert.equal(derivedStat("GOAO_B", { GO_B: 6, AO_B: 4 }), 1.5);
  assert.equal(derivedStat("GOAO_P", { GO_P: 9, AO_P: 6 }), 1.5);
  assert.equal(derivedStat("IRS_PCT", { IR: 8, IRS: 2 }), 0.25);
  assert.equal(derivedStat("STR_PCT", { STR: 64, PC: 100 }), 0.64);
  assert.equal(derivedStat("OAVG", { H_P: 5, AB_P: 20 }), 0.25);
  // Total bases allowed: 9 hits, 2 of them doubles, 1 a triple, 2 home runs = 4 singles + 4 + 3 + 8 = 19.
  assert.equal(derivedStat("TB_P", { H_P: 9, "2B_P": 2, "3B_P": 1, HR_P: 2 }), 19);
  assert.equal(derivedStat("TB_P", { H_P: 3 }), 3, "all singles");
  assert.equal(derivedStat("TB_P", {}), 0);
  // A catcher who threw out 3 of the 12 runners who tried: 3 caught, 9 safe.
  assert.equal(derivedStat("CS_PCT_C", { CS_C: 3, SB_C: 9 }), 0.25);
  assert.equal(derivedStat("CS_PCT_C", { SB_C: 2 }), 0);
  for (const k of ["GOAO_B", "GOAO_P", "IRS_PCT", "STR_PCT", "OAVG", "CS_PCT_C"]) assert.equal(derivedStat(k, {}), null, k);
});

test("scoringSeasonProblem: categories, weights and formulas wait for the league's season", () => {
  assert.match(scoringSeasonProblem({ categories: ["R", "MHG"] }, 2026) ?? "", /Multi-Hit Games counts from the 2027 season; this league plays 2026/);
  assert.match(scoringSeasonProblem({ weights: { HR: 4, GSH: 2 } }, 2026) ?? "", /Grand Slams/);
  assert.match(scoringSeasonProblem({ customCats: [{ key: "QUAL", formula: "IRS / IR" }] }, 2026) ?? "", /your stat QUAL: Inherited Runners Scored counts/);
  assert.equal(scoringSeasonProblem({ categories: ["MHG", "OAVG"], weights: { GSH: 2 }, customCats: [{ key: "QUAL", formula: "irs / ir" }] }, 2027), null);
  assert.equal(scoringSeasonProblem({ categories: ["R", "FIP", "WOBA"] }, 2026), null, "math-only stats work every season");
  assert.equal(scoringSeasonProblem(null, 2026), null);
  assert.equal(scoringSeasonProblem({ categories: ["MHG"] }, null), null);
});

test("scoringSeasonProblem: what the league already holds is not refused again (an imported No-Hitters category)", () => {
  const saved = { categories: ["R", "NH"], weights: { NH: 5 } };
  assert.equal(scoringSeasonProblem({ categories: ["R", "NH", "HR"], weights: { NH: 5 } }, 2026, saved), null);
  assert.match(scoringSeasonProblem({ categories: ["R", "NH", "PG"] }, 2026, saved) ?? "", /Perfect Games/);
});

test("unknownScoringKeyProblem: a category or point value for a stat nothing scores is refused, not scored as 0 for everyone", () => {
  assert.match(unknownScoringKeyProblem({ categories: ["R", "K"] }) ?? "", /K is not a stat this league can score/);
  assert.match(unknownScoringKeyProblem({ weights: { HR: 4, SO: 1 } }) ?? "", /SO is not a stat this league can score/);
  assert.equal(unknownScoringKeyProblem({ categories: ["R", "K_P", "HR_DIST", "OPS"], weights: { HR: 4, IP: 3 } }), null);
  // A league's own stat counts, and what the league already holds is not refused again.
  assert.equal(unknownScoringKeyProblem({ categories: ["R", "XAB"], customCats: [{ key: "XAB", formula: "XBH / AB" }] }), null);
  assert.equal(unknownScoringKeyProblem({ categories: ["R", "K", "HR"], weights: { K: 1 } }, { categories: ["R", "K"], weights: { K: 1 } }), null);
  assert.equal(unknownScoringKeyProblem(null), null);
});
