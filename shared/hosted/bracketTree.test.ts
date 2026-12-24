import { test } from "node:test";
import assert from "node:assert/strict";
import type { BracketGame, BracketJson } from "./playoffBracket";
import { orderEntrants, pairOrdered } from "./bracket";
import { bracketTree, playedBracketTree, playoffDates, projectedRounds, type TreeInput, type TreeMatchup } from "./bracketTree";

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

test("playoffDates: the last week, each round with who plays in it, and the champion's day", () => {
  const lines = (o: Parameters<typeof playoffDates>[0]) => playoffDates(o).map((x) => `${x.date} ${x.label}: ${x.sub}`);
  assert.deepEqual(lines({ config: { teams: 6 }, startsOn: "2026-08-31", lastWeek: { label: "Week 22", endsOn: "2026-08-30" }, seasonEnd: "2026-09-28" }), [
    "2026-08-30 Week 22 Ends: Seeds lock",
    "2026-08-31 Round 1: 4 v 5 and 3 v 6",
    "2026-09-07 Semifinals: Seeds 1 and 2 and the Round 1 winners",
    "2026-09-14 Championship: Semifinal winners",
    "2026-09-20 Champion: Season ends Sep 28",
  ]);
  assert.deepEqual(lines({ config: { teams: 4, roundWeeks: [1, 2] }, startsOn: "2026-09-07" }), [
    "2026-09-07 Semifinals: 1 v 4 and 2 v 3", "2026-09-14 Championship: Semifinal winners", "2026-09-27 Champion: The title is decided",
  ]);
});

test("playoffDates: a drawn round keeps its stored days, and no first day means no dates", () => {
  const rounds = [{ round: 1, matchups: [g(1, 4, undefined, "2026-09-08", "2026-09-15"), g(2, 3, undefined, "2026-09-08", "2026-09-15")] }];
  assert.deepEqual(playoffDates({ config: { teams: 4 }, startsOn: "2026-09-07", rounds }).map((x) => x.date), ["2026-09-08", "2026-09-16", "2026-09-22"]);
  assert.deepEqual(playoffDates({ config: { teams: 4 }, startsOn: null }), []);
});

test("a past season's bracket as a tree: a bye holds its team's place, placement games stay out", () => {
  const side = (k: string, seed: number, won: boolean) => ({ teamKey: k, name: k, franchiseId: k, seed, score: won ? "6" : "4", won }) as unknown as BracketGame["a"];
  const game = (a: string, b: string, kind: BracketGame["kind"] = "bracket") => ({ week: 1, kind, label: null, tie: false, a: side(a, 1, true), b: side(b, 2, false) }) as unknown as BracketGame;
  const rounds = [
    { label: "Semifinals", weeks: [23], games: [game("B", "C")], byes: [{ teamKey: "A", name: "A", seed: 1 }], consolation: [] },
    { label: "Championship", weeks: [24], games: [game("A", "B"), game("C", "D", "placement" as BracketGame["kind"])], byes: [], consolation: [] },
  ] as unknown as BracketJson["rounds"];
  const tree = playedBracketTree({ rounds });
  assert.deepEqual(tree.map((r) => r.games.length), [2, 1]);
  assert.deepEqual(tree[1].games[0].feeders.map((i) => tree[0].games[i].game!.franchiseA), ["A", "B"], "the bye sits over the game, as the final lists them");
  assert.equal(tree[0].games.find((g) => g.game!.franchiseA === "A")!.game!.game, null);
});

test("projectedRounds: today's standings as a first round, 1 against the last seed, with its week", () => {
  const p = projectedRounds(["t1", "t2", "t3", "t4"], { teams: 4 }, "2026-08-31");
  assert.deepEqual(p.seeds, { t1: 1, t2: 2, t3: 3, t4: 4 });
  const rounds = bracketTree({ ...p, config: { teams: 4 } });
  assert.deepEqual(rounds[0].games.map((x) => `${side(x.a)}-${side(x.b)}`), ["t1-t4", "t2-t3"]);
  assert.deepEqual([rounds[0].startsOn, rounds[0].endsOn], ["2026-08-31", "2026-09-06"]);
});
