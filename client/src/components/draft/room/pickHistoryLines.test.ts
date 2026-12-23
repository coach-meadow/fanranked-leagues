/**
 * The Pick History tab as data (Option B): every pick in order under its round's head, the team and position filters, and
 * Value, the board's own arithmetic (where he went less where he ranked), so a player who fell reads plus and a reach
 * reads minus.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPick, createDraft } from "@shared/mockDraft/engine";
import type { DraftConfig, DraftState, PoolPlayer } from "@shared/mockDraft/types";
import { fmtValue, pickHistory, type HistoryLine } from "./pickHistoryLines";

const named = (id: string, name: string, positions: string[], adp: number | null): PoolPlayer => ({
  id, name, position: positions[0], positions, team: "KC", bye: null, adp, adpStdev: 1, consensusRank: 1, marketRank: null,
});
const pool = [
  named("a", "Player A", ["SS"], 3), named("b", "Player B", ["SP"], 1), named("c", "Player C", ["OF", "1B"], 2),
  named("d", "Player D", ["C"], null), named("e", "Player E", ["SP"], 9),
];
const CONFIG: DraftConfig = {
  mode: "redraft", sport: "baseball", teams: 2, rounds: 3, order: "snake", userTeams: [1], seed: 1,
  slots: { C: 1, SS: 1, OF: 1, SP: 1, BN: 2 }, teamNames: ["Spin Rate", "Dynasty Dads"],
};
/** 1.01 Spin Rate A, 1.02 you B, 2.01 you C, 2.02 Spin Rate D. */
function board(): DraftState {
  let s = createDraft(CONFIG, pool);
  for (const id of ["a", "b", "c", "d"]) s = applyPick(s, id, false);
  return s;
}
const byId = new Map(pool.map((p) => [p.id, p]));
const picksOf = (lines: HistoryLine[]) => lines.flatMap((l) => (l.kind === "pick" ? [l] : []));

test("every pick in order, a head before each round", () => {
  const { lines, picks } = pickHistory(board(), byId, { team: "all", position: "all" }, null);
  assert.equal(picks, 4);
  assert.deepEqual(lines.map((l) => (l.kind === "round" ? `Round ${l.round}` : l.label)), ["Round 1", "1.01", "1.02", "Round 2", "2.01", "2.02"]);
  const [first, second, third] = picksOf(lines);
  assert.equal(first.mine, false);
  assert.equal(second.mine, true);
  assert.equal(third.position, "OF/1B", "every position he plays");
});

test("Value is where he went less where he ranked; no rank, no value", () => {
  const [a, b, c, d] = picksOf(pickHistory(board(), byId, { team: "all", position: "all" }, null).lines);
  assert.equal(a.value, -2, "ranked 3rd, taken 1st: a reach");
  assert.equal(b.value, 1, "ranked 1st, taken 2nd: he fell");
  assert.equal(c.value, 1);
  assert.equal(d.rank, null);
  assert.equal(d.value, null);
  assert.deepEqual([fmtValue(5), fmtValue(-3), fmtValue(0), fmtValue(null)], ["+5", "-3", "0", "-"]);
});

test("the filters: a round's head only shows with a pick left under it", () => {
  const you = pickHistory(board(), byId, { team: 1, position: "all" }, null);
  assert.deepEqual(picksOf(you.lines).map((l) => l.label), ["1.02", "2.01"]);
  const catchers = pickHistory(board(), byId, { team: "all", position: "C" }, null);
  assert.deepEqual(catchers.lines.map((l) => l.key), ["round-2", "pick-4"], "no Round 1 head");
  assert.equal(pickHistory(board(), byId, { team: "all", position: "1B" }, null).picks, 1, "a second position counts");
  assert.deepEqual(pickHistory(board(), byId, { team: 0, position: "SP" }, null), { lines: [], picks: 0 });
});

test("dollars: the league's value on the line when the room has them", () => {
  const [a, b] = picksOf(pickHistory(board(), byId, { team: "all", position: "all" }, new Map([["a", 35.7]])).lines);
  assert.equal(a.dollars, "$35.7");
  assert.equal(b.dollars, "-");
  assert.equal(picksOf(pickHistory(board(), byId, { team: "all", position: "all" }, null).lines)[0].dollars, "-");
});
