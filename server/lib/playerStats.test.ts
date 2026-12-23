/**
 * Career hitting totals (playerStats.ts computeHittingCareer): OBP counts
 * sacrifice flies, recovered per season from the stored season OBP.
 * Fixture: Nick Kurtz's 2025 and 2026 lines as /api/players/:id/stats served
 * them on Oct 6 2026, when career OBP read .391 instead of .389.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeHittingCareer, computePitchingCareer, mergeMinorHistory, mergeSeasonSources, seasonSacFlies } from "./playerStats";

const KURTZ_2026 = { season: 2026, pa: 434, ab: 352, hits: 90, doubles: 15, triples: 1, hr: 21, bb: 79, so: 141, hbp: 3, obp: 0.396313 };
const KURTZ_2025 = { season: 2025, pa: 489, ab: 420, hits: 122, doubles: 26, triples: 2, hr: 36, bb: 63, so: 151, hbp: 2, obp: 0.383197 };

test("seasonSacFlies: recovered from the season OBP, clamped to leftover PA", () => {
  assert.equal(seasonSacFlies(KURTZ_2026), 0);
  assert.equal(seasonSacFlies(KURTZ_2025), 3); // 4 leftover PA: 3 SF + 1 sacrifice bunt
  assert.equal(seasonSacFlies({ ...KURTZ_2025, obp: null }), 4); // no OBP: every leftover PA
  assert.equal(seasonSacFlies({ ...KURTZ_2025, obp: 0.3 }), 4); // a bad OBP cannot exceed the leftover
  assert.equal(seasonSacFlies({ pa: 0, ab: 0, hits: 0, bb: 0, hbp: 0, obp: null }), 0);
});

test("Kurtz career OBP is 359 / (772 + 142 + 5 + 3) = .389", () => {
  const c = computeHittingCareer([KURTZ_2026, KURTZ_2025])!;
  assert.equal(c.sf, 3);
  assert.equal(c.hbp, 5);
  assert.equal(c.obp, 359 / 922);
  assert.equal(c.obp.toFixed(3), "0.389");
  assert.equal(c.ops, c.obp + c.slg);
});

test("no seasons, no career", () => {
  assert.equal(computeHittingCareer([]), null);
});

test("career advanced, hitters: exact rates from counts, PA-weighted for the rest", () => {
  const a = { ...KURTZ_2026, woba: 0.381, wrcPlus: 138, chaseRate: 20, groundBallPct: 0.4 };
  const b = { ...KURTZ_2025, woba: 0.409, wrcPlus: 170, chaseRate: 24, groundBallPct: null };
  const c = computeHittingCareer([a, b])!;
  assert.equal(c.kPct, 292 / 923);
  assert.equal(c.bbPct, 142 / 923);
  assert.equal(c.iso, c.slg - c.avg);
  assert.equal(c.babip, (212 - 57) / (772 - 292 - 57 + 3));
  assert.equal(c.woba, (0.381 * 434 + 0.409 * 489) / 923);
  assert.equal(c.wrcPlus, Math.round((138 * 434 + 170 * 489) / 923));
  assert.equal(c.chaseRate, (20 * 434 + 24 * 489) / 923);
  assert.ok(Math.abs(c.groundBallPct - 0.4) < 1e-12); // the season without it is left out
  assert.equal(c.lineDrivePct, null);
});

test("career advanced, pitchers: innings-weighted rates, HR/9 from counts", () => {
  const a = { ip: 193.2, hrAllowed: 15, fip: 2.56, kPct: 0.314, so: 239, bb: 49, er: 42, hitsAllowed: 129 };
  const b = { ip: 73.0, hrAllowed: 8, fip: 3.74, kPct: 0.276, so: 84, bb: 31, er: 24, hitsAllowed: 58 };
  const c = computePitchingCareer([a, b])!;
  const ia = 193 + 2 / 3;
  assert.ok(Math.abs(c.fip - (2.56 * ia + 3.74 * 73) / (ia + 73)) < 1e-9);
  assert.ok(Math.abs(c.kPct - (0.314 * ia + 0.276 * 73) / (ia + 73)) < 1e-9);
  assert.ok(Math.abs(c.hr9 - (23 * 9) / (ia + 73)) < 1e-9);
  assert.equal(c.siera, null);
});

const comp = (season: number, level: string, extra: Record<string, any> = {}) => ({
  season, level, playerType: "hitter", team: null, age: null, games: 50, pa: 200, ab: 180, hits: 50, doubles: 10, triples: 1, hr: 5,
  runs: 30, rbi: 25, sb: 10, cs: 2, bb: 15, so: 40, hbp: 2, raw: { age: 18, avg: ".278", obp: ".340", slg: ".450", ops: ".790" }, ...extra,
});
const table = (season: number, level: string, extra: Record<string, any> = {}) => ({
  season, level, playerType: "hitter", team: "Team", age: null, pa: 300, ip: null, statsJson: { pa: 300 }, source: "milb", ...extra,
});

test("mergeMinorHistory: component seasons fill the years and levels the table lacks, Rookie ball included", () => {
  const rows = mergeMinorHistory([table(2025, "AA")], [comp(2024, "Rk"), comp(2025, "AA"), comp(2025, "A+")]);
  const keys = rows.map((r) => `${r.season} ${r.level} ${r.source}`).sort();
  assert.deepEqual(keys, ["2024 Rk statsapi", "2025 A+ statsapi", "2025 AA milb"]);
  const rk = rows.find((r) => r.level === "Rk")!;
  assert.equal(rk.age, 18);
  assert.equal(rk.statsJson.avg, 0.278);
  assert.equal(rk.statsJson.iso, 0.172);
  assert.equal(rk.kPct, 0.2);
  assert.equal(rk.bbPct, 0.075);
});

test("mergeMinorHistory: a namesake's table rows (no matching component season on that side) are dropped", () => {
  const namesake = { playerType: "pitcher", statsJson: { ip: 72.7 }, pa: null, ip: 72.7 };
  const rows = mergeMinorHistory(
    [table(2023, "A", namesake), table(2026, "A+", namesake), table(2026, "AAA")],
    [comp(2023, "Rk"), comp(2025, "AA")],
  );
  assert.deepEqual(rows.map((r) => `${r.season} ${r.level} ${r.playerType}`).sort(), ["2023 Rk hitter", "2025 AA hitter", "2026 AAA hitter"]);
});

test("mergeMinorHistory: without component rows the table stands as is", () => {
  const rows = mergeMinorHistory([table(2025, "AA")], []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, "milb");
});

// ─── The season merge, shared by the player page and a roster's season lines ───

const FG = { id: 1, playerId: "p1", season: 2026, source: "fangraphs", team: "NYY", pa: 0, ab: null, hits: null, hr: 41, avg: null, woba: 0.384, warFangraphs: 4.2, exitVelocity: null, createdAt: "x", updatedAt: "y" };
const MLB = { id: 2, playerId: "p1", season: 2026, source: "mlb", team: "NYY", pa: 667, ab: 573, hits: 151, hr: 40, avg: 0.2635, woba: null, exitVelocity: null, createdAt: "x", updatedAt: "y" };
const SAVANT = { id: 3, playerId: "p1", season: 2026, source: "savant", team: null, pa: 0, exitVelocity: 91.9, xwoba: 0.378, woba: 0.5, createdAt: "x", updatedAt: "y" };

test("mergeSeasonSources: FanGraphs is the base, MLB fills what it lacks, Savant adds Statcast", () => {
  const merged = mergeSeasonSources(new Map([["fangraphs", { ...FG }], ["mlb", { ...MLB }], ["savant", { ...SAVANT }]]), "hitter");
  assert.equal(merged.source, "fangraphs");
  assert.equal(merged.pa, 667); // the base had 0
  assert.equal(merged.hits, 151);
  assert.equal(merged.hr, 41); // the base's own count stands
  assert.equal(merged.avg, 0.2635);
  assert.equal(merged.woba, 0.384); // not a Statcast field: Savant never overwrites it
  assert.equal(merged.exitVelocity, 91.9);
  assert.equal(merged.xwoba, 0.378);
});

test("mergeSeasonSources: without FanGraphs the MLB row is the base", () => {
  const merged = mergeSeasonSources(new Map([["mlb", { ...MLB }], ["savant", { ...SAVANT }]]), "hitter");
  assert.equal(merged.source, "mlb");
  assert.equal(merged.pa, 667);
  assert.equal(merged.exitVelocity, 91.9);
});
