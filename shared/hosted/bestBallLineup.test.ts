/**
 * bestBallLineup is the exact best legal lineup (FINDINGS R1, Oct 17 2026): a maximum-weight assignment of players to
 * seats, not a greedy pass by slot width, and the same pick whatever order the players come in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bestBallLineup, type BestBallPlayer } from "./rules";
import { slotEligible, type CustomSlot } from "./rosterSlots";

const total = (players: BestBallPlayer[], ids: string[]) => ids.reduce((s, id) => s + players.find((p) => p.id === id)!.value, 0);

/** Every starter sits in a seat he fits, no seat over its count, nobody twice. */
function assertLegal(players: BestBallPlayer[], slots: Record<string, number>, custom: CustomSlot[], out: ReturnType<typeof bestBallLineup>) {
  const seated = Object.values(out.bySlot).flat();
  assert.deepEqual([...seated].sort(), [...out.starters].sort(), "bySlot holds exactly the starters");
  assert.equal(new Set(seated).size, seated.length, "nobody starts twice");
  for (const [slot, ids] of Object.entries(out.bySlot)) {
    const cap = custom.find((c) => c.key === slot)?.count ?? slots[slot] ?? 0;
    assert.ok(ids.length <= cap, `${slot} over its count`);
    for (const id of ids) assert.ok(slotEligible({ positions: players.find((p) => p.id === id)!.positions }, slot, custom), `${id} does not fit ${slot}`);
  }
}

/** The best total by trying every subset of players worth more than 0 (small cases only). */
function bruteBest(players: BestBallPlayer[], slots: Record<string, number>, custom: CustomSlot[]): number {
  const seats: string[] = [];
  for (const [k, n] of Object.entries(slots)) for (let i = 0; i < n; i++) seats.push(k);
  for (const c of custom) for (let i = 0; i < c.count; i++) seats.push(c.key);
  const pos = players.filter((p) => p.value > 0);
  const fitsAll = (set: BestBallPlayer[]): boolean => {
    const used = seats.map(() => false);
    const place = (i: number): boolean => {
      if (i === set.length) return true;
      for (let s = 0; s < seats.length; s++) {
        if (used[s] || !slotEligible({ positions: set[i].positions }, seats[s], custom)) continue;
        used[s] = true;
        if (place(i + 1)) return true;
        used[s] = false;
      }
      return false;
    };
    return place(0);
  };
  let best = 0;
  for (let mask = 0; mask < 1 << pos.length; mask++) {
    const set = pos.filter((_, i) => mask & (1 << i));
    if (set.length > seats.length) continue;
    const v = set.reduce((s, p) => s + p.value, 0);
    if (v > best && fitsAll(set)) best = v;
  }
  return best;
}

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

test("R1: a 1B/3B worth 10 and a 1B-only worth 9 both start (19, not 10)", () => {
  const players = [{ id: "p1", positions: ["1B", "3B"], value: 10 }, { id: "p2", positions: ["1B"], value: 9 }];
  const out = bestBallLineup(players, { "1B": 1, "3B": 1 });
  assert.equal(total(players, out.starters), 19);
  assert.deepEqual(out.bySlot, { "1B": ["p2"], "3B": ["p1"] });
});

test("the pick never depends on input order: same starters and seats for every order, equal values to the lower id", () => {
  const players: BestBallPlayer[] = [
    { id: "d", positions: ["OF"], value: 5 }, { id: "a", positions: ["OF"], value: 5 }, { id: "c", positions: ["OF"], value: 5 },
    { id: "b", positions: ["1B", "OF"], value: 5 }, { id: "e", positions: ["SS"], value: 2 }, { id: "f", positions: ["2B", "SS"], value: 2 },
  ];
  const slots = { "1B": 1, OF: 2, MI: 1, UTIL: 1, BN: 3 };
  const first = bestBallLineup(players, slots);
  // 1B b, OF a and c, UTIL d; MI takes e or f (worth the same): the lower id, e.
  assert.deepEqual([...first.starters].sort(), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(first.bySlot, { "1B": ["b"], OF: ["a", "c"], MI: ["e"], UTIL: ["d"] });
  const r = rng(11);
  for (let i = 0; i < 200; i++) {
    const shuffled = [...players].sort(() => r() - 0.5);
    assert.deepEqual(bestBallLineup(shuffled, slots), first);
  }
});

test("an open seat is never left empty when someone worth more than 0 fits it", () => {
  // Greedy by width seated the C/1B at 1B first and left C empty when the 1B-only came second in the input.
  const players = [{ id: "x", positions: ["C", "1B"], value: 6 }, { id: "y", positions: ["1B"], value: 6 }];
  const out = bestBallLineup(players, { C: 1, "1B": 1 });
  assert.deepEqual(out.bySlot, { C: ["x"], "1B": ["y"] });
});

test("players worth 0 or less never start; a repeated id starts once; bench and reserve spots never seat", () => {
  const players = [
    { id: "a", positions: ["OF"], value: 3 }, { id: "a", positions: ["OF"], value: 3 }, { id: "z", positions: ["OF"], value: 0 },
    { id: "n", positions: ["OF"], value: -2 },
  ];
  const out = bestBallLineup(players, { OF: 3, BN: 2, IR: 1, NA: 1 });
  assert.deepEqual(out, { starters: ["a"], bySlot: { OF: ["a"] } });
});

test("exact on random small rosters: the total equals the best of every subset, and the lineup is legal", () => {
  const POS = [["C"], ["1B"], ["2B"], ["3B"], ["SS"], ["OF"], ["1B", "3B"], ["2B", "SS"], ["C", "1B"], ["3B", "SS", "2B"], ["OF", "1B"], ["SP"], ["RP"], ["SP", "RP"], ["DH"]];
  const SHAPES: { slots: Record<string, number>; custom: CustomSlot[] }[] = [
    { slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 2, UTIL: 1, SP: 1, RP: 1 }, custom: [] },
    { slots: { "1B": 1, "3B": 1, CI: 1, MI: 1, OF: 1, P: 2 }, custom: [] },
    { slots: { IF: 2, OF: 1, UTIL: 2, SP: 1 }, custom: [] },
    { slots: { C: 1, OF: 1, P: 1 }, custom: [{ key: "X1", label: "Corner", eligible: ["1B", "3B", "OF"], count: 2 } as CustomSlot] },
  ];
  const r = rng(2026);
  for (let round = 0; round < 400; round++) {
    const { slots, custom } = SHAPES[round % SHAPES.length];
    const n = 4 + Math.floor(r() * 9);
    const players: BestBallPlayer[] = Array.from({ length: n }, (_, i) => ({
      id: `p${String(i).padStart(2, "0")}`,
      positions: POS[Math.floor(r() * POS.length)],
      // Small whole values so ties are common.
      value: Math.floor(r() * 8) - 1,
    }));
    const out = bestBallLineup(players, slots, custom);
    assertLegal(players, slots, custom, out);
    assert.equal(total(players, out.starters), bruteBest(players, slots, custom), `round ${round}: ${JSON.stringify({ players, slots, custom, out })}`);
  }
});

test("fast enough to run per team per day: 40 players into 26 seats, 2,000 times", () => {
  const POS = [["C"], ["1B"], ["2B"], ["3B"], ["SS"], ["OF"], ["1B", "3B"], ["2B", "SS"], ["OF", "1B"], ["SP"], ["RP"], ["SP", "RP"]];
  const r = rng(7);
  const slots = { C: 2, "1B": 1, "2B": 1, "3B": 1, SS: 1, CI: 1, MI: 1, OF: 5, UTIL: 2, SP: 5, RP: 3, P: 3, BN: 10 };
  const rosters = Array.from({ length: 50 }, () => Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, positions: POS[Math.floor(r() * POS.length)], value: Math.round(r() * 300) / 10 })));
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) bestBallLineup(rosters[i % rosters.length], slots);
  const ms = performance.now() - t0;
  assert.ok(ms < 5000, `2,000 lineups took ${Math.round(ms)} ms`);
});
