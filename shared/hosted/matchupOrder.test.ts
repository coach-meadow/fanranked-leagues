import { test } from "node:test";
import assert from "node:assert/strict";
import { categoriesWon, sideTotals, categoryTies, leftSide, matchupOrder, periodLetter, periodRecord, weekLetter, weekResults, opponentRecords } from "./matchupOrder";

const cats = (wins: number, losses: number, ties = 0) => ({ kind: "h2h_categories", wins, losses, ties });
const pts = (a: number, b: number) => ({ kind: "h2h_points", a, b });

test("sideTotals reads categories won a side, or points", () => {
  assert.deepEqual(sideTotals(cats(5, 12, 1)), { a: 5, b: 12 });
  assert.deepEqual(sideTotals(pts(101.5, 88)), { a: 101.5, b: 88 });
  assert.deepEqual(sideTotals({ kind: "h2h_points", a: "12.5", b: null }), { a: 12.5, b: 0 });
  assert.equal(sideTotals({ kind: "bye" }), null);
  assert.equal(sideTotals(null), null);
});

test("categoryTies counts only category matchups", () => {
  assert.equal(categoryTies(cats(5, 12, 2)), 2);
  assert.equal(categoryTies(cats(5, 12)), 0);
  assert.equal(categoryTies(pts(1, 1)), 0);
  assert.equal(categoryTies(undefined), 0);
});

test("the leader reads on the left when the viewer is not in the matchup", () => {
  assert.equal(leftSide(cats(5, 12), "me", "A", "B"), "b");
  assert.equal(leftSide(cats(12, 5), "me", "A", "B"), "a");
  assert.equal(leftSide(pts(80, 90), null, "A", "B"), "b");
});

test("a tie or an unplayed week keeps schedule order", () => {
  assert.equal(leftSide(cats(8, 8, 2), null, "A", "B"), "a");
  assert.equal(leftSide(null, null, "A", "B"), "a");
  assert.equal(leftSide(pts(0, 0), "me", "A", "B"), "a");
});

test("the viewer reads on the left in the viewer's matchup, even trailing or unplayed", () => {
  assert.equal(leftSide(cats(12, 5), "B", "A", "B"), "b");
  assert.equal(leftSide(null, "B", "A", "B"), "b");
  assert.equal(leftSide(cats(5, 12), "A", "A", "B"), "a");
  assert.equal(leftSide(cats(8, 8), "B", "A", "B"), "b");
});

test("a bye always reads in schedule order", () => {
  assert.equal(leftSide(null, "A", "A", null), "a");
  assert.equal(leftSide({ kind: "bye" }, null, "A", undefined), "a");
});

test("matchupOrder flips teams and the sides they read from together", () => {
  assert.deepEqual(matchupOrder({ franchiseA: "A", franchiseB: "B", result: cats(5, 12, 1) }, null), { flip: true, left: "B", right: "A", leftSide: "b", rightSide: "a" });
  assert.deepEqual(matchupOrder({ franchiseA: "A", franchiseB: "B", result: cats(12, 5) }, null), { flip: false, left: "A", right: "B", leftSide: "a", rightSide: "b" });
  assert.deepEqual(matchupOrder({ franchiseA: "A", franchiseB: null, result: null }, "A"), { flip: false, left: "A", right: null, leftSide: "a", rightSide: "b" });
});

test("an imported team with no franchise id still follows the leader rule", () => {
  assert.equal(leftSide(cats(3, 9), "me", null, null), "b");
  assert.equal(leftSide(cats(3, 9), "me", null, "me"), "b");
  assert.equal(leftSide(cats(9, 3), null, "A", null), "a");
});

test("a game that does not count (Count 0-0 Results) adds nothing to a team's period", () => {
  const g = (b: string, r: any, week = 1) => ({ franchiseA: "me", franchiseB: b, result: r, status: "final", week });
  const skipped = { ...pts(0, 0), notCounted: true };
  assert.equal(periodLetter([g("a", skipped), g("b", pts(9, 1))], "me"), "W");
  assert.deepEqual(periodRecord([g("a", skipped), g("b", pts(9, 1))], "me", false), { w: 1, l: 0, t: 0, games: 1 });
  assert.equal(periodLetter([g("a", skipped)], "me"), null);
  // A week of nothing but skipped games has no letter, and the rest of the season's letters are untouched.
  assert.deepEqual(weekResults([g("a", skipped, 1), g("b", skipped, 1), g("a", pts(9, 1), 2), g("b", skipped, 2)], "me"), ["W"]);
  assert.deepEqual(weekResults([g("a", skipped, 1)], "me"), []);
});

test("periodLetter: one game reads weekLetter's letter, several read games won against games lost", () => {
  const g = (b: string, r: any) => ({ franchiseA: "me", franchiseB: b, result: r });
  for (const r of [pts(10, 5), pts(5, 10), pts(5, 5), cats(8, 7, 3), cats(7, 8, 3), cats(7, 7, 4)]) {
    assert.equal(periodLetter([g("x", r)], "me"), weekLetter(r, "a"));
  }
  assert.equal(periodLetter([g("a", pts(9, 1)), g("b", pts(9, 1)), g("c", pts(1, 9))], "me"), "W");
  assert.equal(periodLetter([g("a", pts(9, 1)), g("b", pts(1, 9)), g("c", pts(1, 9))], "me"), "L");
  assert.equal(periodLetter([g("a", pts(9, 1)), g("b", pts(1, 9))], "me"), "T");
  // Categories: a game is won on its categories, not tallied by category across the week.
  assert.equal(periodLetter([g("a", cats(9, 1)), g("b", cats(1, 9)), g("c", cats(8, 7))], "me"), "W");
  // The team on side b, a bye and a game with no result yet.
  assert.equal(periodLetter([{ franchiseA: "x", franchiseB: "me", result: pts(1, 9) }, { franchiseA: "me", franchiseB: null, result: { kind: "bye" } }], "me"), "W");
  assert.equal(periodLetter([g("a", null)], "me"), null);
  assert.equal(periodLetter([g("a", pts(9, 1))], "other"), null);
});

test("opponentRecords: finished games by opponent, read from the team's side, best first, with the season's total", () => {
  const g = (a: string, b: string | null, result: any, status = "final") => ({ franchiseA: a, franchiseB: b, status, result });
  const season = [
    g("me", "x", cats(10, 6, 2)), g("x", "me", cats(12, 5, 1)), // 10-6-2 then 5-12-1
    g("y", "me", cats(4, 13, 1)), g("me", "y", cats(9, 9, 0)),
    g("me", "z", cats(5, 2, 0), "scheduled"), g("me", null, { kind: "bye" }), g("x", "y", cats(18, 0, 0)),
    g("me", "x", { ...cats(0, 0, 0), notCounted: true }),
  ];
  const { opponents, total } = opponentRecords(season, "me");
  assert.deepEqual(opponents.map((o) => [o.opponentId, o.games, o.categories]), [
    ["y", { w: 1, l: 0, t: 1 }, { w: 22, l: 13, t: 1 }],
    ["x", { w: 1, l: 1, t: 0 }, { w: 15, l: 18, t: 3 }],
  ]);
  assert.deepEqual(total, { w: 2, l: 1, t: 1 });
  const points = opponentRecords([g("me", "x", pts(90, 100)), g("x", "me", pts(80.5, 120)), g("y", "me", pts(10, 95))], "me").opponents;
  assert.deepEqual(points.map((o) => [o.opponentId, o.games, o.pointsFor, o.pointsAgainst]), [["y", { w: 1, l: 0, t: 0 }, 95, 10], ["x", { w: 1, l: 1, t: 0 }, 210, 180.5]]);
  assert.deepEqual(opponentRecords([], "me"), { opponents: [], total: { w: 0, l: 0, t: 0 } });
});

test("categoriesWon counts a side's wins inside a group of categories", () => {
  const per = [{ cat: "R", winner: "a" }, { cat: "HR", winner: "b" }, { cat: "K", winner: "a" }, { cat: "SB", winner: "tie" }];
  assert.equal(categoriesWon(per, ["R", "HR", "SB"], "a"), 1);
  assert.equal(categoriesWon(per, ["R", "HR", "SB"], "b"), 1);
  assert.equal(categoriesWon(per, ["K"], "b"), 0);
});
