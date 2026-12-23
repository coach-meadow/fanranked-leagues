/**
 * Frank's stored seasons in points for a strictly points league: the
 * scored line from the stored line plus fills at the player's own or the pool's rates, the saves guard, conditional and
 * expected points, replacement on year-one expected points, points above replacement, the no-line estimate and the band.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { guardedSaves, hasStoredLine, linePoints, playerPoints, pointsBand, pointsContext, scoredLine, STARTER_IP, type PointsStoredSeason, type PointsValueLine, type SideWeights } from "./leaguePoints";

const W: SideWeights = {
  hitters: { singles: 1, doubles: 2, triples: 3, hr: 4, runs: 1, rbi: 1, sb: 2, bb: 1, hbp: 1, so: -1 },
  pitchers: { ip: 1, so: 1, wins: 10, saves: 7, er: -1, qs: 3, holds: 3, losses: -5 },
};
const near = (a: number | null | undefined, b: number, eps = 0.051) => assert.ok(a != null && Math.abs(a - b) <= eps, `${a} vs ${b}`);

type Line = Record<string, number>;
const season = (playerType: "hitter" | "pitcher", yearsOut: number, stats: Line, extra: Partial<PointsStoredSeason> = {}): PointsStoredSeason => ({
  season: 2026 + yearsOut, yearsOut, playerType, stats, dollars: 10, p25: 5, p75: 15, pActive: 1, ...extra,
});
const hitLine = (pa: number, avg: number, hr: number, runs: number, rbi: number, sb: number): Line => ({ pa, ab: Math.round(pa * 0.88), avg, hr, runs, rbi, sb, age: 27 });
const pitLine = (ip: number, so: number, wins: number, saves: number, era: number): Line => ({ ip, so, wins, saves, era, whip: 1.2, age: 28 });
const vl = (playerId: string, stats: Line): PointsValueLine => ({ playerId, stats });

/** A small set: four hitters and three pitchers with lines, one rank-only hitter. Pools of 2 hitters and 2 pitchers. */
function fixture() {
  const seasons = new Map<string, PointsStoredSeason[]>([
    ["star", [season("hitter", 1, hitLine(650, 0.3, 35, 100, 105, 15)), season("hitter", 2, hitLine(640, 0.295, 33, 98, 100, 12), { pActive: 0.9 })]],
    ["good", [season("hitter", 1, hitLine(600, 0.27, 22, 80, 75, 8)), season("hitter", 2, hitLine(590, 0.27, 21, 78, 72, 7), { pActive: 0.8 })]],
    ["fringe", [season("hitter", 1, hitLine(450, 0.24, 12, 50, 48, 3)), season("hitter", 2, hitLine(400, 0.24, 10, 45, 40, 2), { pActive: 0.5 })]],
    ["noline", [season("hitter", 1, hitLine(300, 0.25, 8, 35, 30, 2)), season("hitter", 2, hitLine(300, 0.25, 8, 35, 30, 2))]],
    ["rankonly", [season("hitter", 1, { age: 20, pa: 0 }, { dollars: 0, p25: 0, p75: 0, pActive: 0 }), season("hitter", 2, { age: 21, pa: 0 }, { dollars: 4, p25: 1, p75: 9, pActive: 0.6 })]],
    ["ace", [season("pitcher", 1, pitLine(190, 220, 15, 0, 3.0)), season("pitcher", 2, pitLine(185, 210, 14, 0, 3.2), { pActive: 0.9 })]],
    ["closer", [season("pitcher", 1, pitLine(72, 112, 4, 29, 2.5)), season("pitcher", 2, pitLine(61.7, 127.8, 3.9, 67.4, 1.84), { pActive: 0.8 })]],
    ["setup", [season("pitcher", 1, pitLine(65, 70, 3, 0, 3.8)), season("pitcher", 2, pitLine(60, 66, 3, 5, 3.9), { pActive: 0.7 })]],
  ]);
  const valueLines = {
    hitters: [
      vl("star", { pa: 650, doubles: 39, triples: 3, bb: 78, hbp: 6.5, so: 130 }),
      vl("good", { pa: 600, doubles: 24, triples: 6, bb: 48, hbp: 6, so: 132 }),
      vl("fringe", { pa: 450, doubles: 18, triples: 0, bb: 27, hbp: 0, so: 135 }),
      vl("noline", { pa: 0, doubles: 0 }),
    ],
    pitchers: [
      vl("ace", { ip: 190, qs: 22, holds: 0, losses: 7 }),
      vl("closer", { ip: 72, qs: 0, holds: 2, losses: 3 }),
      vl("setup", { ip: 65, qs: 0, holds: 26, losses: 4 }),
    ],
  };
  return { seasons, valueLines };
}

test("a rank-only row has no stored line; a line with hr or avg (hitters), so or era (pitchers) does", () => {
  assert.equal(hasStoredLine({ playerType: "hitter", stats: { age: 20, pa: 300 } }), false);
  assert.equal(hasStoredLine({ playerType: "hitter", stats: { age: 20 } }), false);
  assert.equal(hasStoredLine({ playerType: "pitcher", stats: { age: 20, ip: 40 } }), false);
  assert.equal(hasStoredLine({ playerType: "hitter", stats: hitLine(0, 0, 0, 0, 0, 0) }), true, "a line of zeros is still a line");
  assert.equal(hasStoredLine({ playerType: "pitcher", stats: pitLine(40, 30, 1, 0, 4) }), true);
});

test("the saves guard holds a later season to his year-one saves per inning", () => {
  near(guardedSaves(67.4, 61.7, { saves: 29, ip: 72 }), (29 / 72) * 61.7, 1e-9);
  assert.equal(guardedSaves(10, 60, { saves: 29, ip: 72 }), 10, "under his rate already: stored");
  assert.equal(guardedSaves(5, 60, { saves: 0, ip: 65 }), 0, "no year-one saves: none later");
  assert.equal(guardedSaves(5, 60, { saves: 0, ip: 0 }), 5, "no year-one innings: no rate to hold him to");
  assert.equal(guardedSaves(5, 60, null), 5);

  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  const closer = playerPoints("closer", seasons.get("closer")!, ctx)!;
  assert.deepEqual(closer.seasons[0].saves, { stored: 29, guarded: 29 }, "year one untouched");
  near(closer.seasons[1].saves!.guarded, (29 / 72) * 61.7);
  assert.equal(closer.seasons[1].saves!.stored, 67.4);
  const setup = playerPoints("setup", seasons.get("setup")!, ctx)!;
  assert.deepEqual(setup.seasons[1].saves, { stored: 5, guarded: 0 }, "a pitcher with 0 year-one saves gets none later");
  // The guarded saves are what the season scores: 2028's conditional points with the guarded figure.
  const er = (1.84 * 61.7) / 9, holds = (2 / 72) * 61.7, losses = (3 / 72) * 61.7;
  near(closer.seasons[1].conditional, 61.7 + 127.8 + 3.9 * 10 + ((29 / 72) * 61.7) * 7 - er + holds * 3 - losses * 5);
});

test("stats the stored line lacks fill at his own value-line rate times the season's playing time", () => {
  const own = { doubles: 39 / 650, triples: 3 / 650, bb: 78 / 650, hbp: 6.5 / 650, so: 130 / 650 };
  const line = scoredLine({ playerType: "hitter", stats: hitLine(640, 0.295, 33, 98, 100, 12) }, ["doubles", "triples", "bb", "hbp", "so"], own, {})!;
  const ab = Math.round(640 * 0.88), hits = 0.295 * ab;
  near(line.hits, hits, 1e-9);
  near(line.doubles, 39 / 650 * 640, 1e-9);
  near(line.so, 130 / 650 * 640, 1e-9);
  near(line.singles, hits - line.doubles - line.triples - 33, 1e-9);
  near(line.tb, line.singles + 2 * line.doubles + 3 * line.triples + 4 * 33, 1e-9);
  const pts = line.singles + 2 * line.doubles + 3 * line.triples + 4 * 33 + 98 + 100 + 24 + line.bb + line.hbp - line.so;
  near(linePoints(line, W.hitters), pts, 1e-9);
});

test("a player with no usable value line fills from the pool's average rates; pitchers by starter or reliever innings", () => {
  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  // The average pool is the top two hitters by year-one points on their own rates: star and good.
  near(ctx.averageRates.hitters.doubles!, (39 + 24) / (650 + 600), 1e-9);
  near(ctx.averageRates.hitters.so!, (130 + 132) / 1250, 1e-9);
  assert.equal(ctx.ownRates.hitters.has("noline"), false, "0 PA on the value line is no usable line");
  const p = playerPoints("noline", seasons.get("noline")!, ctx)!;
  assert.equal(p.fill, "average");
  const line = scoredLine(seasons.get("noline")![0], ["doubles", "triples", "bb", "hbp", "so"], null, ctx.averageRates.hitters)!;
  near(line.doubles, (63 / 1250) * 300, 1e-9);
  near(p.seasons[0].conditional, linePoints(line, W.hitters));
  assert.equal(playerPoints("star", seasons.get("star")!, ctx)!.fill, "own");
  // Pitchers: the top two (ace, closer) split at STARTER_IP: the starter's rates from ace, the reliever's from closer.
  assert.ok(190 >= STARTER_IP && 72 < STARTER_IP);
  near(ctx.averageRates.starters.qs!, 22 / 190, 1e-9);
  near(ctx.averageRates.relievers.holds!, 2 / 72, 1e-9);
});

test("a value line missing a stat fills that stat alone from the average", () => {
  const sources = new Set<"own" | "average">();
  const line = scoredLine({ playerType: "hitter", stats: hitLine(500, 0.25, 10, 60, 50, 5) }, ["doubles", "bb"], { doubles: 0.05 }, { doubles: 0.04, bb: 0.1 }, { sources })!;
  near(line.doubles, 25, 1e-9);
  near(line.bb, 50, 1e-9);
  assert.deepEqual(Array.from(sources).sort(), ["average", "own"]);
});

test("singles never go under 0", () => {
  const line = scoredLine({ playerType: "hitter", stats: { pa: 100, ab: 88, avg: 0.1, hr: 6, runs: 8, rbi: 9, sb: 0 } }, ["doubles", "triples"], { doubles: 0.1, triples: 0.02 }, {})!;
  // hits 8.8, doubles 10, triples 2, hr 6: more than the hits.
  assert.equal(line.singles, 0);
  near(line.tb, 2 * 10 + 3 * 2 + 4 * 6, 1e-9);
});

test("replacement is the last player in each side's pool by year-one expected points, hitters and pitchers apart", () => {
  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  const y1 = (id: string) => playerPoints(id, seasons.get(id)!, ctx)!.seasons[0].expected!;
  const hitters = ["star", "good", "fringe", "noline"].map(y1).sort((a, b) => b - a);
  const pitchers = ["ace", "closer", "setup"].map(y1).sort((a, b) => b - a);
  near(ctx.replacement.hitters, hitters[1]);
  near(ctx.replacement.pitchers, pitchers[1]);
  assert.notEqual(Math.round(ctx.replacement.hitters), Math.round(ctx.replacement.pitchers));
  const wide = pointsContext({ weights: W, pool: { hitters: 10, pitchers: 10 }, seasons, valueLines });
  // A pool bigger than the set takes its last player (the wider pool also widens the average fill, so read it on that context).
  const wideY1 = ["star", "good", "fringe", "noline"].map((id) => playerPoints(id, seasons.get(id)!, wide)!.seasons[0].expected!);
  near(wide.replacement.hitters, Math.min(...wideY1));
});

test("expected points are conditional x pActive; points above replacement pActive x the part over replacement", () => {
  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  const star = playerPoints("star", seasons.get("star")!, ctx)!;
  const s2 = star.seasons[1];
  near(s2.expected, s2.conditional! * 0.9, 0.1);
  near(s2.aboveReplacement, 0.9 * (s2.conditional! - ctx.replacement.hitters), 0.1);
  const fringe = playerPoints("fringe", seasons.get("fringe")!, ctx)!;
  assert.equal(fringe.seasons[0].aboveReplacement, 0, "under replacement reads 0");
  near(star.aboveReplacement, star.seasons[0].aboveReplacement + star.seasons[1].aboveReplacement, 0.1);
  near(star.expected, star.seasons[0].expected! + star.seasons[1].expected!, 0.1);
});

test("a season with no stored line is its stored dollars at the league-wide rate per side, flagged as an estimate", () => {
  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  // The rate: the hitters' points above replacement over their stored dollars, every season with a line pooled.
  let par = 0, dollars = 0;
  for (const id of ["star", "good", "fringe", "noline"]) {
    const p = playerPoints(id, seasons.get(id)!, ctx)!;
    p.seasons.forEach((s) => { par += s.aboveReplacement; dollars += 10; });
  }
  near(ctx.noLineRate.hitters, par / dollars, 0.01);
  const r = playerPoints("rankonly", seasons.get("rankonly")!, ctx)!;
  assert.equal(r.estimated, true);
  assert.equal(r.seasons[1].estimated, true);
  assert.equal(r.seasons[1].conditional, null);
  assert.equal(r.seasons[1].expected, null);
  near(r.seasons[1].aboveReplacement, ctx.noLineRate.hitters * 4, 0.06);
  assert.equal(r.seasons[0].aboveReplacement, 0, "$0 stored is 0");
  assert.equal(r.fill, "none");
  assert.equal(playerPoints("star", seasons.get("star")!, ctx)!.estimated, false);
});

test("the band scales the stored p25 and p75 by points per stored dollar; without stored dollars it is the value", () => {
  assert.deepEqual(pointsBand(100, { dollars: 20, p25: 10, p75: 30 }), { low: 50, high: 150 });
  assert.deepEqual(pointsBand(100, { dollars: 0, p25: 0, p75: 5 }), { low: 100, high: 100 });
  assert.deepEqual(pointsBand(40, { dollars: 8, p25: null, p75: null }), { low: 40, high: 40 });
  // A stored range that sits off its own dollars still brackets the value.
  assert.deepEqual(pointsBand(100, { dollars: 20, p25: 24, p75: 30 }), { low: 100, high: 150 });
  assert.deepEqual(pointsBand(100, { dollars: 20, p25: 5, p75: 0 }), { low: 25, high: 100 });
  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  const s = playerPoints("star", seasons.get("star")!, ctx)!.seasons[0];
  near(s.low, s.aboveReplacement * 0.5, 0.1);
  near(s.high, s.aboveReplacement * 1.5, 0.1);
});

test("a weighted stat no line can fill is listed unscored; hits and walks weighted alike fall back to the stored WHIP", () => {
  const { seasons, valueLines } = fixture();
  const withCs: SideWeights = { hitters: { ...W.hitters, cs: -1 }, pitchers: { ...W.pitchers, h: -1, bb: -1 } };
  const ctx = pointsContext({ weights: withCs, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines, unvalued: ["QA3"] });
  assert.deepEqual(ctx.unscored, { league: ["QA3"], hitters: ["cs"], pitchers: [] });
  const ace = playerPoints("ace", seasons.get("ace")!, ctx)!;
  const base = playerPoints("ace", seasons.get("ace")!, pointsContext({ weights: W, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines }))!;
  near(ace.seasons[0].conditional, base.seasons[0].conditional! - 1.2 * 190, 0.1);
  const uneven = pointsContext({ weights: { hitters: W.hitters, pitchers: { ...W.pitchers, h: -1, bb: -2 } }, pool: { hitters: 2, pitchers: 2 }, seasons, valueLines });
  assert.deepEqual(uneven.unscored.pitchers, ["bb", "h"]);
});
