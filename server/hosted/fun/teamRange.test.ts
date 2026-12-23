/** The cell window and the ranges a cell view answers, now that team-day and the Players tab's views share them (teamRange.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cellsAnswer, cellWindowOf, type TeamRange } from "./teamRange";

const base = (over: Partial<TeamRange>): TeamRange => ({
  asked: { kind: "stats", span: 14 }, sel: { kind: "stats", span: 14 }, seasonMode: null, offSeasonRead: false, statsRange: true, span: 14,
  windows: null, clamped: { from: "2026-08-31", to: "2026-09-13" }, mlbOnly: false, lineFrom: "2026-08-31", lineTo: "2026-09-13", from: "2026-08-31", seasonYear: 2026,
  range: { kind: "stats", span: "14", from: "2026-08-31", to: "2026-09-13", label: "Last 14 Days" }, ...over,
});

test("a window scores its own days in the league's season; a scored league's days name their season", () => {
  assert.deepEqual(cellWindowOf(base({}), { seasonYear: 2027 }), { season: 2027, from: "2026-08-31", to: "2026-09-13", wholeSeason: false });
  assert.deepEqual(cellWindowOf(base({ windows: [{ from: "2026-03-26", to: "2026-09-27" }] }), { seasonYear: 2027 }).season, 2026);
  assert.equal(cellWindowOf(base({ span: "season" }), { seasonYear: 2026 }).wholeSeason, true);
});

test("Offseason Mode's Season reads the season just played, whole, and answers as the Season asked", () => {
  const off = base({ asked: { kind: "stats", span: "season" }, sel: { kind: "past", season: 2026 }, offSeasonRead: true, statsRange: false, span: 1, range: { kind: "stats", span: "season", from: "2026-03-26", to: "2026-09-27", label: "2026 Season" } });
  assert.deepEqual(cellWindowOf(off, { seasonYear: 2027 }), { season: 2026, from: "2026-03-26", to: "2026-09-27", wholeSeason: true });
  assert.equal(cellsAnswer("z", off), true);
  assert.equal(cellsAnswer("z", base({ asked: { kind: "stats", span: 1 }, sel: { kind: "stats", span: 1 }, span: 1 })), false);
});
