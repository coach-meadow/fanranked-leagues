/**
 * The in-game runs, every 20 seconds: games being played are read every time, finished games are left
 * alone between checks, and live pitch counts are taken once a minute. The global fetch is stubbed; nothing
 * reaches statsapi.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createStatsapiAdapter, asDayFetch, type FetchDayOptions } from "./ingest";
import { SETTLED_REFETCH_MS, SETTLING_MS, inGameBoxScores } from "./ingestRules";
import { planDaySync, changedDatesGate, DEFAULT_SYNC_CONFIG, IN_GAME_TICK_MS } from "./statSync";

const D = "2027-05-14";
const T = Date.parse("2027-05-14T23:00:00Z");
const TICK = 20_000;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

interface Slate { states: Map<number, string>; pitches: number; failing: Set<number>; calls: number[]; inFlight: number; maxInFlight: number }

function stub(states: [number, string][]): Slate {
  const s: Slate = { states: new Map(states), pitches: 10, failing: new Set(), calls: [], inFlight: 0, maxInFlight: 0 };
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    if (u.includes("/schedule?")) return { json: async () => ({ dates: [{ games: Array.from(s.states.entries()).map(([gamePk, detailedState]) => ({ gamePk, status: { detailedState } })) }] }) } as any;
    if (u.includes("/playByPlay")) return { json: async () => ({ allPlays: [] }) } as any;
    const pk = Number(/\/game\/(\d+)\/boxscore/.exec(u)?.[1]);
    s.calls.push(pk);
    s.inFlight++; s.maxInFlight = Math.max(s.maxInFlight, s.inFlight);
    // Later games answer first, so the order of the events is the schedule's and not the network's.
    await new Promise((r) => setTimeout(r, 20 - (pk % 10)));
    s.inFlight--;
    if (s.failing.has(pk)) throw new Error("timed out");
    return { json: async () => ({ teams: {
      home: { team: { abbreviation: "NYY" }, players: { a: { person: { id: pk, fullName: "P" }, stats: { batting: {}, pitching: { outs: 3, numberOfPitches: s.pitches, strikes: s.pitches - 4 }, fielding: {} } } } },
      away: { team: { abbreviation: "TOR" }, players: {} },
    } }) } as any;
  }) as any;
  return s;
}

function feed(slate: Slate) {
  let clock = T;
  const adapter = createStatsapiAdapter((m) => `p${m}`, { now: () => clock });
  return {
    wait: (ms: number) => { clock += ms; },
    async run(opts: FetchDayOptions = { inGame: true }, applied = true) {
      slate.calls.length = 0;
      const r = asDayFetch(await adapter.fetchDayEvents(D, opts));
      if (applied) r.onApplied?.();
      return { ...r, read: [...slate.calls].sort((a, b) => a - b) };
    },
  };
}

test("the in-game tick is 20 seconds and every tick finds the day due", () => {
  assert.equal(IN_GAME_TICK_MS, 20_000);
  assert.ok((DEFAULT_SYNC_CONFIG.inGameMaxAgeMs as number) < IN_GAME_TICK_MS);
  assert.ok(SETTLED_REFETCH_MS < DEFAULT_SYNC_CONFIG.liveMaxAgeMs, "a finished game is never read less often than with no game on");
});

test("live games are read every run; a finished game settles, then is read every twenty minutes", async () => {
  const slate = stub([[1, "Final"], [2, "In Progress"], [3, "Scheduled"], [4, "In Progress"]]);
  const f = feed(slate);
  assert.deepEqual((await f.run()).read, [1, 2, 4], "after a restart every game is read");
  for (let ms = TICK; ms <= SETTLING_MS; ms += TICK) { f.wait(TICK); assert.deepEqual((await f.run()).read, [1, 2, 4]); }
  f.wait(TICK);
  assert.deepEqual((await f.run()).read, [2, 4], "game 1 has settled");

  slate.states.set(2, "Game Over");
  f.wait(TICK);
  assert.deepEqual((await f.run()).read, [2, 4]);
  f.wait(SETTLING_MS); await f.run();
  f.wait(TICK);
  assert.deepEqual((await f.run()).read, [4]);
  slate.states.set(2, "Final");
  f.wait(TICK);
  assert.deepEqual((await f.run()).read, [2, 4], "a new state is read again");

  f.wait(SETTLED_REFETCH_MS);
  assert.deepEqual((await f.run()).read, [1, 2, 4], "a scorer's change lands");
  f.wait(TICK);
  assert.deepEqual((await f.run({})).read, [1, 2, 4], "any run off the in-game cadence reads every game");
});

test("a finished game counts as read only once it loaded and reached the ledger", async () => {
  const slate = stub([[1, "Final"], [2, "Final"], [3, "In Progress"]]);
  const f = feed(slate);
  await f.run({ inGame: true }, false);
  f.wait(SETTLING_MS + TICK);
  await f.run({ inGame: true }, false);
  f.wait(TICK);
  assert.deepEqual((await f.run()).read, [1, 2, 3], "the sync never confirmed the earlier runs");
  slate.failing.add(2);
  f.wait(SETTLED_REFETCH_MS);
  const warn = console.warn;
  console.warn = () => {};
  try { assert.deepEqual((await f.run()).failedGames, [2]); } finally { console.warn = warn; }
  slate.failing.clear();
  f.wait(TICK);
  assert.ok((await f.run()).read.includes(2), "the failed read is tried again at once");
});

test("box scores load four at a time and come back in schedule order", async () => {
  const pks = [11, 12, 13, 14, 15, 16, 17];
  const slate = stub(pks.map((pk) => [pk, "In Progress"]));
  const r = await feed(slate).run();
  assert.equal(slate.maxInFlight, 4);
  assert.deepEqual(Array.from(new Set(r.events.map((e) => e.gamePk))), pks);
});

test("live pitch counts are taken once a minute, never zeroed in between, and always taken once the game is over", async () => {
  const slate = stub([[2, "In Progress"]]);
  const f = feed(slate);
  const pc = (r: { events: { stat: string; value: number }[] }) => r.events.filter((e) => e.stat === "PC" || e.stat === "STR").map((e) => e.value);
  const first = await f.run();
  assert.deepEqual(pc(first), [10, 6]);
  const ledger = new Map(first.events.map((e) => [e.sourceEventKey, e.value]));

  slate.pitches = 14;
  f.wait(TICK);
  const held = await f.run();
  assert.deepEqual(pc(held), []);
  assert.ok(held.events.some((e) => e.stat === "OUTS"), "every other stat still comes in");
  const plan = planDaySync(held.events, ledger, held);
  assert.deepEqual([plan.fresh, plan.corrections, plan.zeroes], [[], [], []], "the pitch counts in the ledger stay as they are");

  f.wait(2 * TICK);
  assert.deepEqual(pc(await f.run()), [14, 10]);
  slate.pitches = 15;
  slate.states.set(2, "Game Over");
  f.wait(TICK);
  assert.deepEqual(pc(await f.run()), [15, 11]);
});

test("a suspended game waits like a finished one and is read every run once it resumes", () => {
  const read = { state: "Suspended: Rain", since: T - SETTLING_MS, at: T };
  const settled = new Map([[6, read]]);
  assert.deepEqual(inGameBoxScores([{ gamePk: 6, status: { detailedState: "Suspended: Rain" } }], settled, T + TICK), []);
  assert.equal(inGameBoxScores([{ gamePk: 6, status: { detailedState: "In Progress" } }], settled, T + TICK).length, 1);
});

test("side games hear about changed dates at once, then at most once a minute, with none lost", () => {
  const gate = changedDatesGate(50_000);
  assert.deepEqual(gate.take([], T), []);
  assert.deepEqual(gate.take([D], T), [D]);
  assert.deepEqual(gate.take([D], T + TICK), []);
  assert.deepEqual(gate.take(["2027-05-13"], T + 2 * TICK), []);
  assert.deepEqual(gate.take([], T + 3 * TICK), ["2027-05-13", D]);
  assert.deepEqual(gate.take([], T + 10 * TICK), []);
});
