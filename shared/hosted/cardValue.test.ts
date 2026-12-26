/** The league player card's Value tab (shared/hosted/cardValue.ts): Frank's read and what the tab draws from its reads. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ageInSeason, cardFrankReadOf, valueTabOf, type CardFrankRead } from "./cardValue";

const row = (season: number, dollars: number | null, p25: number | null = null, p75: number | null = null) => ({ season, dollars, p25, p75 });
const pools = new Map<number, Map<string, number>>([
  [2027, new Map([["pca", 40], ["witt", 46.5], ["kurtz", 30], ["old", 5]])],
  [2028, new Map([["pca", 25], ["witt", 20], ["kurtz", 22], ["old", 1]])],
]);

test("cardFrankReadOf: each season ranked among the pool, him left out; the total and its rank; peak and win-now share", () => {
  const r = cardFrankReadOf("pca", [row(2028, 24.9, 16, 34), row(2027, 46.5, 47, 47)], pools, "league");
  assert.ok(r.available);
  if (!r.available) return;
  assert.deepEqual(r.seasons.map((s) => [s.season, s.dollars, s.rank]), [[2027, 46.5, 1], [2028, 24.9, 1]], "his league-priced 2027 ($46.5) ties Witt's pool $46.5: ties do not push him down");
  assert.equal(r.total, 71.4);
  assert.equal(r.totalRank, 1, "Witt 66.5, Kurtz 52, old 6 under his 71.4");
  assert.equal(r.universe, 4);
  assert.equal(r.peakSeason, 2027);
  assert.equal(r.winNowShare, 100, "two seasons: all of it in the first two");
  assert.equal(r.basis, "league");
});

test("cardFrankReadOf: no seasons is not available; a season without dollars has no rank; a total at $0 has no share", () => {
  assert.deepEqual(cardFrankReadOf("pca", [], pools, "standard"), { available: false, basis: "standard" });
  const r = cardFrankReadOf("nobody", [row(2027, 0), row(2028, null)], pools, "league");
  assert.ok(r.available && r.seasons[1].rank == null && r.winNowShare == null && r.seasons[0].rank === 5);
});

test("ageInSeason: his age on June 30 of the season, from his age today", () => {
  assert.equal(ageInSeason(24.7, 2027, "2026-12-11"), 25);
  assert.equal(ageInSeason(24.7, 2024, "2026-12-11"), 22);
  assert.equal(ageInSeason(null, 2027, "2026-12-11"), null);
});

const FRANK: CardFrankRead = {
  available: true, basis: "league", total: 179.3, totalRank: 1, universe: 6518, peakSeason: 2027, winNowShare: 39,
  seasons: [{ season: 2027, dollars: 46.5, p25: 47, p75: 47, rank: 1 }, { season: 2028, dollars: 24.9, p25: 16, p75: 34, rank: 1 }],
};

test("valueTabOf: the mockup's tiles, bars and rows from the profile, Career and the reads", () => {
  const v = valueTabOf({
    season: { year: 2026, dollars: 49.3, rank: 2, rate: 40.7, net: 55.7 },
    career: [{ season: 2024, age: 22, value: -4, rank: 194 }, { season: 2025, age: 23, value: 14.5, rank: 50 }, { season: 2026, age: 24, value: 49.3, rank: 2 }, { season: 2023, age: 21, value: null, rank: null }],
    frank: FRANK, ageNow: 24.7, today: "2026-12-11",
  });
  assert.deepEqual(v.tiles.map((t) => [t.label, t.value, t.sub]), [
    ["2026 Value, This League", "$49.3", "#2 of all players · Rate $40.7 · Net $55.7"],
    ["2027 Projected, This League", "$46.5", "#1 in this league"],
    ["Seven-Year", "$179", "#1 of 6,518 · peak 2027 at 25"],
    ["Win-Now Share", "39%", "of his seven-year value comes in 2027-28"],
  ]);
  assert.deepEqual(v.bars.map((b) => [b.season, b.kind, b.text, b.age, b.latest]), [
    [2024, "actual", "-$4", 22, false], [2025, "actual", "$15", 23, false], [2026, "actual", "$49", 24, true], [2027, "frank", "$47", 25, true], [2028, "frank", "$25", 26, false],
  ]);
  assert.deepEqual(v.rows.map((r) => [r.season, r.source, r.value, r.rank, r.middle]), [
    [2024, "Actual", "-$4.0", "#194", "-"], [2025, "Actual", "$14.5", "#50", "-"], [2026, "Actual", "$49.3", "#2", "-"],
    [2027, "Projected", "$46.5", "#1", "$47 to $47"], [2028, "Projected", "$24.9", "#1", "$16 to $34"],
  ]);
  assert.match(v.note, /The projected seasons are priced in this league's settings too\./);
});

test("valueTabOf: where the league's settings can't be read, the projected dollars are standard and the tab says so", () => {
  const v = valueTabOf({ season: null, career: [], frank: { ...FRANK, basis: "standard" }, ageNow: null, today: "2026-12-11" });
  assert.equal(v.tiles[1].label, "2027 Projected, Standard");
  assert.equal(v.tiles[1].sub, "#1 in standard 12-team dollars");
  assert.equal(v.tiles[2].sub, "#1 of 6,518 · peak 2027", "no age: the peak alone");
  assert.match(v.note, /in standard 12-team dollars: this league's settings can't be read for them\./);
  assert.equal(v.tiles[0].value, "-");
});

test("valueTabOf: while the read loads, its tiles say so; a player outside the set says that", () => {
  assert.equal(valueTabOf({ season: null, career: [], frank: null, ageNow: null, today: "2026-12-11" }).tiles[2].sub, "Loading");
  assert.equal(valueTabOf({ season: null, career: [], frank: { available: false, basis: "league" }, ageNow: null, today: "2026-12-11" }).tiles[2].sub, "Not in the set");
});
