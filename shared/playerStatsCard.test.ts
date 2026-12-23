import { test } from "node:test";
import assert from "node:assert/strict";
import { BANDED_STATS, LOWER_IS_BETTER, fmt, percentileBand, percentileTone, seasonPercentiles, type StatDistribution } from "./playerStatsCard";

test("fmt.ip: innings in thirds read as box-score notation", () => {
  assert.equal(fmt.ip(6 + 1 / 3), "6.1");
  assert.equal(fmt.ip(12), "12.0");
  assert.equal(fmt.ip(2 / 3), "0.2");
  assert.equal(fmt.ip(null), "-");
});

test("percentileTone: 70 and up is good, 30 and down is bad, the middle has no tone", () => {
  assert.equal(percentileTone(99), "good");
  assert.equal(percentileTone(70), "good");
  assert.equal(percentileTone(69), null);
  assert.equal(percentileTone(50), null);
  assert.equal(percentileTone(31), null);
  assert.equal(percentileTone(30), "bad");
  assert.equal(percentileTone(9), "bad");
  assert.equal(percentileTone(null), null);
  assert.equal(percentileTone(undefined), null);
  assert.equal(percentileTone(Number.NaN), null);
});

test("percentileBand: top 20 / 10 / 5 green, bottom 20 / 10 / 5 red, the middle has no band", () => {
  assert.equal(percentileBand(100), "g3");
  assert.equal(percentileBand(95), "g3");
  assert.equal(percentileBand(94), "g2");
  assert.equal(percentileBand(90), "g2");
  assert.equal(percentileBand(89), "g1");
  assert.equal(percentileBand(80), "g1");
  assert.equal(percentileBand(79), null);
  assert.equal(percentileBand(50), null);
  assert.equal(percentileBand(21), null);
  assert.equal(percentileBand(20), "r1");
  assert.equal(percentileBand(11), "r1");
  assert.equal(percentileBand(10), "r2");
  assert.equal(percentileBand(6), "r2");
  assert.equal(percentileBand(5), "r3");
  assert.equal(percentileBand(0), "r3");
  assert.equal(percentileBand(null), null);
  assert.equal(percentileBand(undefined), null);
  assert.equal(percentileBand(Number.NaN), null);
});

// 100 qualified players spread evenly over 0..100, one per unit.
const even: StatDistribution = { n: 100, avg: 50, lo: 0, hi: 100, bins: new Array(40).fill(2.5) };

test("seasonPercentiles: beatenPct per banded stat, flipped for lower-is-better", () => {
  const p = seasonPercentiles("hitter", { season: 2026, pa: 500, hr: 90, kPct: 90 }, { hr: even, kPct: even });
  assert.equal(p.hr, 90);
  assert.equal(p.kPct, 10); // striking out more often than 90% of the league is bad
  assert.equal(Object.keys(p).length, 2);
  const q = seasonPercentiles("pitcher", { season: 2026, ip: 150, era: 3, wins: 97 }, { era: even, wins: even });
  assert.equal(q.era, 97);
  assert.equal(q.wins, 97);
});

test("seasonPercentiles: tiny samples, missing values and missing distributions are not shaded", () => {
  assert.deepEqual(seasonPercentiles("hitter", { pa: 49, hr: 90 }, { hr: even }), {});
  assert.deepEqual(seasonPercentiles("pitcher", { ip: 19.2, era: 1 }, { era: even }), {});
  assert.deepEqual(seasonPercentiles("hitter", { pa: 500, hr: null, avg: 0.3 }, { hr: even }), {});
  assert.deepEqual(seasonPercentiles("hitter", { pa: 500, ab: 400 }, { pa: even, ab: even }), {}); // volume never banded
});

test("banded stats: playing time, role counts and more-is-worse counts are never shaded", () => {
  const never = { hitter: ["pa", "ab", "games", "so", "launchAngle"], pitcher: ["ip", "games", "gamesStarted", "saves", "holds", "bb", "losses"] };
  for (const kind of ["hitter", "pitcher"] as const) {
    for (const k of never[kind]) assert.ok(!BANDED_STATS[kind].includes(k), `${kind} ${k}`);
  }
});

test("lower-is-better: the reviewed list per kind", () => {
  assert.deepEqual([...LOWER_IS_BETTER.hitter].sort(), ["chaseRate", "groundBallPct", "kPct", "so", "whiffPct"]);
  // Barrel % and Hard Hit % allowed (migration 0117, Nov 1 2026): contact allowed hurts.
  assert.deepEqual([...LOWER_IS_BETTER.pitcher].sort(), [
    "babip", "barrelPct", "bb", "bb9", "bbPct", "era", "fip", "flyBallPct", "hardHitPct", "hr9", "hrFbRate", "losses", "siera", "whip", "xba", "xera", "xfip", "xwoba",
  ]);
});
