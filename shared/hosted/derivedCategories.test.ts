/**
 * Dave Thomas Memorial League (Fantrax keeper import #2600118, Dec 9 2026) scores IP, K%, R+RBI, NSVH, BB/9 and BAA.
 * Every screen reads a league's category off a line through one path: the scoring owner's derivedStat (categoryInputs,
 * knownCategoryValue), and for a value line or projection the ledger lines' owner (unstatedKeys, catStats,
 * valueLineCategory), blank where the line leaves out a stat the category reads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryInputs, derivedStat, knownCategoryValue, scoringContext } from "./scoringFormats";
import { catStats, pitcherLedgerLine, unstatedKeys, valueLedgerLine, valueLineCategory } from "./ledgerLines";
import { perGameCells } from "./teamViewCells";
import { splitCells } from "./teamViewSplits";
import { roomStatColumns, statValue } from "../mockDraft/statsTable";

const ctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
const HIT_CATS = ["R", "HR", "KPCT", "R_RBI"];
const PIT_CATS = ["IP", "NSVH", "BB9", "OAVG"];
const hitter = { games: 150, pa: 600, ab: 533, hits: 136, doubles: 25, triples: 2, hr: 30, runs: 90, rbi: 95, sb: 4, cs: 1, so: 132, bb: 55, hbp: 5, sf: 4 };
const closer = { games: 60, ip: 62, so: 80, wins: 3, losses: 2, saves: 30, holds: 4, bs: 5, er: 20, qs: 0, bb: 22, h: 45, hbp: 2, aba: 225, tbf: 255 };

test("categoryInputs: the box score stats each category reads, asked of derivedStat", () => {
  assert.deepEqual([...categoryInputs("NSVH")].sort(), ["BS", "HLD", "SV"]);
  assert.deepEqual([...categoryInputs("BB9")].sort(), ["BB_P", "OUTS"]);
  assert.deepEqual([...categoryInputs("OAVG")].sort(), ["AB_P", "H_P"]);
  assert.deepEqual([...categoryInputs("KPCT")].sort(), ["K_B", "PA"]);
  assert.deepEqual([...categoryInputs("HR")], ["HR"]);
  assert.deepEqual([...categoryInputs("R_RBI", ctx)].sort(), ["R", "RBI"], "a league's own formula");
  assert.deepEqual([...categoryInputs("R_RBI")], [], "without the league's formulas the key reads nothing");
});

test("knownCategoryValue: derivedStat, or blank when the category reads a stat the line does not state", () => {
  const line = { SV: 30, HLD: 4, OUTS: 186, BB_P: 22 };
  assert.equal(derivedStat("NSVH", line), 34, "derivedStat counts the missing blown saves as 0");
  assert.equal(knownCategoryValue("NSVH", line, ["BS"]), null);
  assert.equal(knownCategoryValue("BB9", line, ["BS"]), (22 * 27) / 186, "BB/9 reads no blown saves");
  assert.equal(knownCategoryValue("NSVH", { ...line, BS: 5 }, []), 29);
});

test("a value line's unstated keys: a field it leaves out and every stat a value line never carries", () => {
  const p = unstatedKeys(closer, "P");
  for (const k of ["GO_P", "R", "K_B"]) assert.ok(p.includes(k), k);
  for (const k of ["BS", "AB_P", "TBF", "BB_P", "OUTS"]) assert.ok(!p.includes(k), k);
  const proj = unstatedKeys({ ip: 60, so: 70, saves: 28, holds: 2, era: 3.1, whip: 1.1 }, "P");
  for (const k of ["BS", "AB_P", "BB_P", "H_P"]) assert.ok(proj.includes(k), `a projection states no ${k}`);
  assert.ok(unstatedKeys({ ...hitter, cs: undefined as unknown as number }, "H").includes("CS_B"));
});

test("valueLineCategory: the league's categories off a synthetic season line are never blank", () => {
  const h = Object.fromEntries(HIT_CATS.map((c) => [c, valueLineCategory(hitter, c, "H", ctx)]));
  assert.deepEqual(h, { R: 90, HR: 30, KPCT: 132 / 600, R_RBI: 185 });
  const p = Object.fromEntries(PIT_CATS.map((c) => [c, valueLineCategory(closer, c, "P", ctx)]));
  assert.deepEqual(p, { IP: 62, NSVH: 29, BB9: (22 * 9) / 62, OAVG: 45 / 225 });
  // A projection's line: no blown saves, walks, hits or at-bats against.
  const proj = { ip: 60, so: 70, saves: 28, holds: 2, era: 3.1, whip: 1.1, wins: 3 };
  assert.deepEqual(Object.fromEntries(PIT_CATS.map((c) => [c, valueLineCategory(proj, c, "P", ctx)])), { IP: 60, NSVH: null, BB9: null, OAVG: null });
  assert.equal(valueLineCategory(hitter, "R_RBI", "H", null), null, "a custom key read without the league's formulas");
  assert.equal(valueLineCategory(hitter, "W", "H", ctx), null, "a batting line answers no pitching key");
});

test("catStats: a ledger line passes no unknown keys and reads as before; a value line's are blank", () => {
  const ledger = { SV: 3, HLD: 1 };
  assert.deepEqual(catStats(["NSVH"], ledger, undefined, null), { NSVH: 4 }, "a blown save that did not happen is 0");
  assert.deepEqual(catStats(["NSVH", "SV"], pitcherLedgerLine({ saves: 3, holds: 1 }), undefined, null, unstatedKeys({ saves: 3, holds: 1 }, "P")), { NSVH: null, SV: 3 });
});

test("Per Game: rates as they stand, counts per game, and a category the line cannot say is blank", () => {
  const line = valueLedgerLine(closer, "P");
  const cells = perGameCells(line, 60, true, PIT_CATS, { ctx })!;
  assert.equal(cells.BB9, (22 * 27) / 186, "BB/9 is a rate: never divided by games");
  assert.equal(cells.OAVG, 45 / 225);
  assert.equal(cells.NSVH, Math.round((29 / 60) * 100) / 100);
  const noBs = perGameCells(line, 60, true, ["NSVH", "SV"], { ctx, unknown: ["BS"] })!;
  assert.equal(noBs.NSVH, null);
  assert.equal(noBs.SV, 0.5);
});

test("Splits: BAA reads hits over the split's at-bats against", () => {
  const stat = { battersFaced: 100, outs: 72, hits: 20, atBats: 88, baseOnBalls: 9, strikeOuts: 27, saves: 0, holds: 0, blownSaves: 0, earnedRuns: 8 };
  const cells = splitCells(stat, true, "vl", ["OAVG", "BB9", "KPCT_P"], ctx)!;
  assert.equal(cells.OAVG, 20 / 88);
  assert.equal(cells.BB9, (9 * 27) / 72);
  assert.equal(cells.KPCT_P, 27 / 100);
  assert.equal(splitCells({ ...stat, atBats: undefined }, true, "vl", ["OAVG"], ctx)!.OAVG, null);
});

test("DraftMachine's stat cells: a projection with no blown saves shows no NSVH", () => {
  const cols = roomStatColumns({ format: "h2h_categories", categories: ["NSVH", "OAVG", "BB9", "SV"] }).pitching;
  const col = (k: string) => cols.find((c) => c.key === k)!;
  const proj = pitcherLedgerLine({ ip: 60, saves: 28, holds: 2, bb: 20, h: 50 });
  assert.equal(statValue(col("NSVH"), proj), null);
  assert.equal(statValue(col("OAVG"), proj), null);
  assert.equal(statValue(col("BB9"), proj), 3);
  assert.equal(statValue(col("SV"), proj), 28);
  assert.equal(statValue(col("NSVH"), { ...proj, BS: 4 }), 26);
});
