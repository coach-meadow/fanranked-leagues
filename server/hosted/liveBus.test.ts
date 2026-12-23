import test from "node:test";
import assert from "node:assert/strict";
import { createLiveBus, type ResolveLeagues, type LeagueScoresEvent } from "./liveBus";

/** Manual timers: the test decides when the debounce window ends. */
function fakeTimers() {
  const pending = new Map<number, { fn: () => void; ms: number }>();
  let next = 1;
  return {
    setTimer: (fn: () => void, ms: number) => { const id = next++; pending.set(id, { fn, ms }); return id; },
    clearTimer: (id: unknown) => { pending.delete(id as number); },
    fireAll: () => { for (const [id, t] of Array.from(pending.entries())) { pending.delete(id); t.fn(); } },
    count: () => pending.size,
    delays: () => Array.from(pending.values()).map((t) => t.ms),
  };
}

// League L1 rosters p1 (team f1) and p2 (team f2); L2 rosters p3 (team f9).
const rosters: Record<string, { playerId: string; franchiseId: string }[]> = {
  L1: [{ playerId: "p1", franchiseId: "f1" }, { playerId: "p2", franchiseId: "f2" }],
  L2: [{ playerId: "p3", franchiseId: "f9" }],
};
function resolver(calls: { playerIds: string[]; leagueIds: string[] }[]): ResolveLeagues {
  return async (playerIds, leagueIds) => {
    calls.push({ playerIds, leagueIds });
    const out = new Map<string, { playerIds: string[]; franchiseIds: string[] }>();
    for (const l of leagueIds) {
      const hits = (rosters[l] ?? []).filter((r) => playerIds.includes(r.playerId));
      if (hits.length) out.set(l, { playerIds: hits.map((h) => h.playerId), franchiseIds: hits.map((h) => h.franchiseId) });
    }
    return out;
  };
}

test("a change reaches only the leagues that roster the changed players", async () => {
  const t = fakeTimers();
  const calls: any[] = [];
  const bus = createLiveBus({ resolveLeagues: resolver(calls), setTimer: t.setTimer, clearTimer: t.clearTimer });
  const got: Record<string, LeagueScoresEvent[]> = { L1: [], L2: [] };
  bus.subscribe("L1", (e) => got.L1.push(e));
  bus.subscribe("L2", (e) => got.L2.push(e));
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1", "x9"] });
  t.fireAll();
  assert.equal(got.L1.length, 1);
  assert.equal(got.L2.length, 0);
  assert.deepEqual(got.L1[0], { leagueId: "L1", dates: ["2026-09-26"], playerIds: ["p1"], franchiseIds: ["f1"] });
  // Targeting only ever asks about the leagues someone is watching.
  assert.deepEqual(calls[0].leagueIds.sort(), ["L1", "L2"]);
});

test("changes inside the window merge into one push per league", async () => {
  const t = fakeTimers();
  const bus = createLiveBus({ resolveLeagues: resolver([]), setTimer: t.setTimer, clearTimer: t.clearTimer, debounceMs: 5000 });
  const got: LeagueScoresEvent[] = [];
  bus.subscribe("L1", (e) => got.push(e));
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  await bus.publishLedgerChange({ date: "2026-09-25", playerIds: ["p2"] });
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  assert.equal(t.count(), 1, "one timer per league, not one per change");
  assert.deepEqual(t.delays(), [5000]);
  assert.equal(got.length, 0, "nothing goes out before the window closes");
  t.fireAll();
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].dates, ["2026-09-25", "2026-09-26"]);
  assert.deepEqual(got[0].playerIds.sort(), ["p1", "p2"]);
  assert.deepEqual(got[0].franchiseIds.sort(), ["f1", "f2"]);
  // The next change opens a fresh window.
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p2"] });
  t.fireAll();
  assert.equal(got.length, 2);
  assert.deepEqual(got[1].playerIds, ["p2"]);
});

test("nobody watching: no targeting query, no timer", async () => {
  const t = fakeTimers();
  const calls: any[] = [];
  const bus = createLiveBus({ resolveLeagues: resolver(calls), setTimer: t.setTimer, clearTimer: t.clearTimer });
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  assert.equal(calls.length, 0);
  assert.equal(t.count(), 0);
});

test("the last listener leaving cancels the league's pending push", async () => {
  const t = fakeTimers();
  const bus = createLiveBus({ resolveLeagues: resolver([]), setTimer: t.setTimer, clearTimer: t.clearTimer });
  const got: LeagueScoresEvent[] = [];
  const off = bus.subscribe("L1", (e) => got.push(e));
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  assert.equal(t.count(), 1);
  off();
  assert.equal(t.count(), 0);
  assert.deepEqual(bus.subscribedLeagues(), []);
  t.fireAll();
  assert.equal(got.length, 0);
});

test("a failing targeting query is logged, not thrown into the stat sync", async () => {
  const bus = createLiveBus({ resolveLeagues: async () => { throw new Error("db down"); } });
  bus.subscribe("L1", () => {});
  const orig = console.error; console.error = () => {};
  try { await assert.doesNotReject(bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] })); }
  finally { console.error = orig; }
});
