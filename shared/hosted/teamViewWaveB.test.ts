import { test } from "node:test";
import assert from "node:assert/strict";
import { splitCells, parseSplitOpt, isHandSplit } from "./teamViewSplits";
import { trendCell, trendCells, gameScore, hitterForm, pitcherForm, opsOver, formFrom, isStarterBy, TREND_METRICS, type FormGame } from "./teamViewTrends";
import { scheduleDays, matchupRating, shortName, scheduleCells, startersPlaying, playsOn, parseScheduleOpt, type SchedDay } from "./teamViewSchedule";
import { cellViewAnswers, parseTeamCellView } from "./teamViewCells";

// ── Splits ──────────────────────────────────────────────────────────────────

const H9 = ["R", "H", "2B", "HR", "RBI", "SB", "AVG", "OBP", "SLG"];
const P9 = ["W", "L", "K_P", "SV", "HLD", "QS", "ERA", "WHIP", "K9"];
const RALEIGH_VL = { plateAppearances: 197, atBats: 167, hits: 30, doubles: 5, triples: 0, homeRuns: 9, rbi: 29, baseOnBalls: 25, hitByPitch: 3, sacFlies: 2, avg: ".180", obp: ".289", slg: ".377", ops: ".636" };
const RALEIGH_H = { ...RALEIGH_VL, plateAppearances: 266, atBats: 226, hits: 45, runs: 27, stolenBases: 2, caughtStealing: 0, homeRuns: 13, rbi: 45, avg: ".199", ops: ".710" };

test("Splits, hitters: PA and H/AB, then the league's categories; a hand split has no runs or steals (a dash, never 0)", () => {
  assert.deepEqual(splitCells(RALEIGH_VL, false, "vl", H9), { PA: 197, HAB: "30/167", R: null, H: 30, "2B": 5, HR: 9, RBI: 29, SB: null, AVG: 0.18, OBP: 0.289, SLG: 0.377 });
  const home = splitCells(RALEIGH_H, false, "h", H9)!;
  assert.deepEqual([home.R, home.SB, home.AVG], [27, 2, 0.199]);
  assert.deepEqual(Object.keys(home), ["PA", "HAB", ...H9], "the lead columns, then the league's order");
});

test("Splits, hitters: a category that reads a number MLB left off the line is a dash, never a false 0", () => {
  const bare = { plateAppearances: 10, atBats: 9, hits: 3, homeRuns: 1, rbi: 2 };
  const cells = splitCells(bare, false, "h", ["H", "2B", "OBP", "TB"])!;
  assert.equal(cells.H, 3);
  assert.equal(cells["2B"], null, "no doubles on the line");
  assert.equal(cells.OBP, null, "no walks, no stated OBP");
  assert.equal(cells.TB, null, "total bases read the doubles and triples");
});

test("Splits, pitchers: batters faced and innings, then the categories; by batter hand no wins, saves, holds or earned runs", () => {
  const vr = { battersFaced: 476, outs: 330, strikeOuts: 137, baseOnBalls: 23, hits: 80, homeRuns: 10, whip: "0.93" };
  const c = splitCells(vr, true, "vr", P9)!;
  assert.deepEqual(Object.keys(c), ["TBF", "IP", ...P9]);
  assert.equal(c.TBF, 476);
  assert.equal(c.IP, 110);
  assert.deepEqual([c.W, c.L, c.SV, c.HLD, c.QS, c.ERA], [null, null, null, null, null, null]);
  assert.equal(c.K_P, 137);
  assert.equal(c.WHIP, 0.93, "the WHIP MLB states");
  assert.ok(Math.abs((c.K9 as number) - 11.209) < 0.001);
  // Home and road carry the decisions and the earned runs.
  const home = splitCells({ ...vr, wins: 6, losses: 2, saves: 0, holds: 0, earnedRuns: 30, era: "2.45" }, true, "h", P9)!;
  assert.deepEqual([home.W, home.L, home.ERA, home.QS], [6, 2, 2.45, null], "no split states a quality start");
});

test("Splits: no line, or an empty one, is no row (dashes)", () => {
  assert.equal(splitCells(null, false, "vl", H9), null);
  assert.equal(splitCells({ plateAppearances: 0 }, false, "a", H9), null);
  assert.equal(splitCells({ battersFaced: 0 }, true, "h", P9), null);
  assert.equal(splitCells({ plateAppearances: 4, atBats: 4, hits: 0, avg: "-.--", ops: ".---" }, false, "h", ["AVG"])!.AVG, 0, "no stated AVG: 0 for 4 derives .000");
  assert.equal(parseSplitOpt("x"), "vl");
  assert.deepEqual(["vl", "vr", "h", "a"].map((o) => isHandSplit(o as any)), [true, true, false, false]);
});

// ── Trends ──────────────────────────────────────────────────────────────────

test("Trends: the window's value and its change from the season, colored by the metric's direction", () => {
  const ops = TREND_METRICS.H.find((m) => m.key === "OPS")!, k = TREND_METRICS.H.find((m) => m.key === "KPCT")!;
  assert.deepEqual(trendCell(ops, { ops: 0.417 }, { ops: 0.66 }), { v: 0.417, d: -0.243, t: "down" });
  assert.deepEqual(trendCell(ops, { ops: 0.68 }, { ops: 0.67 }), { v: 0.68, d: 0.01, t: "flat" }, "under 4% of the season reads flat");
  assert.deepEqual(trendCell(k, { so: 5, pa: 50 }, { so: 30, pa: 100 }), { v: 10, d: -20, t: "up" }, "fewer strikeouts is good for a hitter");
  assert.deepEqual(trendCell(ops, { ops: 0.8 }, null), { v: 0.8, d: null, t: null });
  assert.equal(trendCell(ops, {}, { ops: 0.7 }), null);
});

test("Trends: counting stats per 600 PA, a pitcher's rates per batter faced (bf in a window, tbf over the season)", () => {
  const h = trendCells({ hits: 3, ab: 24, ops: 0.417, hr: 0, sb: 0, rbi: 1, so: 7, pa: 28 }, { hits: 82, ab: 451, ops: 0.66, hr: 23, sb: 2, rbi: 69, so: 164, pa: 530 }, false);
  assert.deepEqual(h.HR600, { v: 0, d: -26, t: "down" });
  assert.deepEqual(h.RBI600, { v: 21, d: -57, t: "down" });
  const p = trendCells({ era: 2.769, whip: 1.308, so: 11, bb: 3, bf: 53 }, { era: 2.6, whip: 0.97, so: 186, bb: 27, tbf: 620 }, true);
  assert.deepEqual(Object.keys(p), ["ERA", "WHIP", "KPCT", "BBPCT", "KBBPCT"]);
  assert.deepEqual(p.KPCT, { v: 20.8, d: -9.2, t: "down" });
  assert.deepEqual(p.KBBPCT, { v: 15.1, d: -10.6, t: "down" });
});

const hg = (date: string, ab: number, hits: number, tb: number, bb = 0): FormGame => ({ date, stats: { ab, hits, tb, bb, hbp: 0, sf: 0 } });
const pg = (date: string, s: Partial<Record<string, number>>): FormGame => ({ date, stats: { ip: 0, er: 0, r: 0, so: 0, bb: 0, h: 0, gs: 0, saves: 0, ...s } as Record<string, number> });

test("Recent Form, hitters: each game's OPS over it and the six before it, from the window's start", () => {
  const log = [hg("2026-08-01", 4, 1, 1), hg("2026-08-10", 4, 2, 5), hg("2026-08-16", 4, 0, 0), hg("2026-08-20", 3, 1, 4, 1), hg("2026-09-14", 4, 4, 8)];
  const f = hitterForm(log, "2026-08-15", "2026-09-13", 0.66)!;
  assert.equal(f.kind, "ops");
  assert.deepEqual(f.pts.map((p) => p.d), ["08-16", "08-20"], "from the window's start through the date");
  assert.equal(f.pts[0].v, Number(opsOver(log.slice(0, 3))!.toFixed(3)));
  assert.equal(f.tone, f.pts[1].v >= 0.66 * 1.05 ? "good" : f.pts[1].v <= 0.66 * 0.95 ? "bad" : "even");
  assert.equal(hitterForm([hg("2026-09-01", 4, 1, 1)], "2026-08-15", "2026-09-13", 0.7), null, "one point is no line");
});

test("Game Score (Bill James v1)", () => {
  // 7 IP, 0 R, 9 K, 3 H, 1 BB: 50 + 21 outs + 2 x 3 innings past the fourth + 9 - 6 - 1 = 79.
  assert.equal(gameScore({ ip: 7, er: 0, r: 0, so: 9, h: 3, bb: 1 }), 79);
  // 5 IP, 4 R (3 earned), 4 K, 7 H, 2 BB: 50 + 15 + 2 + 4 - 14 - 12 - 2 - 2 = 41.
  assert.equal(gameScore({ ip: 5, er: 3, r: 4, so: 4, h: 7, bb: 2 }), 41);
  assert.equal(gameScore({ ip: 2 + 1 / 3, er: 5, so: 1, h: 6, bb: 3 }), 50 + 7 + 1 - 12 - 20 - 3);
});

test("Recent Form, pitchers: a starter's last ten Game Scores, a reliever's last fourteen outings", () => {
  const starts = Array.from({ length: 12 }, (_, i) => pg(`2026-07-${String(i + 1).padStart(2, "0")}`, { gs: 1, ip: 6, so: 6, h: 5, bb: 2, er: i % 3, r: i % 3 }));
  const sp = pitcherForm(starts, "2026-09-13")!;
  assert.equal(sp.kind, "gs");
  assert.equal(sp.pts.length, 10);
  assert.equal(sp.pts[0].d, "07-03");
  // 6 IP, 6 K, 5 H, 2 BB: 66 less four an earned run.
  assert.deepEqual(sp.pts.slice(0, 3).map((p) => [p.v, p.t]), [[58, "even"], [66, "good"], [62, "good"]]);
  const outings = Array.from({ length: 16 }, (_, i) => pg(`2026-08-${String(i + 1).padStart(2, "0")}`, { ip: 1, er: i === 5 ? 2 : 0, saves: i % 2 }));
  const rp = pitcherForm(outings, "2026-09-13")!;
  assert.equal(rp.kind, "rp");
  assert.equal(rp.pts.length, 14);
  assert.deepEqual(rp.pts[3], { d: "08-06", v: 2, t: "bad", sv: true }, "a save with runs: red");
  assert.deepEqual(rp.pts[4], { d: "08-07", v: 0, t: "good" });
  assert.deepEqual(rp.pts[5], { d: "08-08", v: 0, t: "good", sv: true }, "a scoreless save: solid green");
  assert.equal(pitcherForm(outings, "2026-07-01"), null, "nothing before the date");
  assert.equal(isStarterBy(3), false);
  assert.equal(isStarterBy(4), true);
  assert.equal(formFrom("2026-09-13"), "2026-08-15");
});

// ── Schedule ────────────────────────────────────────────────────────────────

test("Schedule: the seven days after the date, Stream Scores on a 1-to-10 scale, short names", () => {
  assert.deepEqual(scheduleDays("2026-09-13"), ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20"]);
  assert.deepEqual(scheduleDays("2026-10-30").slice(0, 2), ["2026-10-31", "2026-11-01"], "across a month");
  assert.deepEqual([50, 72.4, 4, 130, null].map((s) => matchupRating(s)), [5, 7.2, 1, 10, null]);
  assert.equal(shortName("Reid Detmers"), "R. Detmers");
  assert.equal(shortName("Jose Luis Quintana"), "J. Luis Quintana");
  assert.equal(shortName(null), null);
  assert.equal(parseScheduleOpt("rate"), "rate");
  assert.equal(parseScheduleOpt("x"), "opp");
});

const g = (opp: string, extra: object = {}) => ({ opp, home: false, ...extra });

test("Schedule: Games and Avg; a starter counts and rates his starts", () => {
  const hitter: SchedDay[] = [[g("LAA", { r: 3.4 })], [g("LAA", { r: 6.5 })], "Off", [g("COL", { r: 7.2 }), g("COL", { r: 5.8 })], "Off", "Off", [g("COL", { r: null })]];
  const c = scheduleCells(hitter, { starter: false });
  assert.equal(c.GMS, 5);
  assert.equal(c.AVGR, 5.7);
  assert.equal(c.D3, "Off");
  const sp: SchedDay[] = [[g("CIN", { starts: true, r: 4.8 })], [g("CIN", { starts: false, dim: true })], "Off", "Off", "Off", [g("SF", { starts: true, r: 7.7 })], "Off"];
  const s = scheduleCells(sp, { starter: true });
  assert.equal(s.GMS, "2 GS");
  assert.equal(s.AVGR, 6.3);
  assert.deepEqual(scheduleCells(Array(7).fill("IL"), { starter: false }), { D1: "IL", D2: "IL", D3: "IL", D4: "IL", D5: "IL", D6: "IL", D7: "IL", GMS: null, AVGR: null });
});

test("Schedule: the Total row counts the starters playing each day; a starter only on his starts", () => {
  const rows = [
    { days: [[g("A")], "Off", [g("B")], "Off", "Off", "Off", "Off"] as SchedDay[], starter: false },
    { days: [[g("A", { starts: true })], [g("A", { starts: false, dim: true })], "Off", "Off", "Off", "Off", "Off"] as SchedDay[], starter: true },
  ];
  assert.deepEqual(startersPlaying(rows), { D1: 2, D2: 0, D3: 1, D4: 0, D5: 0, D6: 0, D7: 0 });
  assert.equal(playsOn("IL", false), false);
});

test("wave B's views and the ranges they answer", () => {
  for (const v of ["trends", "splits", "sched"]) assert.equal(parseTeamCellView(v), v);
  const day = { kind: "stats", span: 1 } as const, l7 = { kind: "stats", span: 7 } as const, season = { kind: "stats", span: "season" } as const;
  const past = { kind: "past", season: 2025 } as const;
  assert.deepEqual([day, l7, season, past].map((r) => cellViewAnswers("trends", r)), [false, true, false, false]);
  for (const v of ["splits", "sched"] as const) assert.deepEqual([day, l7, season, past].map((r) => cellViewAnswers(v, r)), [true, false, false, false], v);
});
