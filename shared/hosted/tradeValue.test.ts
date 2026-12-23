import { test } from "node:test";
import assert from "node:assert/strict";
import { frvOf, pickValue, dollarsValue, scoreTrade, playerBand, applyConfidence, type AssetValue } from "./tradeValue";

test("FRV pricing, pick values, dollar tokens, and the fairness verdict", () => {
  assert.equal(frvOf(1, null), 38.5);
  assert.equal(frvOf(null, 75), 10);
  assert.equal(frvOf(null, null), 1.6, "unranked players carry a token value");
  const now = new Date("2027-06-01T12:00:00Z");
  const near = pickValue(2028, 1, 12, "mid", now);
  const far = pickValue(2029, 1, 12, "mid", now);
  assert.equal(near.rank, 45);
  assert.ok(near.value > far.value, "a season further out is discounted");
  assert.ok(pickValue(2028, 1, 16, "mid", now).rank > near.rank, "deeper leagues push picks later");
  assert.equal(dollarsValue(100), 2);
  const names = (id: string) => ({ A: "Alpha", B: "Beta" }[id] ?? id);
  const assets: AssetValue[] = [
    { kind: "player", id: "p1", label: "Star", from: "A", to: "B", value: 30, rank: 8, frv: 30 },
    { kind: "player", id: "p2", label: "Piece", from: "B", to: "A", value: 12, rank: 60, frv: 12 },
    { kind: "pick", id: "k1", label: "2028 R1", from: "B", to: "A", value: 14, rank: 45, frv: 14 },
  ];
  const r = scoreTrade(assets, names);
  const a = r.sides.find((s) => s.franchiseId === "A")!;
  assert.equal(a.out, 30); assert.equal(a.in, 26); assert.equal(a.net, -4);
  assert.equal(r.fairness.even, false);
  assert.equal(r.fairness.favors, "B");
  assert.match(r.fairness.line, /Favors Beta by 13%/);
  assert.ok(r.fairness.score > 50);
  const even = scoreTrade([{ ...assets[0], value: 26 }, assets[1], assets[2]], names);
  assert.equal(even.fairness.even, true);
  assert.match(even.fairness.line, /Even deal/);
  assert.equal(scoreTrade([], names).fairness.line, "Nothing priced yet.");
});

test("bands, confidence and the margin of safety (trade engine plan 4.1)", () => {
  const b = playerBand(20, frvOf(20, null));
  assert.ok(b.lo < frvOf(20, null) && b.hi > frvOf(20, null), "the band brackets the point value");
  const wide = applyConfidence({ kind: "player", id: "x", label: "x", from: "A", to: "B", value: 20, rank: 20, frv: 20, lo: 15, hi: 24 }, "conservative");
  const tight = applyConfidence({ kind: "player", id: "x", label: "x", from: "A", to: "B", value: 20, rank: 20, frv: 20, lo: 15, hi: 24 }, "aggressive");
  assert.deepEqual(wide, { lo: 15, hi: 24 });
  assert.ok(tight.lo > wide.lo && tight.hi < wide.hi);
  const names = (id: string) => ({ A: "Alpha", B: "Beta" }[id] ?? id);
  // A lopsided deal clears the bands: safe. A close one does not.
  const lopsided = scoreTrade([
    { kind: "player", id: "p1", label: "Star", from: "A", to: "B", value: 30, rank: 8, frv: 30, lo: 26, hi: 33 },
    { kind: "player", id: "p2", label: "Piece", from: "B", to: "A", value: 10, rank: 80, frv: 10, lo: 8, hi: 12 },
  ], names, { confidence: "balanced" });
  assert.equal(lopsided.fairness.safe, true);
  assert.match(lopsided.fairness.line, /holds at the conservative end/);
  const close = scoreTrade([
    { kind: "player", id: "p1", label: "Star", from: "A", to: "B", value: 22, rank: 20, frv: 22, lo: 16, hi: 28 },
    { kind: "player", id: "p2", label: "Piece", from: "B", to: "A", value: 19, rank: 26, frv: 19, lo: 14, hi: 25 },
  ], names, { confidence: "conservative" });
  assert.equal(close.fairness.even, false);
  assert.equal(close.fairness.safe, false);
  assert.match(close.fairness.line, /inside the margin of safety/);
  const a = close.sides.find((s) => s.franchiseId === "A")!;
  assert.ok(a.outLo < a.out && a.outHi > a.out);
});
