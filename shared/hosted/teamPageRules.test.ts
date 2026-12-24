/** The rules My Team's desktop cards print by: Lineup Check's rows, Probable Starts by day, the trophy
 *  rows, the Team Log's axis, shares and game words, Next Up's day count and the tuned table's columns.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gameWords, monthWords } from "../baseball/gameLog";
import { daysLeftText } from "./calendar";
import { lineupIssueRow, lineupIssues, probablesByDay } from "./lineupIntel";
import { logShares, type LineupLogRow } from "./lineupLog";
import { fmtProjWhole } from "./numberFormats";
import { trophyRows } from "./seasonAwards";
import { logAxis } from "./teamLogCalendar";
import { heldSplitColumns } from "./teamViewSplits";

const p = (playerId: string, positions: string[], slot: string | null, o: Partial<{ onIl: boolean; hasGame: boolean; promoted: boolean }> = {}) => ({ playerId, name: playerId, positions, slot, onIl: false, hasGame: true, promoted: false, ...o });

test("lineupIssueRow: why, and the seat that fixes it", () => {
  const rows = lineupIssues([p("A", ["1B"], "1B", { onIl: true }), p("B", ["1B"], "BN"), p("C", ["OF"], "MiLB", { promoted: true })], { "1B": 1, C: 1, MiLB: 1, BN: 5 }).map(lineupIssueRow);
  assert.deepEqual(rows.map((r) => [r.title, r.why, r.fix]), [
    ["A", "On the IL in your 1B spot. B plays today", { label: "Swap", playerId: "B", slot: "1B", displace: "A" }],
    ["C", "Up with the big club, still in a minors spot", { label: "Activate", playerId: "C", slot: "auto", displace: null }],
    ["1 open C spot", "", null],
  ]);
});

test("lineupIssueRow: an open spot keeps who could fill it and the league's floor", () => {
  const row = lineupIssueRow(lineupIssues([p("D", ["C"], "BN", { hasGame: true })], { C: 2, BN: 3 }, { C: 1 }).find((i) => i.kind === "empty_slot")!);
  assert.equal(row.title, "2 open C spots");
  assert.match(row.why, /The league requires 1 C starter$/);
});

test("probablesByDay: earliest day first, a two-start pitcher under both", () => {
  const start = (id: string, ...dates: string[]) => ({ playerId: id, name: id, team: "NYY", dates: dates.map((date) => ({ date, opponent: "BOS", home: true })) });
  assert.deepEqual(probablesByDay([start("two", "2026-07-11", "2026-07-17"), start("one", "2026-07-11")]).map((d) => [d.date, d.starts.map((s) => s.playerId)]), [["2026-07-11", ["two", "one"]], ["2026-07-17", ["two"]]]);
});

test("trophyRows: titles, each honor's years, the weekly count", () => {
  const rows = trophyRows({ titles: 0, season: 2026, current: [{ label: "Best record", season: 2026 }], past: [{ label: "Runner-up", season: 2019 }, { label: "Runner-up", season: 2023 }], weekly: [{ label: "Week 3 Team of the Week" }] });
  assert.deepEqual(rows, [{ label: "Titles", value: "0" }, { label: "Best record", value: "2026" }, { label: "Runner-up", value: "2023, 2019" }, { label: "Team of the Week, 2026", value: "1 time" }]);
});

test("logAxis: months over a season, weeks over a month, days over a week", () => {
  assert.deepEqual(logAxis("2026-03-26", 60).map((t) => t.label), ["Apr", "May"]);
  assert.deepEqual(logAxis("2026-07-01", 14).map((t) => t.label), ["Jul 1", "Jul 8"]);
  assert.equal(logAxis("2026-07-01", 7).length, 7);
});

test("logShares: most first, each a percent of the team's total and a bar against the leader", () => {
  const row = (name: string, HR: number) => ({ playerId: name, name, stats: { HR } }) as unknown as LineupLogRow;
  assert.deepEqual(logShares([row("a", 5), row("b", 10)], 20, (r) => r.stats.HR ?? 0).map((x) => [x.row.name, x.value, x.share, x.bar]), [["b", 10, 50, 1], ["a", 5, 25, 0.5]]);
  assert.equal(logShares([row("a", 0)], 0, () => 0)[0].share, null);
});

test("gameWords and monthWords: a game and a month in words", () => {
  const g = { stats: { hits: 2, ab: 4, runs: 1, hr: 1, rbi: 3 } };
  assert.equal(gameWords(g, "hitting"), "2-4, R, HR, 3 RBI");
  assert.equal(monthWords([g], "hitting"), ".500, 1 HR");
  const s = { stats: { ip: 19 / 3, wins: 1, so: 7, er: 2, h: 5, bb: 1 } };
  assert.equal(gameWords(s, "pitching"), "6.1 IP, W, 7 K, 2 ER, 5 H, 1 BB");
  assert.equal(monthWords([], "pitching"), "");
});

test("daysLeftText, whole projections and the split columns somebody holds", () => {
  assert.deepEqual([0, 1, 36, -2].map(daysLeftText), ["Today", "1 day", "36 days", "2 days ago"]);
  assert.equal(fmtProjWhole("HR", 21.6), "22");
  assert.deepEqual(heldSplitColumns([{ key: "HR" }, { key: "SB" }], [{ HR: 3, SB: null }]).map((c) => c.key), ["HR"]);
});
