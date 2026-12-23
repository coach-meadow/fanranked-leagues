/**
 * Trade history: the build slots and their progress, the stored summary's payload gate
 * and read path, warm builds, the pick-fix race and the stored decision's races.
 */
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  withBuildSlot, tradeHistoryProgress, tradeHistoryFailedAt, activeTradeHistoryBuilds, queuedTradeHistoryBuilds, buildingAnswer, _resetTradeHistoryBuilds,
  TRADE_HISTORY_BUILD_SLOTS, TRADE_HISTORY_READ, TRADE_HISTORY_KEEP_MS,
  buildTradeHistory, tradeHistory, readTradeSummary, warmBuild, summaryOf, currentSummaryInputs, savePickOverride, within, type TradeHistoryData,
} from "./tradeHistory";
import { cachedLeagueRead, keptReadAt, bumpLeague, resetLeagueReadCache } from "./leagueReadCache";
import { saveTradeSummary, loadTradeSummary, _resetTradeSummaryStore, type SaveResult } from "./tradeSummaryStore";
import { leaguePricingHash } from "./tradeHistoryValues";
import { createTestDb, countQueries } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { TRADE_VALUES_KIND, TRADE_VALUES_VERSION, seasonWindow, type TradeValuesRow } from "../../shared/hosted/tradeHistoryPricing";
import { TRADE_SUMMARY_VERSION, type TradeSummaryInputs } from "../../shared/hosted/tradeSummaryCache";

const settle = () => new Promise((r) => setImmediate(r));
/** A promise and its resolver. */
function gate<T = void>() { let open!: (v: T) => void; const p = new Promise<T>((r) => { open = r; }); return { p, open }; }
/** A promise with both its resolver and its rejecter. */
function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const p = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { p, resolve, reject };
}

let db: any, client: any;
let uniq = 0;
const dialect = new PgDialect();
const textOf = (q: any) => dialect.sqlToQuery(q).sql;

before(async () => {
  ({ db, client } = await createTestDb({ projections: true }));
  // The pricing tables testDb lacks, with the columns their queries name (registerCandidates, loadUniverseLines).
  await client.exec(`CREATE TABLE IF NOT EXISTS player_id_map (internal_player_id VARCHAR, mlbam_id INTEGER, name_first VARCHAR, name_last VARCHAR)`);
  await client.exec(`CREATE TABLE IF NOT EXISTS player_component_seasons (mlbam_id INTEGER, season INTEGER, level VARCHAR, source VARCHAR, player_type VARCHAR,
    games INTEGER, games_started INTEGER, pa INTEGER, ab INTEGER, ip NUMERIC, hits INTEGER, doubles INTEGER, triples INTEGER, hr INTEGER, runs INTEGER, rbi INTEGER,
    sb INTEGER, cs INTEGER, bb INTEGER, so INTEGER, hbp INTEGER, so_pitched INTEGER, bb_allowed INTEGER, er INTEGER, hits_allowed INTEGER, wins INTEGER,
    losses INTEGER, saves INTEGER, holds INTEGER)`);
  // The two traded players (seedTradedLeague).
  await db.execute(sql`insert into players (id, name, positions) values ('th-pa', 'Player A', '{OF}'), ('th-pb', 'Player B', '{SP}') on conflict do nothing`);
  await db.execute(sql`insert into player_id_map (internal_player_id, mlbam_id, name_first, name_last) values ('th-pa', 9001, 'Player', 'A'), ('th-pb', 9002, 'Player', 'B')`);
});
beforeEach(() => { _resetTradeHistoryBuilds(); resetLeagueReadCache(); resetSchemaProbe(); _resetTradeSummaryStore(); });

async function seedLeague(): Promise<any> {
  const n = uniq++;
  const [l] = await db.insert(hostedLeagues).values({ name: `History ${n}`, commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `th-${n}-${Math.random().toString(36).slice(2, 8)}`, state: "in_season", settings: {} }).returning();
  return l;
}

test("withBuildSlot: at most three builds at once, the rest wait in order", async () => {
  assert.equal(TRADE_HISTORY_BUILD_SLOTS, 3);
  const gates = Array.from({ length: 5 }, () => gate());
  const started: number[] = [];
  const runs = gates.map((g, i) => withBuildSlot(`slot-${i}`, async () => { started.push(i); await g.p; return i; }));
  await settle();
  assert.deepEqual(started, [0, 1, 2]);
  assert.equal(activeTradeHistoryBuilds(), 3);
  assert.equal(queuedTradeHistoryBuilds(), 2);
  assert.deepEqual(tradeHistoryProgress("slot-3"), { stage: "waiting", toPrice: 0 });
  gates[1].open();
  await settle();
  assert.deepEqual(started, [0, 1, 2, 3], "the first in line takes the freed slot");
  assert.equal(activeTradeHistoryBuilds(), 3);
  assert.equal(queuedTradeHistoryBuilds(), 1);
  for (const g of gates) g.open();
  assert.deepEqual(await Promise.all(runs), [0, 1, 2, 3, 4]);
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  assert.equal(activeTradeHistoryBuilds(), 0);
  assert.equal(queuedTradeHistoryBuilds(), 0);
});

test("withBuildSlot: progress follows the stages, and buildingAnswer names the seasons only while they are priced", async () => {
  const seen: (string | null)[] = [];
  const at = () => { const p = tradeHistoryProgress("lg"); seen.push(p ? `${p.stage}:${p.toPrice}` : null); };
  const step = gate();
  const run = withBuildSlot("lg", async (onStage) => {
    at();
    onStage("pricing", 2); at();
    assert.equal(buildingAnswer("lg").message, "Pricing 2 seasons of the league's history. This takes about a minute.");
    await step.p;
    onStage("pricing", 1); at();
    onStage("walking", 0); at();
    assert.deepEqual(buildingAnswer("lg"), { building: true, message: "Loading the league's trades." });
    return "done";
  });
  // Before the run starts: waiting for its slot.
  assert.deepEqual(tradeHistoryProgress("lg"), { stage: "waiting", toPrice: 0 });
  await settle();
  step.open();
  assert.equal(await run, "done");
  assert.deepEqual(seen, ["reading:0", "pricing:2", "pricing:1", "walking:0"]);
  assert.equal(tradeHistoryProgress("lg"), null, "deleted once the build ends");
  assert.deepEqual(buildingAnswer("lg"), { building: true, message: "Loading the league's trades." });
});

test("withBuildSlot: a failed build is recorded and the next success clears it", async () => {
  const t0 = Date.now();
  await assert.rejects(withBuildSlot("fails", async () => { throw new Error("boom"); }), /boom/);
  const at = tradeHistoryFailedAt("fails");
  assert.ok(at != null && at >= t0);
  assert.equal(tradeHistoryProgress("fails"), null);
  assert.equal(activeTradeHistoryBuilds(), 0, "the slot is released");
  await withBuildSlot("fails", async () => 1);
  assert.equal(tradeHistoryFailedAt("fails"), null);
});

test("withBuildSlot: a second build of the same league ending first does not delete the first one's progress", async () => {
  const first = gate();
  const one = withBuildSlot("same", async (onStage) => { await first.p; onStage("pricing", 4); await settle(); return 1; });
  await settle();
  const second = gate();
  const two = withBuildSlot("same", async () => { await second.p; return 2; });
  await settle();
  first.open();
  await settle();
  assert.deepEqual(tradeHistoryProgress("same"), { stage: "pricing", toPrice: 4 }, "the first build reported last");
  second.open();
  assert.equal(await two, 2);
  assert.deepEqual(tradeHistoryProgress("same"), { stage: "pricing", toPrice: 4 }, "the second build's end left the first one's progress");
  assert.equal(await one, 1);
  assert.equal(tradeHistoryProgress("same"), null);
});

// ── The stored summary's payload gate ───────────────────────────────────────

const OCT_14_2026 = Date.parse("2026-10-14T12:00:00.000Z");

/**
 * A league with two franchises and one executed Fantasy Baseball Leagues trade in 2025, so its builds walk 2025 and 2026, with a
 * stored final trade_values row for each of `final`. A season left out is priced by the build; testDb's register
 * is empty, so it prices as missing without a network call, and the build goes on.
 */
async function seedTradedLeague(final: number[]): Promise<any> {
  const league = await seedLeague();
  const n = uniq;
  const [a] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Ace", userId: "th-u1", claimToken: `th-ct-${n}-1`, draftPosition: 1 }).returning();
  const [b] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Bee", userId: "th-u2", claimToken: `th-ct-${n}-2`, draftPosition: 2 }).returning();
  const payload = { assets: [{ from: a.id, to: b.id, kind: "player", playerId: "th-pa" }, { from: b.id, to: a.id, kind: "player", playerId: "th-pb" }] };
  await db.execute(sql`insert into hosted_trades (league_id, proposer_franchise_id, status, payload, executed_at) values (${league.id}, ${a.id}, 'executed', ${JSON.stringify(payload)}::jsonb, '2025-06-01T12:00:00Z')`);
  const hash = await leaguePricingHash(db, league);
  for (const season of final) {
    const row: TradeValuesRow = { v: TRADE_VALUES_VERSION, hash, budget: 260, budgetSource: "default", computedAt: "2026-10-10T00:00:00.000Z", final: true, window: seasonWindow(season), dollars: { "th-pa": 20, "th-pb": 12 } };
    await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data) values (${league.id}, ${season}, ${TRADE_VALUES_KIND}, 'fanranked', ${JSON.stringify(row)}::jsonb)`);
  }
  return league;
}

test("payload gate: a real build stores a JSON-safe summary whose shape is pinned to TRADE_SUMMARY_VERSION", async () => {
  const league = await seedTradedLeague([2025, 2026]);

  const d = await runWithClock(OCT_14_2026, () => buildTradeHistory(db, league));
  const summary = summaryOf(d);
  const bump = "the stored summary's shape changed: bump TRADE_SUMMARY_VERSION";
  assert.equal(TRADE_SUMMARY_VERSION, 3, bump);
  assert.deepEqual(Object.keys(summary).sort(), ["budgetText", "gaps", "ownSettings", "owners", "seasons", "teams", "today", "trades", "unmatched"], bump);
  assert.equal(summary.trades.length, 1);
  const t = summary.trades[0];
  assert.deepEqual(Object.keys(t).sort(), ["accuracy", "accuracyNoPicks", "at", "early", "id", "own", "pending", "season", "sides", "source", "team", "total"], bump);
  assert.deepEqual(Object.keys(t.sides[0]).sort(), ["assets", "gets", "nameThen", "other", "owner"], bump);
  assert.deepEqual(Object.keys(t.sides[0].assets[0]).sort(), ["back", "became", "flippedOn", "from", "key", "kind", "name", "noStats", "note", "pick", "playerId", "round", "status", "team", "total"], bump);
  assert.deepEqual(Object.keys(summary.teams[0]).sort(), ["lost", "owner", "team", "total", "trades", "won"], bump);
  assert.equal(t.season, 2025);
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), summary, "JSON-safe: nothing undefined, no Map");

  const stored = await loadTradeSummary<typeof summary>(db, league.id);
  assert.ok(stored, "the build stored its summary");
  assert.deepEqual(stored.meta.inputs, await currentSummaryInputs(db, league));
  assert.equal(stored.meta.repriceAt, null, "every season is final");
  assert.equal(stored.meta.trades, 1);
  assert.deepEqual(stored.summary, summary);
});

test("a real build reports its stages: the seasons left to price while they are priced, then walking", async () => {
  const stagesOf = async (league: any) => {
    const seen: string[] = [];
    await runWithClock(OCT_14_2026, () => buildTradeHistory(db, league, { onStage: (stage, n) => seen.push(`${stage}:${n}`) }));
    return seen;
  };
  // 2025 stored final, 2026 not stored: one season to price, then the trades.
  assert.deepEqual(await stagesOf(await seedTradedLeague([2025])), ["pricing:1", "walking:0", "walking:0"]);
  // Every season stored final: nothing to price, so never "pricing".
  assert.deepEqual(await stagesOf(await seedTradedLeague([2025, 2026])), ["walking:0", "walking:0"]);
});

// ── readTradeSummary ────────────────────────────────────────────────────────

type History = typeof tradeHistory;
/** A trade history with no trades: enough for tradeSummary. `today` labels where an answer came from. */
const fakeData = (today: string) => ({ leagueId: "x", today, budgetText: "", trades: [], owners: new Map(), pricing: new Map(), unmatched: [], gaps: 0, value: () => null }) as unknown as TradeHistoryData;
/** A history read that answers `result`, saying it was a hit, a kept answer while refreshing, or a miss. */
function historyAs(how: "hit" | "stale" | "miss", result: () => Promise<TradeHistoryData>, calls = { n: 0 }): History {
  return ((_db: any, _l: any, o: Parameters<History>[2] = {}) => {
    calls.n++;
    if (how === "stale") o.onStale?.();
    if (how === "miss") o.onMiss?.();
    return result();
  }) as History;
}
const never = () => new Promise<TradeHistoryData>(() => {});
const soon = (label: string, ms = 5) => () => new Promise<TradeHistoryData>((r) => setTimeout(() => r(fakeData(label)), ms));

/** Store a summary built from today's inputs, with `change` applied to them. */
async function storeSummary(l: any, change: Partial<TradeSummaryInputs> = {}): Promise<void> {
  const inputs = { ...(await currentSummaryInputs(db, l)), ...change };
  const r = await saveTradeSummary(db, l.id, { meta: { v: TRADE_SUMMARY_VERSION, inputs, startedAt: new Date().toISOString(), repriceAt: null, trades: 0 }, summary: summaryOf(fakeData("stored")) });
  assert.equal(r, "saved");
}

test("readTradeSummary (a): a memory hit answers as before and never reads the stored row", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  const n = countQueries(client);
  const r = await readTradeSummary(db, l, { history: historyAs("hit", async () => fakeData("memory")) });
  assert.equal(r.kind, "ready");
  assert.ok(r.kind === "ready" && r.from === "memory" && !r.refreshing && r.summary.today === "memory");
  assert.equal(n.q, 0);
});

test("readTradeSummary (b): a kept answer while the next build runs is memory, refreshing", async () => {
  const l = await seedLeague();
  const r = await readTradeSummary(db, l, { history: historyAs("stale", async () => fakeData("kept")) });
  assert.deepEqual(r.kind === "ready" && [r.from, r.refreshing, r.summary.today], ["memory", true, "kept"]);
});

test("readTradeSummary (c): a cold read answers at once with a usable stored summary, and a later build failure is handled", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  const seen: unknown[] = [];
  const onUnhandled = (e: unknown) => { seen.push(e); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const build = deferred<TradeHistoryData>();
    const r = await readTradeSummary(db, l, { history: historyAs("miss", () => build.p) });
    assert.deepEqual(r.kind === "ready" && [r.from, r.refreshing, r.summary.today], ["stored", true, "stored"]);
    build.reject(new Error("late failure"));
    await settle(); await settle();
    assert.deepEqual(seen, []);
  } finally { process.off("unhandledRejection", onUnhandled); }
});

test("readTradeSummary (d, e): a stored summary built from other inputs is never served; the read waits for the build", async () => {
  const changes: Partial<TradeSummaryInputs>[] = [
    { pickFix: "2026-10-01 00:00:00+00" }, { code: "0.0.0.0.0" }, { history: "another import" }, { season: 2025 }, { pricing: "other settings" }, { prices: "9:repriced" },
  ];
  for (const change of changes) {
    const l = await seedLeague();
    await storeSummary(l, change);
    const r = await readTradeSummary(db, l, { history: historyAs("miss", soon("built")), waitMs: 2_000 });
    assert.deepEqual(r.kind === "ready" && [r.from, r.refreshing, r.summary.today], ["memory", false, "built"], `changed ${Object.keys(change)[0]}`);
  }
});

test("readTradeSummary (f): cold with nothing stored answers building, naming the seasons being priced", async () => {
  const l = await seedLeague();
  const hold = gate();
  const history = ((_db: any, league: any, o: Parameters<History>[2] = {}) => {
    o.onMiss?.();
    return withBuildSlot(league.id, async (onStage) => { onStage("pricing", 2); await hold.p; return fakeData("late"); });
  }) as History;
  const r = await readTradeSummary(db, l, { history, waitMs: 10 });
  assert.deepEqual(r, { kind: "building", building: { building: true, message: "Pricing 2 seasons of the league's history. This takes about a minute." } });
  hold.open();
});

test("readTradeSummary (g): after a failed build with nothing kept, the stored summary answers and no build starts", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  await assert.rejects(withBuildSlot(l.id, async () => { throw new Error("boom"); }));
  const history = (() => { throw new Error("history must not be called"); }) as unknown as History;
  const r = await readTradeSummary(db, l, { history });
  assert.deepEqual(r.kind === "ready" && [r.from, r.refreshing], ["stored", true]);
});

test("readTradeSummary (h): after a failed build with a kept value, the read goes to memory as before", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  await cachedLeagueRead(TRADE_HISTORY_READ, l.id, ["k"], { ttlMs: 60_000, keepLastMs: TRADE_HISTORY_KEEP_MS }, async () => fakeData("kept"));
  await assert.rejects(withBuildSlot(l.id, async () => { throw new Error("boom"); }));
  const calls = { n: 0 };
  const r = await readTradeSummary(db, l, { history: historyAs("stale", async () => fakeData("kept"), calls) });
  assert.equal(calls.n, 1);
  assert.deepEqual(r.kind === "ready" && r.from, "memory");
});

test("readTradeSummary (i): a build failing within the wait rejects the read, never unhandled", async () => {
  const l = await seedLeague();
  const seen: unknown[] = [];
  const onUnhandled = (e: unknown) => { seen.push(e); };
  process.on("unhandledRejection", onUnhandled);
  try {
    // Fails at once, while the stored decision is still being read over a network (each statement a macrotask later).
    const slow = new Proxy(db, { get: (t, k) => (k === "execute" ? async (q: any) => { await new Promise((r) => setTimeout(r, 1)); return t.execute(q); } : t[k]) });
    await assert.rejects(readTradeSummary(slow, l, { history: historyAs("miss", () => Promise.reject(new Error("boom"))), waitMs: 2_000 }), /boom/);
    await settle(); await settle();
    assert.deepEqual(seen, []);
  } finally { process.off("unhandledRejection", onUnhandled); }
});

test("readTradeSummary (j): the stored decision is memoized for a minute and dropped by a league bump", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  let t = 1_000_000;
  const now = () => t;
  const n = countQueries(client);
  const read = () => readTradeSummary(db, l, { history: historyAs("miss", never), now });
  assert.deepEqual((await read()).kind === "ready" && "stored", "stored");
  const first = n.q;
  assert.ok(first > 0);
  assert.equal((await read()).kind, "ready");
  assert.equal(n.q, first, "the second cold read reads no meta and no payload");
  bumpLeague(l.id);
  await read();
  const third = n.q;
  assert.ok(third > first, "a league bump drops the decision");
  t += 61_000;
  await read();
  assert.ok(n.q > third, "a minute later the inputs are checked again");
});

test("readTradeSummary on the real tradeHistory: a cold read hears onMiss, so it answers from the stored row or with building, never waiting for the build", async () => {
  // Every build slot held: the read's own build can only queue.
  const holds = Array.from({ length: TRADE_HISTORY_BUILD_SLOTS }, () => gate());
  const held = holds.map((g, i) => withBuildSlot(`held-${i}`, () => g.p));
  const withStored = await seedTradedLeague([2025, 2026]);
  await storeSummary(withStored);
  const bare = await seedTradedLeague([2025, 2026]);
  try {
    await runWithClock(OCT_14_2026, async () => {
      const a = await within(readTradeSummary(db, withStored), 2_000);
      assert.deepEqual(a?.kind === "ready" && [a.from, a.refreshing, a.summary.today], ["stored", true, "stored"], "answered at once from the stored row");
      const b = await within(readTradeSummary(db, bare, { waitMs: 10 }), 2_000);
      assert.deepEqual(b, { kind: "building", building: { building: true, message: "Loading the league's trades." } });
    });
  } finally {
    for (const g of holds) g.open();
    await Promise.all(held);
  }
  // The queued builds run once the slots free; let them land.
  await runWithClock(OCT_14_2026, () => Promise.all([tradeHistory(db, withStored), tradeHistory(db, bare)]));
});

// ── The stored decision's races ─────────────────────────────────────────────

/** `db`, running `during` once, just before the first statement whose text matches `re`. */
function racingDb(re: RegExp, during: () => Promise<unknown> | void) {
  const fired = { n: 0 };
  const proxy = new Proxy(db, { get: (t, k) => (k === "execute" ? async (q: any) => {
    if (!fired.n && re.test(textOf(q))) { fired.n++; await during(); }
    return t.execute(q);
  } : t[k]) });
  return { db: proxy, fired };
}

test("stored decision: a pick answer landing while the inputs are read is neither served nor memoized", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  // The answer lands while currentSummaryInputs reads the pricing hash (leagueBudget's hosted_drafts query),
  // after it took the pick-answer stamp.
  const r = racingDb(/from hosted_drafts/, () => savePickOverride(db, l.id, "2025|1|Ace", { unused: true, name: null, by: "c", at: "2026-10-14T00:00:00.000Z" }));
  const first = await readTradeSummary(r.db, l, { history: historyAs("miss", never), waitMs: 20 });
  assert.equal(r.fired.n, 1);
  assert.equal(first.kind, "building", "the summary from before the answer is not served");
  const next = await readTradeSummary(db, l, { history: historyAs("miss", never), waitMs: 20 });
  assert.equal(next.kind, "building", "nor memoized for the next read");
});

test("stored decision: a league write landing mid-read is not memoized; the next read decides again", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  const r = racingDb(/from hosted_drafts/, () => { bumpLeague(l.id); });
  const first = await readTradeSummary(r.db, l, { history: historyAs("miss", never), waitMs: 20 });
  assert.equal(r.fired.n, 1);
  assert.equal(first.kind, "building");
  const next = await readTradeSummary(db, l, { history: historyAs("miss", never), waitMs: 20 });
  assert.deepEqual(next.kind === "ready" && next.from, "stored", "the write changed no input, so the stored summary still answers");
});

test("stored decision: rows a build replaced after the meta read are checked again before they are served", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  // Between the meta read and the payload read, a build from other inputs stores its rows.
  const r = racingDb(/^select season, data from hosted_season_history .*season in/, () => storeSummary(l, { history: "a later import" }));
  const got = await readTradeSummary(r.db, l, { history: historyAs("miss", never), waitMs: 20 });
  assert.equal(r.fired.n, 1);
  assert.equal(got.kind, "building");
});

// ── Warm builds ─────────────────────────────────────────────────────────────

/** A db on which a real buildTradeHistory stops at its first statement; `real.n` counts the real builds. */
function stopDb(real = { n: 0 }) {
  return {
    real,
    execute: async (q: any) => {
      const text = textOf(q);
      if (/to_regclass/.test(text)) return { rows: [{ t: "hosted_season_history" }] };
      if (/db_now/.test(text)) { real.n++; throw new Error("stop"); }
      throw new Error(`unexpected statement: ${text}`);
    },
  };
}
const warmLeague = (id: string) => ({ id, visibility: "private", seasonYear: 2026, settings: {} });
/** A stand-in for buildTradeHistory in warmBuild: answers `result()` and reports its summary's save as `saved`. */
const fakeBuild = (result: () => Promise<TradeHistoryData>, saved: SaveResult | null = "saved") =>
  (async (_db: any, _l: any, o: Parameters<typeof buildTradeHistory>[2] = {}) => { const d = await result(); o.onSaved?.(saved); return d; }) as typeof buildTradeHistory;

test("warm join: a read while a warm build runs joins it, and the result is kept for viewers", async () => {
  const fdb = stopDb();
  const l = warmLeague("warm-join");
  const g = deferred<TradeHistoryData>();
  let builds = 0;
  const build = fakeBuild(() => { builds++; return g.p; });
  const warm = warmBuild(fdb as any, l, { build });
  const read = tradeHistory(fdb as any, l);
  g.resolve(fakeData("warm"));
  assert.equal((await read).today, "warm");
  await warm;
  assert.equal(builds, 1);
  assert.equal(fdb.real.n, 0, "no second build");
  assert.ok(keptReadAt(TRADE_HISTORY_READ, l.id) != null);
});

test("warm join: never after a league bump, never on a rebuild, and a warm build alone keeps nothing", async () => {
  for (const how of ["bump", "rebuild"] as const) {
    resetLeagueReadCache();
    const fdb = stopDb();
    const l = warmLeague(`warm-${how}`);
    const g = deferred<TradeHistoryData>();
    let builds = 0;
    const build = fakeBuild(() => { builds++; return g.p; });
    const warm = warmBuild(fdb as any, l, { build });
    if (how === "bump") bumpLeague(l.id);
    await assert.rejects(tradeHistory(fdb as any, l, { rebuild: how === "rebuild" }));
    assert.equal(builds + fdb.real.n, 2, `${how}: the build was called twice`);
    g.resolve(fakeData("warm"));
    await warm;
    assert.equal(keptReadAt(TRADE_HISTORY_READ, l.id), null, `${how}: the warm build kept nothing`);
  }
});

test("warm join: never across a UTC midnight (the warm build's today is yesterday)", async () => {
  const fdb = stopDb();
  const l = warmLeague("warm-midnight");
  const g = deferred<TradeHistoryData>();
  let builds = 0;
  const warm = runWithClock(Date.parse("2026-07-14T23:57:30.000Z"), () => warmBuild(fdb as any, l, { build: fakeBuild(() => { builds++; return g.p; }) }));
  // Its own build: on this db a real build fails at once.
  await assert.rejects(runWithClock(Date.parse("2026-07-15T00:01:00.000Z"), () => tradeHistory(fdb as any, l)));
  assert.equal(builds + fdb.real.n, 2, "the read built its own");
  // The same UTC day still joins.
  const sameDay = runWithClock(Date.parse("2026-07-14T23:58:00.000Z"), () => tradeHistory(fdb as any, l));
  g.resolve(fakeData("2026-07-14"));
  assert.equal((await sameDay).today, "2026-07-14");
  await warm;
  assert.equal(builds + fdb.real.n, 2);
});

test("warmBuild: a build whose summary was not stored rejects (the warm job backs off), while a reader that joined it gets the history", async () => {
  for (const saved of [null, "off"] as const) {
    const fdb = stopDb();
    const l = warmLeague(`warm-unsaved-${saved}`);
    const g = deferred<TradeHistoryData>();
    const warm = warmBuild(fdb as any, l, { build: fakeBuild(() => g.p, saved) });
    const warmFails = assert.rejects(warm, /not stored/);
    const read = tradeHistory(fdb as any, l);
    g.resolve(fakeData("warm"));
    assert.equal((await read).today, "warm");
    await warmFails;
    assert.equal(fdb.real.n, 0);
  }
  for (const saved of ["saved", "unchanged", "older"] as const) await warmBuild(stopDb() as any, warmLeague(`warm-stored-${saved}`), { build: fakeBuild(async () => fakeData("warm"), saved) });
});

// ── The pick-fix race ───────────────────────────────────────────────────────

test("pick fix: a build begun before the answer never shows, and its stored summary is not served", async () => {
  const l = await seedLeague();
  await storeSummary(l);
  const computes: ReturnType<typeof deferred<TradeHistoryData>>[] = [];
  const history = ((_db: any, league: any, o: Parameters<History>[2] = {}) =>
    cachedLeagueRead(TRADE_HISTORY_READ, league.id, ["day"], { ttlMs: 3_600_000, keepLastMs: TRADE_HISTORY_KEEP_MS, onStale: o.onStale, onMiss: o.onMiss },
      () => { const c = deferred<TradeHistoryData>(); computes.push(c); return c.p; })) as History;
  const first = history(db, l, {});
  assert.equal(computes.length, 1);
  // Before the answer, a cold read joins that build and serves the stored summary.
  const before = await readTradeSummary(db, l, { history, waitMs: 20 });
  assert.deepEqual(before.kind === "ready" && before.from, "stored");
  assert.equal(computes.length, 1, "joined");
  await savePickOverride(db, l.id, "2025|1|Ace", { unused: true, name: null, by: "c", at: "2026-10-14T00:00:00.000Z" });
  const after = await readTradeSummary(db, l, { history, waitMs: 20 });
  assert.equal(after.kind, "building", "not the pre-fix stored summary");
  assert.equal(computes.length, 2, "a new build, not a join");
  computes[0].resolve(fakeData("pre-fix"));
  assert.equal((await first).today, "pre-fix");
  assert.equal(keptReadAt(TRADE_HISTORY_READ, l.id), null, "the pre-fix build stored nothing in memory");
  computes[1].resolve(fakeData("post-fix"));
});
