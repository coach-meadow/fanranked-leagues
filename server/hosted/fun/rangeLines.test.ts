import { test } from "node:test";
import assert from "node:assert/strict";
import { rangeLinesFor } from "./rangeLines";
import { catStats, hitterLedgerLine, pitcherLedgerLine, statedRates } from "../../../shared/hosted/ledgerLines";
import { derivedStat } from "../../../shared/hosted/scoringFormats";

test("a hitter's value line becomes ledger keys the day view derives from", () => {
  const line = hitterLedgerLine({ games: 140, pa: 600, ab: 540, hits: 162, doubles: 30, triples: 3, hr: 25, runs: 90, rbi: 85, sb: 20, cs: 4, bb: 50, so: 120, hbp: 5, sf: 5 });
  assert.equal(line.AB, 540); assert.equal(line.H, 162); assert.equal(line["2B"], 30); assert.equal(line.HR, 25); assert.equal(line.K_B, 120); assert.equal(line.SF, 5);
  assert.equal(derivedStat("AVG", line), 162 / 540);
  assert.equal(derivedStat("OBP", line), (162 + 50 + 5) / (540 + 50 + 5 + 5));
});

test("a pitcher's value line keeps innings as outs and the allowed walks and hits for WHIP", () => {
  const line = pitcherLedgerLine({ games: 30, ip: 180.333, er: 60, so: 200, wins: 14, losses: 8, saves: 0, holds: 0, qs: 20, bb: 45, h: 150 });
  assert.equal(line.OUTS, 541);
  assert.equal(derivedStat("IP", line), 541 / 3);
  assert.equal(derivedStat("WHIP", line), ((45 + 150) * 3) / 541);
  assert.equal(line.QS, 20);
});

test("rangeLinesFor keeps only the roster's players, sums a two-way player's two lines and carries the stated rates", () => {
  const vl = {
    hitters: [{ playerId: "a", stats: { games: 10, ab: 40, hits: 12, avg: 0.3, obp: 0.35 } }, { playerId: "z", stats: { games: 5, ab: 20, hits: 2 } }, { playerId: "two", stats: { games: 10, ab: 30, hits: 9, avg: 0.3 } }],
    pitchers: [{ playerId: "two", stats: { games: 3, ip: 18, er: 4, so: 20, era: 2.0 } }],
  };
  const r = rangeLinesFor(["a", "two"], vl);
  assert.equal(r.lines.has("z"), false);
  assert.equal(r.lines.get("a")?.H, 12);
  assert.equal(r.gp.get("a"), 10);
  assert.deepEqual(r.rates.get("a"), { AVG: 0.3, OBP: 0.35 });
  assert.equal(r.lines.get("two")?.AB, 30);
  assert.equal(r.lines.get("two")?.OUTS, 54);
  assert.deepEqual(statedRates({ avg: 0.25, era: null, whip: 1.1 }), { AVG: 0.25, WHIP: 1.1 });
});

test("catStats: a stated rate wins, a missing line reads blank and never zero", () => {
  const line = hitterLedgerLine({ ab: 40, hits: 12, hr: 2, bb: 4 });
  assert.deepEqual(catStats(["HR", "AVG", "OBP"], line, { OBP: 0.4 }, null), { HR: 2, AVG: 0.3, OBP: 0.4 });
  assert.deepEqual(catStats(["HR", "AVG"], null, undefined, null), { HR: null, AVG: null });
});

test("My Team's BAA: a pitcher's season line carries at-bats against, so OAVG reads hits over them (Dec 9 2026)", () => {
  const line = pitcherLedgerLine({ games: 30, ip: 180, so: 190, er: 60, bb: 50, h: 150, aba: 660, bs: 1, saves: 0, holds: 0 });
  assert.equal(line.AB_P, 660);
  assert.deepEqual(catStats(["OAVG", "NSVH"], line, statedRates({ era: 3 }), null), { OAVG: 150 / 660, NSVH: -1 });
  // A line that does not state them leaves BAA blank rather than .000.
  assert.equal(catStats(["OAVG"], pitcherLedgerLine({ ip: 10, h: 9 }), undefined, null).OAVG, null);
});
