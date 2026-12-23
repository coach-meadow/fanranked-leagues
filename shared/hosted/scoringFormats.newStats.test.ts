import { test } from "node:test";
import assert from "node:assert/strict";
import {
  derivedStat, sumStatLines, rotoStandings, h2hCategories, pointsScore, scoringContext, isLowerBetter,
  seasonConstants, DEFAULT_SEASON_CONSTANTS,
} from "./scoringFormats";
import { STAT_BY_KEY, DEFAULT_LOWER_KEYS, KEYS_AFTER_CUSTOM_CATS } from "./statCatalog";

// Oct 5 2026: stats built from components every ledger game already has.

/** A sample week: a hitter line and a pitcher line together. */
const LINE = {
  AB: 100, H: 30, "2B": 6, "3B": 1, HR: 5, R: 18, RBI: 20, BB: 12, IBB: 2, HBP: 2, SF: 1, SB: 4, CS_B: 1, K_B: 24, PO: 40, A: 10, E: 2,
  W: 3, L: 1, SV: 4, SVO: 5, OUTS: 60, PC: 330, K_P: 25, BB_P: 7, HBP_P: 1, H_P: 15, HR_P: 2, TBF: 82,
};

const close = (a: number | null, b: number, msg?: string) => { assert.ok(a != null && Math.abs(a - b) < 1e-9, `${msg ?? ""} ${a} != ${b}`); };

test("new hitting stats from a sample line", () => {
  close(derivedStat("RPROD", LINE), 18 + 20 - 5);
  close(derivedStat("TOB", LINE), 30 + 12 + 2);
  close(derivedStat("SB_PCT", LINE), 4 / 5);
  close(derivedStat("BB_PER_K", LINE), 12 / 24);
  close(derivedStat("AB_PER_HR", LINE), 100 / 5);
  const tb = 30 + 6 + 2 * 1 + 3 * 5;
  close(derivedStat("RC", LINE), (30 + 12) * tb / (100 + 12));
  const singles = 30 - 6 - 1 - 5;
  const w = DEFAULT_SEASON_CONSTANTS.woba;
  close(derivedStat("WOBA", LINE), (0.691 * (12 - 2) + 0.722 * 2 + 0.882 * singles + 1.252 * 6 + 1.584 * 1 + 2.037 * 5) / (100 + 12 - 2 + 1 + 2));
  assert.deepEqual(w, { uBB: 0.691, HBP: 0.722, "1B": 0.882, "2B": 1.252, "3B": 1.584, HR: 2.037 });
  close(derivedStat("FPCT", LINE), 50 / 52);
});

test("new pitching stats from a sample line", () => {
  close(derivedStat("WIN_PCT", LINE), 3 / 4);
  close(derivedStat("SV_PCT", LINE), 4 / 5);
  close(derivedStat("PC_PER_IP", LINE), 330 / 20);
  close(derivedStat("K_MINUS_BB", LINE), 18);
  close(derivedStat("KPCT_P", LINE), 25 / 82);
  close(derivedStat("BBPCT_P", LINE), 7 / 82);
  close(derivedStat("KBBPCT_P", LINE), 18 / 82);
  close(derivedStat("OOBP", LINE), (15 + 7 + 1) / 82);
  close(derivedStat("FIP", LINE), (13 * 2 + 3 * (7 + 1) - 2 * 25) / 20 + 3.10);
  assert.equal(seasonConstants(2026).fip, 3.10, "a season without its own row reads the default");
  assert.equal(seasonConstants(null), DEFAULT_SEASON_CONSTANTS);
});

test("a zero denominator reads null, the way AVG does; counting stats read 0", () => {
  for (const k of ["SB_PCT", "BB_PER_K", "AB_PER_HR", "RC", "WOBA", "FPCT", "WIN_PCT", "SV_PCT", "PC_PER_IP", "KPCT_P", "BBPCT_P", "KBBPCT_P", "OOBP", "FIP"]) {
    assert.equal(derivedStat(k, {}), null, k);
  }
  for (const k of ["RPROD", "TOB", "K_MINUS_BB"]) assert.equal(derivedStat(k, {}), 0, k);
  assert.equal(derivedStat("AB_PER_HR", { AB: 30, HR: 0 }), null);
});

test("rates come from summed components, never an average of daily rates", () => {
  const a = { K_P: 10, TBF: 20, OUTS: 15, HR_P: 0, BB_P: 1 };
  const b = { K_P: 2, TBF: 30, OUTS: 18, HR_P: 2, BB_P: 3 };
  const t = sumStatLines([a, b]);
  close(derivedStat("KPCT_P", t), 12 / 50);
  assert.notEqual(derivedStat("KPCT_P", t), ((derivedStat("KPCT_P", a) ?? 0) + (derivedStat("KPCT_P", b) ?? 0)) / 2);
  close(derivedStat("FIP", t), (13 * 2 + 3 * 4 - 2 * 12) * 3 / 33 + 3.10);
});

test("catalog: groups, formats and lower-wins defaults for the new keys", () => {
  const want: Record<string, [string, string, boolean]> = {
    RPROD: ["Counting", "count", false], TOB: ["Counting", "count", false], SB_PCT: ["Speed", "pct", false],
    BB_PER_K: ["Rates", "rate2", false], AB_PER_HR: ["Rates", "rate2", true], RC: ["Rates", "count", false],
    WOBA: ["Rates", "rate3", false], FPCT: ["Fielding", "rate3", false],
    WIN_PCT: ["Results", "rate3", false], SV_PCT: ["Relief", "pct", false], PC_PER_IP: ["Workload", "rate2", true],
    K_MINUS_BB: ["Strikeouts and Walks", "count", false], KPCT_P: ["Strikeouts and Walks", "pct", false],
    BBPCT_P: ["Strikeouts and Walks", "pct", true], KBBPCT_P: ["Strikeouts and Walks", "pct", false],
    OOBP: ["Run Prevention", "rate3", true], FIP: ["Run Prevention", "rate2", true],
  };
  for (const [k, [group, format, lower]] of Object.entries(want)) {
    const s = STAT_BY_KEY.get(k);
    assert.ok(s, k);
    assert.equal(s!.source, "derived", k);
    assert.equal(s!.group, group, k);
    assert.equal(s!.format, format, k);
    assert.equal(DEFAULT_LOWER_KEYS.has(k), lower, k);
    assert.equal(isLowerBetter(k), lower, k);
    assert.equal(s!.fromSeason, undefined, `${k} works for every season`);
    assert.match(k, /^[A-Z][A-Z0-9_]{0,11}$/);
  }
});

test("roto, head-to-head and points score the new stats", () => {
  const good = { ...LINE, HR_P: 0 };
  const bad = { ...LINE, HR_P: 6 };
  const roto = rotoStandings([{ franchiseId: "a", totals: good }, { franchiseId: "b", totals: bad }], ["FIP", "OOBP", "WOBA"]);
  assert.equal(roto.categories.FIP.find((l) => l.franchiseId === "a")!.points, 2, "lower FIP wins");
  assert.equal(roto.categories.OOBP[0].points, 1.5, "equal OBP against splits");
  const h2h = h2hCategories(good, bad, ["FIP", "AB_PER_HR", "SV_PCT"]);
  assert.deepEqual(h2h.perCategory.map((c) => c.winner), ["a", "tie", "tie"]);
  // A side with no home runs reads null in AB/HR and loses it.
  assert.equal(h2hCategories({ AB: 50, HR: 0 }, { AB: 50, HR: 2 }, ["AB_PER_HR"]).perCategory[0].winner, "b");
  // Points: a counting stat reads its derived value times the weight.
  assert.equal(pointsScore(LINE, { RPROD: 1, TOB: 0.5, K_MINUS_BB: 2 }), 33 + 22 + 36);
});

test("a saved custom category whose key the catalog took later keeps its own formula", () => {
  const ctx = scoringContext({ customCats: [{ key: "TOB", label: "Times on Base", formula: "H + BB", pitcher: false }] });
  assert.equal(derivedStat("TOB", { H: 3, BB: 1, HBP: 1 }, ctx), 4);
  assert.equal(derivedStat("TOB", { H: 3, BB: 1, HBP: 1 }), 5);
  // An older built-in key still wins, as before.
  const old = scoringContext({ customCats: [{ key: "ISO", label: "Iso", formula: "HR", pitcher: false }] });
  assert.equal(old.custom.has("ISO"), false);
});

test("KEYS_AFTER_CUSTOM_CATS names only catalog keys", () => {
  for (const k of KEYS_AFTER_CUSTOM_CATS) assert.ok(STAT_BY_KEY.has(k), k);
});
