/**
 * The odds in a league room (draft room overhaul wave 3): the board the room builds from a hosted draft
 * (liveBoardState) with traded picks in its pickOwners, read with the league board spread. The odds target your next
 * pick by its current owner: a pick you traded away is another manager's pick before it and a pick you traded for is
 * yours, as in the mock (oddsTargets).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveBoardState, type LiveBoardInput } from "@/lib/mockDraft/liveDraftState";
import { oddsTargets } from "@/lib/mockDraft/oddsView";
import { currentOverall, isUserOnClock, ownerOf } from "@shared/mockDraft/engine";
import { interveningCpuPicks, nextUserOveralls, survivalTable, withLeagueBoardSpread } from "@shared/mockDraft/odds";

// Four teams, snake, six rounds. Round 1: A1 B2 C3 D4; round 2: D5 C6 B7 A8; round 3: A9 B10 C11 D12; round 4: D13 C14
// B15 A16. You are B.
const order = ["fa", "fb", "fc", "fd"];
const config = {
  mode: "startup", sport: "baseball", teams: 4, rounds: 6, order: "snake", userTeams: [1],
  slots: { C: 1, "1B": 1, OF: 2, SP: 1, RP: 1 }, seed: 1, teamNames: ["A", "B", "C", "D"],
} as LiveBoardInput["config"];
const POS = ["OF", "SP", "C", "1B", "RP", "OF", "SP"];
const pool = Array.from({ length: 60 }, (_, i) => ({ id: `p${i + 1}`, rank: i + 1, name: `Player ${i + 1}`, positions: [POS[i % POS.length]] }));
const sel = (pickNo: number, franchiseId: string, playerId: string) =>
  ({ pickNo, round: Math.ceil(pickNo / 4), slotInRound: ((pickNo - 1) % 4) + 1, franchiseId, playerId, madeBy: "user" });
const board = (over: Partial<LiveBoardInput>) => liveBoardState({
  config, order, selections: [sel(1, "fa", "p1"), sel(2, "fb", "p2")], currentPickNo: 3, complete: false, pool,
  known: () => undefined, fallbackPosition: "UTIL", ...over,
});

test("odds targets in a league room follow traded picks (pickOwners): B sent 2.03 (7) to D and got 3.04 (12)", () => {
  const plain = board({});
  assert.deepEqual(nextUserOveralls(plain, 3), [7, 10, 15], "no trades: B's own picks");
  assert.deepEqual(oddsTargets(withLeagueBoardSpread(plain)), [7, 10]);

  const traded = board({ pickOwners: { 7: { franchiseId: "fd" }, 12: { franchiseId: "fb" } } });
  assert.equal(ownerOf(traded, 7), 3, "pick 7 is D's now");
  assert.equal(ownerOf(traded, 12), 1, "pick 12 is B's now");
  assert.deepEqual(nextUserOveralls(traded, 3), [10, 12, 15]);
  const spread = withLeagueBoardSpread(traded);
  assert.deepEqual(oddsTargets(spread), [10, 12], "your next pick is 10; 12 adds pick 11 between");
  assert.deepEqual(interveningCpuPicks(spread, 10), [3, 4, 5, 6, 7, 8, 9], "the pick you traded away is another manager's");
  assert.deepEqual(interveningCpuPicks(spread, 12), [3, 4, 5, 6, 7, 8, 9, 11], "the pick you traded for is not");

  // The odds read that board: more managers before 10 than before 7, so the board's top names are likelier gone.
  const ids = ["p3", "p4", "p5", "p8", "p20"];
  const at7 = survivalTable(withLeagueBoardSpread(plain), ids, 7);
  const at10 = survivalTable(spread, ids, 10);
  for (const id of ids) assert.ok(at10.get(id)! <= at7.get(id)! + 1e-9, `${id}: no likelier to last to 10 than to 7`);
  assert.ok(at10.get("p3")! < 0.5, "the board's top player is probably gone by 10");
  assert.ok(at10.get("p20")! > 0.9, "a player far down the board is probably there");
});

test("on the clock with a traded-for pick: the odds look past it to the next one, \"if you pass on him\"", () => {
  // B on the clock at 12 (traded from D), picks 3 to 11 made.
  const made = Array.from({ length: 9 }, (_, i) => i + 3).map((o) => sel(o, order[[2, 3, 3, 2, 3, 0, 0, 1, 2][o - 3]], `p${o}`));
  const s = board({ selections: [sel(1, "fa", "p1"), sel(2, "fb", "p2"), ...made], currentPickNo: 12, pickOwners: { 7: { franchiseId: "fd" }, 12: { franchiseId: "fb" } } });
  assert.equal(currentOverall(s), 12);
  assert.ok(isUserOnClock(s), "B owns the pick on the clock");
  assert.deepEqual(oddsTargets(withLeagueBoardSpread(s)), [15, 18], "strictly after the pick on the clock");
});
