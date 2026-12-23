/**
 * Need-aware autopick (Best Ball 40 plan E6, Oct 15 2026): in a room, an autopick fills the team's empty counted slots
 * before it takes a bench player, always within the draft caps. Pure: the room's own roster and caps, with the caps
 * applied first and the order after, as server/hosted/draftLegality.ts runs them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bestBallAutopickOrder, withBestBallLeague } from "./bestBallLeague";
import { legalPicks, pickRuleFor } from "./draftLegality";
import { assignSlots, isScoringSlot } from "./rosterSlots";
import { ROOM_DRAFT_CAPS, ROOM_ROSTER_SLOTS, ROOM_SCORING } from "./publicRooms";

const room = () => withBestBallLeague({
  scoring: { ...ROOM_SCORING, weights: { ...ROOM_SCORING.weights } },
  roster: { slots: { ...ROOM_ROSTER_SLOTS } },
  bestBallLeague: { period: "week", draftCaps: { ...ROOM_DRAFT_CAPS } },
});
const times = (n: number, positions: string[]) => Array.from({ length: n }, () => positions);

/** A team's autopicks, one after another: the best player the caps allow, in the room's autopick order. */
function autodraft(settings: any, roster: string[][], board: string[], positions: Record<string, string[]>, picks: number): string[] {
  const rule = pickRuleFor("dynasty", settings)!;
  const order = bestBallAutopickOrder(settings)!;
  const positionsOf = (id: string) => positions[id] ?? [];
  const factsOf = (id: string) => ({ positions: positionsOf(id), team: null });
  const held = [...roster];
  const left = [...board];
  const taken: string[] = [];
  for (let i = 0; i < picks; i++) {
    const choice = order(held, legalPicks(rule, held.map((p) => ({ positions: p, team: null })), left, factsOf), positionsOf)[0];
    if (!choice) break;
    taken.push(choice);
    held.push(positionsOf(choice));
    left.splice(left.indexOf(choice), 1);
  }
  return taken;
}

/** How many of a roster's players the room's lineup counts. */
const countedOf = (roster: string[][]) =>
  Object.values(assignSlots(roster.map((positions, i) => ({ id: String(i), positions })), { ...ROOM_ROSTER_SLOTS }).slotOf).filter((s) => isScoringSlot(s)).length;

test("an autopick fills the empty C, SS and P slots before it takes a bench player, best first within each", () => {
  // Counted so far: 1B, 2B, 3B, IF (a second 1B), six OF, three UTIL (DH) and eight P. C, SS and one P are empty.
  const roster = [["1B"], ["2B"], ["3B"], ["1B"], ...times(6, ["OF"]), ...times(3, ["DH"]), ...times(8, ["SP"])];
  const positions = { of6: ["OF"], b2: ["1B"], rp1: ["RP"], c1: ["C"], ss1: ["SS"], sp9: ["SP"], c2: ["C"] };
  const board = ["of6", "b2", "rp1", "c1", "ss1", "sp9", "c2"];
  assert.deepEqual(bestBallAutopickOrder(room())!(roster, board, (id) => positions[id as keyof typeof positions]), ["rp1", "c1", "ss1", "sp9", "c2", "of6", "b2"]);
  // One pick at a time: the pitcher (best of the three needs), the catcher, the shortstop, then the bench by board order.
  assert.deepEqual(autodraft(room(), roster, board, positions, 7), ["rp1", "c1", "ss1", "of6", "b2", "sp9", "c2"]);
});

test("UTIL takes any hitter and P takes any pitcher", () => {
  const hitters = [["C"], ["1B"], ["2B"], ["3B"], ["SS"], ["2B"], ...times(6, ["OF"])];
  const positions: Record<string, string[]> = { sp10: ["SP"], rp2: ["RP"], b2: ["1B"], dh1: ["DH"], cf1: ["CF"] };
  const order = bestBallAutopickOrder(room())!;
  // Every P is full and the three UTIL spots are empty: any hitter fills one.
  assert.deepEqual(order([...hitters, ...times(9, ["SP"])], ["sp10", "rp2", "b2", "dh1", "cf1"], (id) => positions[id]), ["b2", "dh1", "cf1", "sp10", "rp2"]);
  // Every hitter spot is full and one P is empty: any pitcher fills it.
  assert.deepEqual(order([...hitters, ...times(3, ["DH"]), ...times(8, ["RP"])], ["b2", "sp10", "dh1", "rp2"], (id) => positions[id]), ["sp10", "rp2", "b2", "dh1"]);
});

test("the bench goes by board order once every counted slot that can still be filled is filled", () => {
  const order = bestBallAutopickOrder(room())!;
  const positions: Record<string, string[]> = { of6: ["OF"], b2: ["1B"], sp10: ["SP"], x: [] };
  // C is empty but nobody left is a catcher: board order.
  const noCatcher = [["1B"], ["2B"], ["3B"], ["SS"], ["SS"], ...times(6, ["OF"]), ...times(3, ["DH"]), ...times(9, ["SP"])];
  assert.deepEqual(order(noCatcher, ["of6", "b2", "sp10", "x"], (id) => positions[id]), ["of6", "b2", "sp10", "x"]);
  // Every counted slot is full: board order.
  const full = [["C"], ...noCatcher];
  assert.equal(countedOf(full), 24);
  assert.deepEqual(order(full, ["sp10", "x", "of6", "b2"], (id) => positions[id]), ["sp10", "x", "of6", "b2"]);
  // A player with no known position never fills a slot.
  assert.deepEqual(order([], ["x", "of6"], (id) => positions[id]), ["of6", "x"]);
});

test("an autopilot team from round 1 fills all 24 counted slots within the caps, where board order alone leaves holes", () => {
  const board: string[] = [];
  const positions: Record<string, string[]> = {};
  const add = (prefix: string, pos: string, n: number) => { for (let i = 1; i <= n; i++) { board.push(`${prefix}${i}`); positions[`${prefix}${i}`] = [pos]; } };
  // Outfielders and starters lead the board; catchers and shortstops sit at the bottom.
  add("of", "OF", 60); add("sp", "SP", 60); add("fb", "1B", 20); add("sb", "2B", 20); add("tb", "3B", 20); add("ss", "SS", 10); add("c", "C", 10);
  const picks = autodraft(room(), [], board, positions, 40);
  const roster = picks.map((id) => positions[id]);
  assert.equal(picks.length, 40);
  assert.equal(countedOf(roster), 24, "every counted slot is filled");
  const count = (pos: string) => roster.filter((p) => p[0] === pos).length;
  // The IF spot takes the best infielder left (a second 1B); the bench then fills by board order up to the caps.
  assert.deepEqual([count("C"), count("1B"), count("2B"), count("3B"), count("SS"), count("OF"), count("SP")], [1, 2, 1, 1, 1, 13, 21], "the bench fills by board order up to the caps");
  // The board's order with only the caps applied drafts no catcher, shortstop, second or third baseman.
  const rule = pickRuleFor("dynasty", room())!;
  const plain: string[][] = [];
  const left = [...board];
  for (let i = 0; i < 40; i++) {
    const id = legalPicks(rule, plain.map((p) => ({ positions: p, team: null })), left, (x) => ({ positions: positions[x], team: null }))[0];
    plain.push(positions[id]);
    left.splice(left.indexOf(id), 1);
  }
  assert.equal(countedOf(plain), 20);
});

test("only a best ball league with draft caps and starting slots orders its autopick", () => {
  const slots = { roster: { slots: { ...ROOM_ROSTER_SLOTS } } };
  assert.ok(bestBallAutopickOrder(room()));
  assert.equal(bestBallAutopickOrder(withBestBallLeague(slots)), null, "a best ball league someone creates keeps the board's order");
  assert.equal(bestBallAutopickOrder({ ...slots, bestBallLeague: { draftCaps: { C: 5 } } }), null, "caps on a league that is not best ball do nothing");
  assert.equal(bestBallAutopickOrder(withBestBallLeague({ bestBallLeague: { draftCaps: { C: 5 } } })), null, "no starting slots, nothing to fill");
  assert.equal(bestBallAutopickOrder({}), null);
});
