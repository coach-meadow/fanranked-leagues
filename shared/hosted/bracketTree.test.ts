import { test } from "node:test";
import assert from "node:assert/strict";
import { orderEntrants, pairOrdered } from "./bracket";
import { bracketTree, type TreeInput, type TreeMatchup } from "./bracketTree";

const field = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i + 1}`, i + 1]));
const g = (a: number, b: number | null, won?: "a" | "b", startsOn = "2026-08-31", endsOn = "2026-09-06"): TreeMatchup => ({
  franchiseA: `t${a}`, franchiseB: b ? `t${b}` : null, status: won ? "final" : "scheduled", startsOn, endsOn,
  result: won ? { kind: "h2h_categories", wins: won === "a" ? 9 : 3, losses: won === "a" ? 3 : 9, ties: 0 } : null,
});
const tree = (n: number, rounds: TreeMatchup[][], config: TreeInput<TreeMatchup>["config"] = {}) =>
  bracketTree({ rounds: rounds.map((matchups, i) => ({ round: i + 1, matchups })), seeds: field(n), config: { teams: n, ...config } });
const side = (s: any) => (!s ? "bye" : s.teamId ?? (s.rank ? `#${s.rank}/${s.of}` : s.winnerOf ? `w${s.winnerOf.join("v")}` : "w?"));
const read = (rounds: ReturnType<typeof tree>) => rounds.map((r) => (r.open ? "open " : "") + r.games.map((x) => `${side(x.a)}-${side(x.b)}<${x.feeders}`).join(" "));

test("2 and 4 teams: the final alone, and two semifinals into it with its dates", () => {
  assert.deepEqual(read(tree(2, [[g(1, 2)]])), ["t1-t2<"]);
  const four = tree(4, [[g(2, 3), g(1, 4)]], { reseed: true });
  assert.deepEqual(read(four), ["t1-t4< t2-t3<", "w1v4-w2v3<0,1"], "reseeding cannot change a final");
  assert.deepEqual([four[1].startsOn, four[1].endsOn], ["2026-09-07", "2026-09-13"]);
  assert.equal(tree(4, [[g(1, 4), g(2, 3)]], { roundWeeks: [1, 2] })[1].endsOn, "2026-09-20");
});

test("6 teams: the byes meet the first-round winners; reseeding keeps the byes and leaves the rest open", () => {
  const r1 = [g(4, 5), g(3, 6)];
  assert.deepEqual(read(tree(6, [r1])), ["t4-t5< t3-t6<", "t1-w4v5<0 t2-w3v6<1", "w?-w?<0,1"]);
  assert.deepEqual(read(tree(6, [r1], { reseed: true })), ["t4-t5< t3-t6<", "open t1-#4/4< t2-#3/4<", "w?-w?<0,1"]);
  // Both first-round games are over, so the reseeded pairings are known: 6 beat 3, 4 beat 5.
  assert.deepEqual(read(tree(6, [[g(4, 5, "a"), g(3, 6, "b")]], { reseed: true })), ["t3-t6< t4-t5<", "t1-t6<0 t2-t4<1", "w1v6-w2v4<0,1"]);
});

test("5 and 3 teams: one first-round game, and a semifinal of two teams with a bye", () => {
  assert.deepEqual(read(tree(5, [[g(4, 5)]], { reseed: true })), ["t4-t5<", "t1-w4v5<0 t2-t3<", "w?-w2v3<0,1"]);
  assert.deepEqual(read(tree(3, [[g(2, 3)]])), ["t2-t3<", "t1-w2v3<0"]);
});

test("8 teams: fixed slots, or open once a round is reseeded", () => {
  const r1 = [g(1, 8), g(4, 5), g(2, 7), g(3, 6)];
  assert.deepEqual(read(tree(8, [r1])), ["t1-t8< t4-t5< t2-t7< t3-t6<", "w1v8-w4v5<0,1 w2v7-w3v6<2,3", "w?-w?<0,1"]);
  assert.deepEqual(read(tree(8, [r1], { reseed: true }))[1], "open #1/4-#4/4< #2/4-#3/4<");
});

test("drawn rounds are joined by the teams in them, and the games before are put in that order", () => {
  // Reseeded: 8 upset 1 and meets 2, 4 meets 3.
  const t = tree(8, [[g(1, 8, "b"), g(4, 5, "a"), g(2, 7, "a"), g(3, 6, "a")], [g(2, 8, "a"), g(3, 4)]], { reseed: true });
  assert.deepEqual(read(t), ["t2-t7< t1-t8< t3-t6< t4-t5<", "t2-t8<0,1 t3-t4<2,3", "t2-w3v4<0,1"]);
});

test("side brackets and an undrawn bracket stay out; a level game leaves its winner open", () => {
  assert.deepEqual(tree(4, []), []);
  const tie = { ...g(1, 4, "a"), result: { kind: "h2h_categories", wins: 5, losses: 5, ties: 8 } };
  assert.deepEqual(read(tree(4, [[tie, g(2, 3, "b"), { ...g(5, 6), bracket: "toilet" }]])), ["t1-t4< t2-t3<", "w1v4-t3<0,1"]);
});

test("orderEntrants and pairOrdered: the one pairing rule the engine and the drawn bracket both use", () => {
  const left = [{ seed: 5, slot: 3 }, { seed: 1, slot: 0 }, { seed: 3, slot: 6 }, { seed: 2, slot: 4 }];
  const keys = { seed: (e: { seed: number }) => e.seed, slot: (e: { slot: number }) => e.slot };
  const seeds = (reseed: boolean, of = left) => pairOrdered(orderEntrants(of, reseed, keys), reseed).map(([a, b]) => [a.seed, b?.seed ?? null]);
  assert.deepEqual(seeds(true), [[1, 5], [2, 3]]);
  assert.deepEqual(seeds(false), [[1, 5], [2, 3]]);
  assert.deepEqual(seeds(true, left.slice(0, 3)), [[1, null], [3, 5]]);
  assert.deepEqual(seeds(false, left.slice(0, 3)), [[1, 5], [3, null]]);
});
