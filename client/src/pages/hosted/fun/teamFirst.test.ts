import { test } from "node:test";
import assert from "node:assert/strict";
import { collapseOpenRows, openLabel, showOpenBench, currentMatchupFor, currentWeekOf } from "./teamFirst";
import { rowsToDraw } from "@shared/hosted/seasonSchedule";
import { weekResults } from "./CatBoxes";

const row = (key: string, slot: string, player: any = null) => ({ key, slot, player });

test("open bench, IR and MiLB rows fold into one line each; empty starters stay", () => {
  const rows = [row("C-0", "C"), row("1B-0", "1B", { playerId: "p1" }), row("BN-0", "BN", { playerId: "p2" }), row("BN-open", "BN"), row("IR-open-0", "IR"), row("IR-open-1", "IR"), row("MiLB-0", "MiLB", { playerId: "p3" }), row("MiLB-open-0", "MiLB"), row("MiLB-open-1", "MiLB"), row("MiLB-open-2", "MiLB")];
  const out = collapseOpenRows(rows);
  assert.deepEqual(out.map((r) => [r.slot, r.player ? "p" : r.open ?? "empty"]), [["C", "empty"], ["1B", "p"], ["BN", "p"], ["BN", 1], ["IR", 2], ["MiLB", "p"], ["MiLB", 3]]);
  assert.equal(openLabel("BN", 1), "Adds a bench spot");
  assert.equal(openLabel("MiLB", 3), "3 open MiLB spots");
});

const M = (id: string, week: number, a: string, b: string | null, startsOn: string, endsOn: string, status = "scheduled", result?: any) => ({ id, week, franchiseA: a, franchiseB: b, startsOn, endsOn, status, result });

test("the strip shows this week's matchup with the live tally from my side", () => {
  const ms = [M("m1", 1, "me", "x", "2026-09-03", "2026-09-06", "final", { kind: "h2h_categories", wins: 7, losses: 8, ties: 3 }), M("m2", 2, "y", "me", "2026-09-07", "2026-09-13")];
  const live = { week: 2, matchups: [{ id: "m2", result: { kind: "h2h_categories", wins: 9, losses: 5, ties: 4 } }] };
  const s = currentMatchupFor(ms, live, "me", "2026-09-08")!;
  assert.equal(s.week, 2); assert.equal(s.opponentId, "y"); assert.equal(s.state, "live");
  assert.equal(s.mine, "5-9-4"); assert.equal(s.theirs, "9-5-4");
  assert.equal(s.kind, "categories"); assert.equal(s.myScore, "5"); assert.equal(s.theirScore, "9"); // I am B: their wins are my losses
  const f = currentMatchupFor(ms, live, "me", "2026-09-05")!;
  assert.equal(f.state, "final"); assert.equal(f.mine, "7-8-3"); assert.equal(f.theirs, "8-7-3");
});

test("the bench grows an open spot only while a starter or reserve from the same group is being moved", () => {
  const group = [{ playerId: "h1" }, { playerId: "h2" }, { playerId: "h3" }];
  const bench = [{ playerId: "h3" }];
  assert.equal(showOpenBench(null, group, bench), false, "idle: the bench is full");
  assert.equal(showOpenBench({ playerId: "h1" }, group, bench), true, "a starter moving gets a bench spot");
  assert.equal(showOpenBench({ playerId: "h3" }, group, bench), false, "a benched player moving does not");
  assert.equal(showOpenBench({ playerId: "p9" }, group, bench), false, "a pitcher moving gets no spot under the hitters");
  assert.equal(showOpenBench({ playerId: "h1", locked: true }, group, bench), false, "a locked player cannot move");
});

test("the Matchups tab opens on the week that holds today, else the next unscored week, else the last", () => {
  const ms = [M("m1", 1, "a", "b", "2026-09-03", "2026-09-06", "final"), M("m2", 2, "a", "b", "2026-09-07", "2026-09-13"), M("m3", 3, "a", "b", "2026-09-14", "2026-09-20")];
  assert.equal(currentWeekOf(ms, "2026-09-09"), 2);
  assert.equal(currentWeekOf(ms, "2026-09-06"), 1);
  assert.equal(currentWeekOf(ms, "2026-09-25"), 3);
  assert.equal(currentWeekOf([], "2026-09-09"), null);
});

test("between weeks the strip looks ahead, points leagues read a and b, byes are byes", () => {
  const ms = [M("m1", 1, "me", "x", "2026-09-03", "2026-09-06", "final", { kind: "h2h_points", a: 101.25, b: 88 }), M("m2", 2, "me", null, "2026-09-08", "2026-09-13")];
  const p = currentMatchupFor(ms, null, "me", "2026-09-04")!;
  assert.equal(p.mine, "101.3"); assert.equal(p.theirs, "88.0");
  assert.equal(p.kind, "points"); assert.equal(p.myScore, "101.3"); assert.equal(p.theirScore, "88.0");
  const n = currentMatchupFor(ms, null, "me", "2026-09-07")!;
  assert.equal(n.week, 2); assert.equal(n.state, "bye"); assert.equal(n.opponentId, null);
  assert.equal(currentMatchupFor(ms, null, "nobody", "2026-09-07"), null);
});

test("openLabel names the injured spot IL, not its IR key", () => {
  assert.equal(openLabel("IR", 2), "2 open IL spots");
  assert.equal(openLabel("IR60", 1), "1 open IL60 spot");
});

// Several opponents a period: one row a game, the same stat line in each.
const week = (n: number, start: string, end: string, status: string, results: any[]) => results.map((r, i) => (i % 2 ? M(`w${n}g${i}`, n, "o" + i, "me", start, end, status, r) : M(`w${n}g${i}`, n, "me", "o" + i, start, end, status, r)));
const pointsOf = (a: number, b: number) => ({ kind: "h2h_points", a, b });

test("several opponents: the strip carries the week's record and game count, the one-game strip carries neither", () => {
  const ms = [
    ...week(1, "2026-09-03", "2026-09-06", "final", [pointsOf(9, 1), pointsOf(1, 9), pointsOf(9, 1)]),
    ...week(2, "2026-09-07", "2026-09-13", "scheduled", [null, null, null]),
  ];
  const s = currentMatchupFor(ms, null, "me", "2026-09-05")!;
  assert.equal(s.week, 1); assert.equal(s.games, 3);
  // Row 1 has me on side b, so its 1-9 is a win for me.
  assert.deepEqual(s.record, { w: 3, l: 0, t: 0, games: 3 });
  const live = { week: 2, matchups: [{ id: "w2g0", result: pointsOf(5, 2) }, { id: "w2g1", result: pointsOf(5, 2) }] };
  const l = currentMatchupFor(ms, live, "me", "2026-09-08")!;
  assert.equal(l.week, 2); assert.equal(l.games, 3);
  assert.deepEqual(l.record, { w: 1, l: 1, t: 0, games: 2 }, "live tallies fold into every row; a game with no result yet does not count");
  const one = currentMatchupFor([M("m1", 1, "me", "x", "2026-09-03", "2026-09-06", "final", pointsOf(5, 2))], null, "me", "2026-09-04")!;
  assert.equal(one.games, undefined); assert.equal(one.record, undefined);
});

test("rowsToDraw: one opponent a period draws every row; several draw only the viewer's", () => {
  const rows = [M("a", 1, "me", "x", "", ""), M("b", 1, "y", "me", "", ""), M("c", 1, "y", "z", "", ""), M("d", 1, "x", "z", "", "")];
  assert.equal(rowsToDraw(rows, "me", 1).rows.length, 4);
  assert.equal(rowsToDraw(rows, "me", 1).trimmed, false);
  const k = rowsToDraw(rows, "me", 2);
  assert.deepEqual(k.rows.map((r) => r.id), ["a", "b"]); assert.equal(k.total, 4); assert.equal(k.trimmed, true);
  const none = rowsToDraw(rows, null, 2);
  assert.equal(none.rows.length, 0); assert.equal(none.total, 4);
  const playoff = rows.map((r) => ({ ...r, playoffRound: 1 }));
  assert.equal(rowsToDraw(playoff, "me", 2).rows.length, 4, "playoff rounds are one game a team");
});

test("weekResults: one letter a week, whatever the games a week", () => {
  const ms = [
    ...week(1, "", "", "final", [pointsOf(9, 1), pointsOf(9, 1), pointsOf(1, 9)]).map((m, i) => ({ ...m, franchiseA: "me", franchiseB: "o" + i })),
    ...week(2, "", "", "final", [pointsOf(1, 9), pointsOf(1, 9), pointsOf(9, 1)]).map((m, i) => ({ ...m, franchiseA: "me", franchiseB: "o" + i })),
    ...week(3, "", "", "final", [pointsOf(1, 1), pointsOf(9, 1)]).map((m, i) => ({ ...m, franchiseA: "me", franchiseB: "o" + i })),
    ...week(4, "", "", "scheduled", [null, null]).map((m, i) => ({ ...m, franchiseA: "me", franchiseB: "o" + i })),
  ];
  assert.deepEqual(weekResults(ms, "me"), ["W", "L", "W"]);
  // One game a week reads as before, and a bye is skipped.
  const one = [M("a", 2, "me", "x", "", "", "final", pointsOf(1, 2)), M("b", 1, "y", "me", "", "", "final", pointsOf(1, 2)), M("c", 3, "me", null, "", "", "final", { kind: "bye" })];
  assert.deepEqual(weekResults(one, "me"), ["W", "L"]);
});
