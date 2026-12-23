/**
 * L23: the team-day route's row side, row points and totals math moved into its owners
 * (shared/hosted/rosterSlots.rowIsPitcher, shared/hosted/teamDayTotals, kinds.dayRowMultiplier). The reference
 * functions below are the route's inline expressions copied verbatim from before the move; every case runs through
 * both and must agree exactly.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { isHitterPos, isNonScoringSlot, isPitcherOnlyPos, isPitcherPos, rowIsPitcher, type CustomSlot } from "@shared/hosted/rosterSlots";
import { pointsScore, pointsScoreRaw, sumStatLines, DEFAULT_POINTS_WEIGHTS, scoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { starterPoints } from "@shared/hosted/pointsMatchup";
import { bothSides, countedSideTotals, countingRows, dayRowPoints, playingCount, rowSideTotals, scoresPoints, sideTotals, splitCounted, teamTotals, type DayTotalRow } from "@shared/hosted/teamDayTotals";
import { dayRowMultiplier, roundMultiplier } from "./kinds";

// ── Reference copies of the route's old inline code (hostedFun.routes.ts team-day, main at d57fac5) ──────────────
function oldSide(slot: string | null, positions: string[], custom: CustomSlot[]): boolean {
  const customPitch = new Set(custom.filter((c) => c.eligible.every((e) => e === "SP" || e === "RP" || e === "P")).map((c) => c.key as string));
  const pitcherSlot = (s: string | null) => s === "SP" || s === "RP" || s === "P" || (!!s && customPitch.has(s));
  const hitterSlot = (s: string | null) => !!s && (["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL"].includes(s) || (/^X\d$/.test(s) && !customPitch.has(s)));
  return pitcherSlot(slot) ? true : hitterSlot(slot) ? false : isPitcherPos(positions) && !isHitterPos(positions);
}
function oldRowPoints(game: { format?: string | null; multipliers?: Record<string, number> }, line: StatLine, weights: Record<string, number>, sctx: any, round: string | null, dyn: boolean, mlbOnly: boolean): number | null {
  // P3: the multiplier applies to the unrounded points, rounded once.
  return (game.format ?? "points") === "points" && !mlbOnly ? Math.round(pointsScoreRaw(line, weights, sctx) * (round && !dyn ? roundMultiplier(game as any, round) : 1) * 100) / 100 : null;
}
function oldTotals(hitters: any[], pitchers: any[], hitCats: string[], pitCats: string[], sctx: any, byDay: boolean, mlbOnly: boolean) {
  const playing = (list: any[]) => list.filter((p) => p.game).length;
  const counts = (list: any[]) => (byDay ? list.filter((p) => !isNonScoringSlot(p.slot)) : list);
  const side = (list: any[], cats: string[]) => {
    const c = counts(list);
    return sideTotals(sumStatLines(c.map((p) => p.line)), cats, sctx, { points: mlbOnly ? null : starterPoints(c.map((p) => ({ points: p.points }))), played: c.filter((p) => p.played).length, playing: playing(list) });
  };
  const h = side(hitters, hitCats), p = side(pitchers, pitCats);
  return { totals: { hitters: h, pitchers: p, starterPoints: bothSides(h.points, p.points) }, counted: counts([...hitters, ...pitchers]) };
}
function oldLedgerTotals(lines: Map<string, StatLine>, sideOf: Map<string, boolean>, hitters: any[], pitchers: any[], hitCats: string[], pitCats: string[], sctx: any, format: string | null | undefined, weights: Record<string, number>) {
  const playing = (list: any[]) => list.filter((p) => p.game).length;
  const split = splitCounted(lines, (id) => !!sideOf.get(id));
  const pts = (line: StatLine) => ((format ?? "points") === "points" ? pointsScore(line, weights, sctx) : 0);
  const h = sideTotals(split.hitters.line, hitCats, sctx, { points: pts(split.hitters.line), played: split.hitters.ids.length, playing: playing(hitters) });
  const p = sideTotals(split.pitchers.line, pitCats, sctx, { points: pts(split.pitchers.line), played: split.pitchers.ids.length, playing: playing(pitchers) });
  return { hitters: h, pitchers: p, starterPoints: bothSides(h.points, p.points) };
}

// ── Representative inputs ──────────────────────────────────────────────────────────────────────────────────────
const CUSTOM: CustomSlot[] = [
  { key: "X1", label: "Arms", eligible: ["SP", "RP"], count: 1 },
  { key: "X2", label: "Corner", eligible: ["1B", "3B"], count: 1 },
  { key: "X3", label: "Swing", eligible: ["SS", "P"], count: 1 },
  { key: "X4", label: "Empty", eligible: [], count: 0 },
];
const SLOTS: (string | null)[] = [null, "C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P", "BN", "IR", "IR60", "NA", "TAXI", "MiLB", "auto", "X1", "X2", "X3", "X4", "X5", "X0", "X10", "bench", "", "sp"];
const POSITIONS: string[][] = [[], ["SP"], ["RP"], ["P"], ["sp"], ["SP", "RP"], ["SP", "DH"], ["OF"], ["C", "1B"], ["UT"], ["DH"], ["RP", "OF"]];

const HIT: StatLine = { AB: 4, H: 2, "2B": 1, HR: 1, R: 2, RBI: 3, BB: 1, SB: 1, K_B: 1 };
const HIT2: StatLine = { AB: 3, H: 1, R: 0, RBI: 0, BB: 0, K_B: 2 };
const PIT: StatLine = { OUTS: 19, K_P: 7, ER: 2, H_P: 5, BB_P: 1, W: 1, QS: 1 };
const PIT2: StatLine = { OUTS: 3, K_P: 1, ER: 0, SV: 1 };
const LINES: StatLine[] = [{}, HIT, HIT2, PIT, PIT2, { OUTS: 1, ER: 3, H_P: 3 }];
const WEIGHTS: Record<string, number>[] = [DEFAULT_POINTS_WEIGHTS, {}, { H: 1.3, "1B": 0.7, HR: 4.1, IP: 2.9, ER: -1.7 }];
const sctx = scoringContext({});

test("rowIsPitcher matches the route's old side rule for every slot, position set and custom slot list", () => {
  for (const custom of [[], CUSTOM]) for (const slot of SLOTS) for (const pos of POSITIONS) {
    assert.equal(rowIsPitcher(slot, pos, custom), oldSide(slot, pos, custom), `slot=${slot} pos=${pos.join("/")} custom=${custom.length}`);
  }
});

test("isPitcherOnlyPos: a pitcher with no hitter position", () => {
  assert.equal(isPitcherOnlyPos(["SP"]), true);
  assert.equal(isPitcherOnlyPos(["SP", "RP"]), true);
  assert.equal(isPitcherOnlyPos(["SP", "DH"]), false);
  assert.equal(isPitcherOnlyPos([]), false);
  assert.equal(isPitcherOnlyPos(["OF"]), false);
});

test("rowIsPitcher: seats decide before positions", () => {
  assert.equal(rowIsPitcher("UTIL", ["SP"]), false);
  assert.equal(rowIsPitcher("P", ["OF"]), true);
  assert.equal(rowIsPitcher("X1", ["OF"], CUSTOM), true);
  assert.equal(rowIsPitcher("X2", ["SP"], CUSTOM), false);
  assert.equal(rowIsPitcher("BN", ["SP"]), true);
  assert.equal(rowIsPitcher("BN", ["SP", "DH"]), false);
});

test("dayRowPoints with dayRowMultiplier matches the route's row points, rounded once", () => {
  const games = [{}, { format: "points" }, { format: null }, { format: "roto" }, { format: "points", multipliers: { WC: 1.25, WS: 3 } }];
  for (const game of games) for (const line of LINES) for (const weights of WEIGHTS) for (const round of [null, "WC", "DS", "LCS", "WS", "XX"]) for (const dyn of [false, true]) for (const mlbOnly of [false, true]) {
    const now = dayRowPoints(line, weights, sctx, { format: (game as any).format, mlbOnly, multiplier: dayRowMultiplier(game as any, round, dyn) });
    assert.equal(now, oldRowPoints(game as any, line, weights, sctx, round, dyn, mlbOnly));
  }
});

test("dayRowMultiplier: the round's multiplier, never in a dynasty league", () => {
  assert.equal(dayRowMultiplier({}, "WS", false), 2);
  assert.equal(dayRowMultiplier({}, "WS", true), 1);
  assert.equal(dayRowMultiplier({}, null, false), 1);
  assert.equal(dayRowMultiplier({ multipliers: { LCS: 1.75 } }, "LCS", false), 1.75);
});

test("dayRowPoints: to the cent, null off points or on an mlbOnly day", () => {
  assert.equal(dayRowPoints(HIT, DEFAULT_POINTS_WEIGHTS, sctx, { format: undefined, mlbOnly: false, multiplier: 1.5 }), Math.round(pointsScoreRaw(HIT, DEFAULT_POINTS_WEIGHTS, sctx) * 1.5 * 100) / 100);
  assert.equal(dayRowPoints(HIT, DEFAULT_POINTS_WEIGHTS, sctx, { format: "roto", mlbOnly: false, multiplier: 1 }), null);
  assert.equal(dayRowPoints(HIT, DEFAULT_POINTS_WEIGHTS, sctx, { format: "points", mlbOnly: true, multiplier: 1 }), null);
  assert.equal(scoresPoints(null), true);
  assert.equal(scoresPoints("categories"), false);
});

function rowsFor(seed: number) {
  const slots = ["C", "1B", "BN", "IR", "UTIL", null, "MiLB", "OF", "SP", "RP", "BN", "P"];
  const lines = [HIT, HIT2, {}, PIT, PIT2, HIT];
  return Array.from({ length: 8 }, (_, i) => {
    const line = lines[(i + seed) % lines.length];
    const pts = (i + seed) % 5 === 0 ? null : Math.round(pointsScore(line, DEFAULT_POINTS_WEIGHTS, sctx) * 100) / 100;
    return { playerId: `p${seed}-${i}`, slot: slots[(i * 3 + seed) % slots.length], line, points: pts, played: Object.keys(line).length > 0, game: (i + seed) % 3 === 0 ? null : { status: "Final", final: true } };
  });
}

test("rowSideTotals / teamTotals / countingRows match the route's old row totals", () => {
  const hitCats = ["R", "HR", "RBI", "SB", "AVG", "OBP"], pitCats = ["W", "K_P", "ERA", "WHIP", "SV"];
  for (let seed = 0; seed < 12; seed++) for (const byDay of [false, true]) for (const mlbOnly of [false, true]) {
    const hitters = rowsFor(seed), pitchers = rowsFor(seed + 5);
    const old = oldTotals(hitters, pitchers, hitCats, pitCats, sctx, byDay, mlbOnly);
    const now = teamTotals(rowSideTotals(hitters, hitCats, sctx, { startersOnly: byDay, mlbOnly }), rowSideTotals(pitchers, pitCats, sctx, { startersOnly: byDay, mlbOnly }));
    assert.deepEqual(now, old.totals);
    assert.deepEqual(countingRows([...hitters, ...pitchers], byDay), old.counted);
    assert.equal(playingCount(hitters), hitters.filter((p) => p.game).length);
  }
});

test("countedSideTotals / teamTotals match the route's old ledger totals", () => {
  const hitCats = ["R", "HR", "AVG"], pitCats = ["K_P", "ERA", "WHIP"];
  const lines = new Map<string, StatLine>([["a", HIT], ["b", HIT2], ["c", PIT], ["d", PIT2], ["e", {}], ["f", HIT]]);
  const sideOf = new Map<string, boolean>([["a", false], ["b", false], ["c", true], ["d", true], ["e", true]]);
  const hitters = rowsFor(1), pitchers = rowsFor(4);
  for (const format of [undefined, null, "points", "roto"]) for (const weights of WEIGHTS) {
    const split = splitCounted(lines, (id) => !!sideOf.get(id));
    const now = teamTotals(
      countedSideTotals(split.hitters, hitCats, sctx, { format, weights, playing: playingCount(hitters) }),
      countedSideTotals(split.pitchers, pitCats, sctx, { format, weights, playing: playingCount(pitchers) }),
    );
    assert.deepEqual(now, oldLedgerTotals(lines, sideOf, hitters, pitchers, hitCats, pitCats, sctx, format, weights));
  }
});

test("rowSideTotals: starters only on a by-day league, points null on an mlbOnly day", () => {
  const rows: DayTotalRow[] = [
    { slot: "C", line: { AB: 4, H: 2 }, points: 3.5, played: true, game: { final: true } },
    { slot: "BN", line: { AB: 4, H: 4 }, points: 9, played: true, game: { final: true } },
    { slot: "IR", line: {}, points: null, played: false, game: null },
  ];
  const t = rowSideTotals(rows, ["AVG"], sctx, { startersOnly: true, mlbOnly: false });
  assert.equal(t.points, 3.5);
  assert.equal(t.H, 2);
  assert.equal(t.played, 1);
  assert.equal(t.playing, 2);
  const all = rowSideTotals(rows, ["AVG"], sctx, { startersOnly: false, mlbOnly: true });
  assert.equal(all.points, null);
  assert.equal(all.H, 6);
  assert.equal(all.played, 2);
});
