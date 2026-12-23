/**
 * The trade summary warmer: the tick's order, limits and skips, with the build, the clock
 * and the sleep injected and the candidates seeded in pglite (a database per test: the candidate query is global).
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { PICK_FIX_KIND, PICK_FIX_SEASON } from "../../shared/hosted/tradeHistoryLedger";
import { TRADE_SUMMARY_VERSION, summaryCode, type TradeSummaryMeta, type WarmReason } from "../../shared/hosted/tradeSummaryCache";
import { saveTradeSummary, _resetTradeSummaryStore } from "./tradeSummaryStore";
import { withBuildSlot, _resetTradeHistoryBuilds } from "./tradeHistory";
import { warmTradeSummaries, _resetTradeSummaryWarm, WARM_BUDGET_MS } from "./tradeSummaryWarm";

const at = (iso: string) => () => Date.parse(iso);
const AFTERNOON = at("2026-10-14T13:00:00.000Z");
const T0 = "2026-10-10T00:00:00.000Z";
const OLD = "2026-10-01T00:00:00.000Z";
const NEWER = "2026-10-12T00:00:00.000Z";
const noSleep = async () => {};
function gate() { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; }

let uniq = 0;
beforeEach(() => { resetSchemaProbe(); _resetTradeSummaryStore(); _resetTradeHistoryBuilds(); _resetTradeSummaryWarm(); });

const meta = (startedAt: string, over: Partial<Omit<TradeSummaryMeta, "inputs">> & { code?: string } = {}): TradeSummaryMeta => ({
  v: TRADE_SUMMARY_VERSION, startedAt, repriceAt: over.repriceAt ?? null, trades: over.trades ?? 2,
  inputs: { code: over.code ?? summaryCode(), history: "h1", pickFix: "", season: 2026, pricing: "p1", prices: "2:x" },
});

async function history(db: any, leagueId: string, kind: string, season: number, importedAt: string) {
  await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data, imported_at) values (${leagueId}, ${season}, ${kind}, 'yahoo', '{}'::jsonb, ${importedAt}::timestamptz)`);
}

/** A league with a stored summary built at T0 (or `m`), imported before it. */
async function storedLeague(db: any, m: TradeSummaryMeta, seasonYear = 2026): Promise<string> {
  const n = uniq++;
  const [l] = await db.insert(hostedLeagues).values({ name: `Warm ${n}`, commissionerUserId: "c", teamCount: 2, seasonYear, inviteCode: `tsw-${n}-${Math.random().toString(36).slice(2, 8)}`, state: "in_season", settings: {} }).returning();
  await history(db, l.id, "transactions", 2025, OLD);
  await saveTradeSummary(db, l.id, { meta: m, summary: { trades: [] } });
  return l.id;
}

/** One due league per reason, on a database of its own. */
async function seedDue(reasons: readonly WarmReason[] = ["import", "pick_fix", "rollover", "version", "reprice"]) {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const ids = {} as Record<WarmReason, string>;
  for (const r of reasons) {
    if (r === "import") { ids.import = await storedLeague(db, meta(T0)); await history(db, ids.import, "transactions", 2026, NEWER); }
    if (r === "pick_fix") { ids.pick_fix = await storedLeague(db, meta(T0)); await history(db, ids.pick_fix, PICK_FIX_KIND, PICK_FIX_SEASON, NEWER); }
    if (r === "rollover") ids.rollover = await storedLeague(db, meta(T0), 2027);
    if (r === "version") ids.version = await storedLeague(db, meta(T0, { code: "0.0.0.0.0" }));
    if (r === "reprice") ids.reprice = await storedLeague(db, meta(T0, { repriceAt: "2026-10-13T00:00:00.000Z" }));
  }
  return { db, ids };
}

test("without the table: nothing to do", async () => {
  resetSchemaProbe();
  const none: any = { execute: async () => ({ rows: [{ t: null }] }) };
  assert.deepEqual(await warmTradeSummaries(none, { clock: AFTERNOON }), { candidates: 0, built: 0, failed: 0, skipped: 0, yielded: false, reasons: {} });
  resetSchemaProbe();
});

test("at most maxBuilds a tick, in reason order", async () => {
  const { db, ids } = await seedDue();
  const built: string[] = [];
  const r = await warmTradeSummaries(db, { maxBuilds: 2, clock: AFTERNOON, sleep: noSleep, build: async (l) => { built.push(l.id); } });
  assert.deepEqual(built, [ids.import, ids.pick_fix]);
  assert.deepEqual(r, { candidates: 5, built: 2, failed: 0, skipped: 0, yielded: false, reasons: { import: 1, pick_fix: 1 } });
});

test("past the time budget no further build starts (the first always may)", async () => {
  const { db } = await seedDue();
  let t = Date.parse("2026-10-14T13:00:00.000Z");
  const r = await warmTradeSummaries(db, { clock: () => t, sleep: noSleep, build: async () => { t += WARM_BUDGET_MS + 1; } });
  assert.equal(r.built, 1);
  assert.equal(r.yielded, true);
});

test("a member build holding a slot: wait idleWaitMs, then yield without building", async () => {
  const { db } = await seedDue(["import"]);
  const hold = gate();
  const member = withBuildSlot("a-member-league", () => hold.p);
  let slept = 0;
  const built: string[] = [];
  try {
    const r = await warmTradeSummaries(db, { idleWaitMs: 5_000, clock: AFTERNOON, sleep: async (ms) => { slept += ms; }, build: async (l) => { built.push(l.id); } });
    assert.deepEqual([r.built, r.yielded, r.candidates], [0, true, 1]);
    assert.equal(slept, 5_000);
    assert.deepEqual(built, []);
  } finally { hold.open(); await member; }
});

test("a failed build never stops the tick, and the failed league is skipped for an hour", async () => {
  const { db, ids } = await seedDue();
  const logs: string[] = [];
  const built: string[] = [];
  // Through withBuildSlot, as warmBuild is: it records the failure.
  const build = (l: any) => withBuildSlot(l.id, async () => { if (l.id === ids.import) throw new Error("boom"); built.push(l.id); });
  const r = await warmTradeSummaries(db, { maxBuilds: 2, clock: AFTERNOON, sleep: noSleep, build, log: (line) => logs.push(line) });
  assert.deepEqual([r.failed, r.built], [1, 1]);
  assert.deepEqual(built, [ids.pick_fix]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], new RegExp(`${ids.import} \\(import\\): boom`));
  const again = await warmTradeSummaries(db, { maxBuilds: 2, clock: AFTERNOON, sleep: noSleep, build });
  assert.equal(again.skipped, 1);
  assert.deepEqual(built, [ids.pick_fix, ids.pick_fix, ids.rollover], "the failed league is left out");
});

test("a warm build that stored nothing (warmBuild rejects after its slot, so nothing records it there) is skipped for an hour too", async () => {
  const { db, ids } = await seedDue(["import", "pick_fix"]);
  const built: string[] = [];
  const build = async (l: any) => { if (l.id === ids.import) throw new Error("the summary was not stored"); built.push(l.id); };
  const r = await warmTradeSummaries(db, { clock: AFTERNOON, sleep: noSleep, build, log: () => {} });
  assert.deepEqual([r.failed, r.built], [1, 1]);
  const again = await warmTradeSummaries(db, { clock: AFTERNOON, sleep: noSleep, build, log: () => {} });
  assert.deepEqual([again.skipped, again.failed], [1, 0], "the league that stored nothing is left out");
  assert.deepEqual(built, [ids.pick_fix, ids.pick_fix]);
});

test("a meta stored under an older TRADE_SUMMARY_VERSION is rebuilt, not skipped as rebuilt since the query", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const old = await storedLeague(db, { ...meta(T0, { code: "0.5.2.1.1" }), v: TRADE_SUMMARY_VERSION - 1 });
  const built: string[] = [];
  const r = await warmTradeSummaries(db, { clock: AFTERNOON, sleep: noSleep, build: async (l) => { built.push(l.id); } });
  assert.deepEqual(built, [old]);
  assert.deepEqual([r.skipped, r.reasons], [0, { version: 1 }]);
});

test("skipped leagues never hold the head of the list: past a full page of them the tick reads the next", async () => {
  const { db, ids } = await seedDue(["reprice"]);
  // maxBuilds 1 reads 3 candidates a page: a full page of import leagues whose builds just failed.
  for (let i = 0; i < 3; i++) {
    const id = await storedLeague(db, meta(T0));
    await history(db, id, "transactions", 2026, NEWER);
    await assert.rejects(withBuildSlot(id, async () => { throw new Error("boom"); }));
  }
  const built: string[] = [];
  const r = await warmTradeSummaries(db, { maxBuilds: 1, clock: AFTERNOON, sleep: noSleep, build: async (l) => { built.push(l.id); } });
  assert.deepEqual(built, [ids.reprice]);
  assert.deepEqual([r.candidates, r.skipped, r.built], [4, 3, 1]);
});

test("a member's build of the league starting during the warm job's reads: skipped", async () => {
  const { db: real, ids } = await seedDue(["import"]);
  const hold = gate();
  let member: Promise<unknown> | null = null;
  // loadWarmLeague is the one Drizzle select: a viewer opens League History while it runs.
  const db = new Proxy(real, { get: (t: any, k) => (k === "select" ? (...a: any[]) => { member ??= withBuildSlot(ids.import, () => hold.p); return t.select(...a); } : t[k]) });
  const built: string[] = [];
  try {
    const r = await warmTradeSummaries(db, { clock: AFTERNOON, sleep: noSleep, build: async (l) => { built.push(l.id); } });
    assert.deepEqual([r.skipped, r.built], [1, 0]);
    assert.deepEqual(built, []);
  } finally { hold.open(); await member; }
});

test("a stored summary rebuilt since the query, or a league whose import started since: skipped", async () => {
  const { db, ids } = await seedDue(["import", "pick_fix", "rollover"]);
  const built: string[] = [];
  const r = await warmTradeSummaries(db, {
    clock: AFTERNOON, sleep: noSleep,
    build: async (l) => {
      built.push(l.id);
      if (l.id !== ids.import) return;
      // While the first league builds, a viewer rebuilds the second and a Yahoo import starts on the third.
      await saveTradeSummary(db, ids.pick_fix, { meta: meta("2026-10-14T12:59:00.000Z"), summary: { trades: [{ id: "rebuilt" }] } });
      await db.update(hostedLeagues).set({ settings: { yahooImport: { status: "running" } } }).where(eq(hostedLeagues.id, ids.rollover));
    },
  });
  assert.deepEqual(built, [ids.import]);
  assert.deepEqual([r.candidates, r.built, r.skipped], [3, 1, 2]);
});

test("reprices start at 12:00 UTC", async () => {
  const { db, ids } = await seedDue(["reprice"]);
  const built: string[] = [];
  const build = async (l: any) => { built.push(l.id); };
  const morning = await warmTradeSummaries(db, { clock: at("2026-10-14T11:00:00.000Z"), sleep: noSleep, build });
  assert.deepEqual([morning.candidates, morning.built], [0, 0]);
  const noon = await warmTradeSummaries(db, { clock: at("2026-10-14T12:00:00.000Z"), sleep: noSleep, build });
  assert.deepEqual(noon.reasons, { reprice: 1 });
  assert.deepEqual(built, [ids.reprice]);
});
