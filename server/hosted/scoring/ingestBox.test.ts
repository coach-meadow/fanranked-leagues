import { test } from "node:test";
import assert from "node:assert/strict";
import { boxscoreToEvents } from "./ingest";

// A real statsapi boxscore player blob (gamePk 823570, Sep 20 2026), trimmed to one batter and one pitcher.
const BATTING = { gamesPlayed: 1, runs: 1, doubles: 1, triples: 0, homeRuns: 1, strikeOuts: 1, baseOnBalls: 1, intentionalWalks: 1, hits: 2, hitByPitch: 0, atBats: 4, caughtStealing: 0, stolenBases: 1, groundIntoDoublePlay: 1, plateAppearances: 6, totalBases: 7, rbi: 2, leftOnBase: 3, sacBunts: 1, sacFlies: 0 };
const FIELDING = { assists: 2, putOuts: 3, errors: 1, chances: 6 };
const PITCHING = { gamesStarted: 1, runs: 4, homeRuns: 2, strikeOuts: 7, baseOnBalls: 2, intentionalWalks: 1, hits: 5, hitByPitch: 1, numberOfPitches: 101, inningsPitched: "6.0", wins: 1, losses: 0, saves: 0, saveOpportunities: 0, holds: 0, blownSaves: 0, earnedRuns: 3, battersFaced: 26, outs: 18, gamesPitched: 1, completeGames: 0, shutouts: 0, pitchesThrown: 101, hitBatsmen: 1, balks: 1, wildPitches: 2, gamesFinished: 0 };

test("boxscoreToEvents: ingests the widened batting, fielding and pitching line", () => {
  const ev = boxscoreToEvents(823570, "2026-09-20", "p1", BATTING as any, PITCHING as any, FIELDING as any);
  const by = Object.fromEntries(ev.map((e) => [e.stat, e.value]));
  // Batting
  assert.equal(by.PA, 6);
  assert.equal(by.IBB, 1);
  assert.equal(by.GIDP, 1);
  assert.equal(by.SAC, 1);
  assert.equal(by.LOB, 3);
  assert.equal(by.TB, undefined, "TB is derived at aggregation time, never stored");
  // Fielding
  assert.equal(by.E, 1);
  assert.equal(by.A, 2);
  assert.equal(by.PO, 3);
  // Pitching
  assert.equal(by.OUTS, 18);
  assert.equal(by.G_P, 1);
  assert.equal(by.GS, 1);
  assert.equal(by.R_P, 4);
  assert.equal(by.HR_P, 2);
  assert.equal(by.IBB_P, 1);
  assert.equal(by.HBP_P, 1);
  assert.equal(by.WP, 2);
  assert.equal(by.BK, 1);
  assert.equal(by.TBF, 26);
  assert.equal(by.PC, 101);
  assert.equal(by.QS, 1);
  // Zeros are never written, and keys stay game:player:stat so corrections line up.
  assert.equal(by.CG, undefined);
  assert.equal(by.SVO, undefined);
  assert.ok(ev.every((e) => e.sourceEventKey === `823570:p1:${e.stat}`));
  assert.equal(new Set(ev.map((e) => e.stat)).size, ev.length);
});

test("boxscoreToEvents: the old five-argument call still works (no fielding line)", () => {
  const ev = boxscoreToEvents(1, "2026-09-20", "p2", { atBats: 3, hits: 1 } as any, undefined);
  assert.deepEqual(ev.map((e) => e.stat).sort(), ["AB", "H"]);
});
