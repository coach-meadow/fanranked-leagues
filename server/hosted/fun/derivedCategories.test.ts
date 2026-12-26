/**
 * Dave Thomas Memorial League (Fantrax keeper import #2600118, Dec 9 2026) scores K%, R+RBI, NSVH, BB/9 and BAA. After
 * #4504 fixed the Players board's season line, the same categories still read "-" (or a false number) on the Projected
 * view, Who's Hot and the player card (valueStat only), the profile's Per Game row divided K% and BB/9 by games, and a
 * projection's NSVH read saves plus holds and its BB/9 0.00 on My Team and the profile. Each surface now reads the one
 * path: valueLineCat / valueLineCategory, with the stats a line does not state left blank.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoringContext } from "@shared/hosted/scoringFormats";
import { boardCatValue, valueLineCat } from "./dynastyUniverse";
import { projectedFor, projectedWindowLines, type ProjectionIndex } from "./playersProjected";
import { rangeLinesFor } from "./rangeLines";
import { rowStats, _test as profile } from "./playerProfile";
import { cardLineFrom } from "./playerCard";
import { catStats } from "@shared/hosted/ledgerLines";

const ctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
const HIT = ["R", "HR", "KPCT", "R_RBI"];
const PIT = ["IP", "NSVH", "BB9", "OAVG"];
const hitter = { games: 150, pa: 600, ab: 533, hits: 136, doubles: 25, triples: 2, hr: 30, runs: 90, rbi: 95, sb: 4, cs: 1, so: 132, bb: 55, hbp: 5, sf: 4, avg: 136 / 533 };
const closer = { games: 60, ip: 62, so: 80, wins: 3, losses: 2, saves: 30, holds: 4, bs: 5, er: 20, qs: 0, bb: 22, h: 45, hbp: 2, aba: 225, tbf: 255, era: 2.9, whip: 1.08 };
// Frank's ROS shape: plate appearances and the counting line for a hitter; innings, ERA, WHIP, saves and strikeouts for an arm.
const projH = { pa: 300, ab: 268, hits: 70, doubles: 13, triples: 1, hr: 15, runs: 45, rbi: 48, sb: 2, bb: 26, so: 66, hbp: 3, avg: 0.261, games: 70 };
const projP = { ip: 30, so: 38, saves: 15, holds: 2, wins: 1, losses: 1, era: 3.0, whip: 1.1, games: 30, qs: 0, hbp: 1, hra: 3 };
const ROW = (stats: Record<string, number>) => ({ playerId: "p", name: "P", team: "LAD", positions: [], stats }) as any;

test("valueLineCat: a key the line names as before, every other league category from the scoring owner", () => {
  assert.equal(valueLineCat(closer, "ERA", "P", ctx), 2.9, "a stated rate reads as the line states it");
  assert.equal(valueLineCat(closer, "NSVH", "P", ctx), 29);
  assert.equal(valueLineCat(hitter, "R_RBI", "H", ctx), 185);
  assert.equal(boardCatValue(closer, "BB9", "P", ctx), 3.19);
  assert.equal(boardCatValue(hitter, "KPCT", "H", ctx), 0.22);
});

test("the Projected view: K% and R+RBI from the components; NSVH, BB/9 and BAA blank, since Projected projects no blown saves, walks or at-bats against", () => {
  const idx: ProjectionIndex = { hitters: new Map([["bat", ROW(projH)]]), pitchers: new Map([["arm", ROW(projP)]]) };
  const bat = projectedFor("bat", "H", idx, { cats: HIT, ctx }).cats!;
  assert.deepEqual(bat, { R: 45, HR: 15, KPCT: 0.22, R_RBI: 93 });
  const arm = projectedFor("arm", "P", idx, { cats: PIT, ctx }).cats!;
  assert.deepEqual(arm, { IP: 30, NSVH: null, BB9: null, OAVG: null });
  // A projection that does carry walks and blown saves shows them.
  const full: ProjectionIndex = { hitters: new Map(), pitchers: new Map([["arm", ROW({ ...projP, bb: 10, bs: 3 })]]) };
  assert.deepEqual(projectedFor("arm", "P", full, { cats: ["NSVH", "BB9"], ctx }).cats, { NSVH: 14, BB9: 3 });
});

test("My Team's projected period: the WHIP split never reads as walks, and no blown saves leaves NSVH blank", () => {
  const idx: ProjectionIndex = { hitters: new Map(), pitchers: new Map([["arm", ROW(projP)]]) };
  const p = projectedWindowLines(["arm"], idx, () => 1);
  const line = p.lines.get("arm")!;
  assert.ok(line.BB_P > 0, "points still read the WHIP split");
  assert.deepEqual(catStats(PIT, line, p.rates.get("arm"), ctx, p.unknown.get("arm")), { IP: 30, NSVH: null, BB9: null, OAVG: null });
  assert.equal(catStats(["WHIP"], line, p.rates.get("arm"), ctx, p.unknown.get("arm")).WHIP, 1.1, "the stated WHIP stands");
});

test("rangeLinesFor: a season line's categories read, an older line with no at-bats against leaves BAA blank", () => {
  const r = rangeLinesFor(["arm", "old"], { hitters: [], pitchers: [{ ...ROW(closer), playerId: "arm" }, { ...ROW({ ...closer, aba: undefined as any }), playerId: "old" }] });
  assert.deepEqual(catStats(PIT, r.lines.get("arm")!, r.rates.get("arm"), ctx, r.unknown.get("arm")), { IP: 62, NSVH: 29, BB9: (22 * 27) / 186, OAVG: 0.2 });
  assert.equal(catStats(["OAVG"], r.lines.get("old")!, r.rates.get("old"), ctx, r.unknown.get("old")).OAVG, null);
  // A two-way player: what his batting line leaves out his pitching line states.
  const two = rangeLinesFor(["x"], { hitters: [{ ...ROW(hitter), playerId: "x" }], pitchers: [{ ...ROW(closer), playerId: "x" }] });
  assert.ok(!two.unknown.get("x")!.includes("BS") && !two.unknown.get("x")!.includes("PA"));
});

test("the player profile: every league category on a range row, and Per Game never divides a rate by games", () => {
  const r = rangeLinesFor(["arm"], { hitters: [], pitchers: [{ ...ROW(closer), playerId: "arm" }] });
  const stats = rowStats(true, r.lines.get("arm")!, PIT, r.rates.get("arm")!, ctx, r.unknown.get("arm"));
  assert.equal(stats.NSVH, 29); assert.equal(stats.OAVG, 0.2);
  const pg = profile.perGameRow({ key: "season", label: "Season", g: 60, box: r.lines.get("arm")!, stats, value: null, rank: null }, true, ctx)!;
  assert.equal(pg.stats.BB9, null, "BB/9 per game is no number");
  assert.equal(pg.stats.OAVG, null);
  assert.equal(pg.stats.NSVH, Math.round((29 / 60) * 100) / 100);
  const projRow = rangeLinesFor(["arm"], { hitters: [], pitchers: [{ ...ROW(projP), playerId: "arm" }] });
  const proj = rowStats(true, projRow.lines.get("arm")!, PIT, projRow.rates.get("arm")!, ctx, projRow.unknown.get("arm"));
  assert.equal(proj.BB9, null, "a projection with no walks shows no BB/9, never 0.00");
  assert.equal(proj.NSVH, null);
});

test("the player card: K%, R+RBI, NSVH, BB/9 and BAA off the season lines", () => {
  const bat = cardLineFrom({ stats: hitter }, null, HIT, {}, ctx)!;
  assert.deepEqual([bat.cats.KPCT, bat.cats.R_RBI, bat.cats.HR], [0.22, 185, 30]);
  const arm = cardLineFrom(null, { stats: closer }, PIT, {}, ctx)!;
  assert.deepEqual([arm.cats.NSVH, arm.cats.BB9, arm.cats.OAVG], [29, (22 * 27) / 186, 0.2]);
  // A two-way player: each category reads its own side's line.
  const two = cardLineFrom({ stats: hitter }, { stats: closer }, [...HIT, ...PIT], {}, ctx)!;
  assert.deepEqual([two.cats.KPCT, two.cats.NSVH, two.cats.IP], [0.22, 29, 62]);
});
