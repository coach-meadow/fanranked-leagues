/**
 * The stored League History trade summary: saving and loading kind "trade_summary", and
 * the warm job's candidate query, on pglite.
 */
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createTestDb, countQueries } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { PICK_FIX_KIND, PICK_FIX_SEASON } from "../../shared/hosted/tradeHistoryLedger";
import { TRADE_SUMMARY_KIND, TRADE_SUMMARY_VERSION, summaryCode, type TradeSummaryMeta } from "../../shared/hosted/tradeSummaryCache";
import { loadTradeSummaryMeta, loadTradeSummaryStartedAt, loadTradeSummary, saveTradeSummary, warmCandidates, loadWarmLeague, _resetTradeSummaryStore } from "./tradeSummaryStore";

let db: any, client: any;
let uniq = 0;

before(async () => { ({ db, client } = await createTestDb()); });
beforeEach(() => { resetSchemaProbe(); _resetTradeSummaryStore(); });

async function league(opts: { visibility?: string; seasonYear?: number; settings?: any } = {}): Promise<any> {
  const n = uniq++;
  const [l] = await db.insert(hostedLeagues).values({
    name: `Store ${n}`, commissionerUserId: "c", teamCount: 2, seasonYear: opts.seasonYear ?? 2026, inviteCode: `tss-${n}-${Math.random().toString(36).slice(2, 8)}`,
    state: "in_season", visibility: opts.visibility ?? "private", settings: opts.settings ?? {},
  }).returning();
  return l;
}

const meta = (startedAt: string, over: Partial<Omit<TradeSummaryMeta, "inputs">> & { inputs?: Partial<TradeSummaryMeta["inputs"]> } = {}): TradeSummaryMeta => ({
  v: TRADE_SUMMARY_VERSION, startedAt, repriceAt: null, trades: 2, ...over,
  inputs: { code: summaryCode(), history: "h1", pickFix: "", season: 2026, pricing: "p1", prices: "2:x", ...over.inputs },
});
const summary = (label: string) => ({ today: "2026-10-14", trades: [{ id: label }] });

async function historyRow(leagueId: string, kind: string, season: number, importedAt: string) {
  await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data, imported_at)
    values (${leagueId}, ${season}, ${kind}, 'yahoo', '{}'::jsonb, ${importedAt}::timestamptz)`);
}
async function importedAt(leagueId: string, season: number): Promise<string> {
  const r: any = await db.execute(sql`select (imported_at at time zone 'UTC')::text t from hosted_season_history where league_id = ${leagueId} and kind = ${TRADE_SUMMARY_KIND} and season = ${season}`);
  return String(r.rows[0]?.t);
}

test("save then load: one build's meta and payload come back together", async () => {
  const l = await league();
  const m = meta("2026-10-14T10:00:00.000Z");
  assert.equal(await saveTradeSummary(db, l.id, { meta: m, summary: summary("a") }), "saved");
  assert.deepEqual(await loadTradeSummary(db, l.id), { meta: m, summary: summary("a") });
  assert.deepEqual(await loadTradeSummaryMeta(db, l.id), m);
  assert.equal(await importedAt(l.id, 0), await importedAt(l.id, 1), "both rows carry the build's start");
});

test("an identical second save rewrites no data: it only moves both rows' imported_at to its own start", async () => {
  const l = await league();
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") }), "saved");
  const n = countQueries(client);
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T11:00:00.000Z"), summary: summary("a") }), "unchanged");
  assert.equal(n.writes, 1, "one column-only update");
  assert.match(await importedAt(l.id, 1), /^2026-10-14 11:00:00/);
  assert.equal(await importedAt(l.id, 0), await importedAt(l.id, 1));
  assert.deepEqual(await loadTradeSummary(db, l.id), { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") }, "the rows still hold the first build, its startedAt too");
  // A build that started before the rows' imported_at never moves it back.
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:30:00.000Z"), summary: summary("a") }), "older");
  assert.match(await importedAt(l.id, 1), /^2026-10-14 11:00:00/);
});

test("an unchanged rebuild clears an import that landed just after the last build's start (the warm job stops picking it)", async () => {
  const l = await league();
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") }), "saved");
  // Imported after the build took its start, but read by it: the next build has the same content.
  await historyRow(l.id, "transactions", 2026, "2026-10-14T10:00:00.050Z");
  const due = async () => (await warmCandidates(db, { nowIso: "2026-10-14T12:00:00.000Z", repriceOpen: true, limit: 500 })).filter((c) => c.leagueId === l.id).map((c) => c.reason);
  assert.deepEqual(await due(), ["import"]);
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:07:00.000Z"), summary: summary("a") }), "unchanged");
  assert.deepEqual(await due(), []);
});

test("an identical save after the rows were deleted (a backup restore) writes them again", async () => {
  const l = await league();
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") }), "saved");
  await db.execute(sql`delete from hosted_season_history where league_id = ${l.id} and kind = ${TRADE_SUMMARY_KIND}`);
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:07:00.000Z"), summary: summary("a") }), "saved");
  assert.equal((await loadTradeSummary(db, l.id))?.meta.startedAt, "2026-10-14T10:07:00.000Z");
});

test("rows another build replaced: an identical save from this process is written in full", async () => {
  const l = await league();
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") }), "saved");
  // Another process stores its own build at 10:30.
  await db.execute(sql`update hosted_season_history set data = jsonb_set(data, '{startedAt}', '"2026-10-14T10:30:00.000Z"'), imported_at = '2026-10-14T10:30:00Z'
    where league_id = ${l.id} and kind = ${TRADE_SUMMARY_KIND}`);
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T11:00:00.000Z"), summary: summary("a") }), "saved");
  assert.equal((await loadTradeSummary(db, l.id))?.meta.startedAt, "2026-10-14T11:00:00.000Z");
});

test("loadTradeSummaryStartedAt: the meta row's stamp as stored, even under an older TRADE_SUMMARY_VERSION", async () => {
  const l = await league();
  assert.equal(await loadTradeSummaryStartedAt(db, l.id), null, "no meta row");
  await saveTradeSummary(db, l.id, { meta: { ...meta("2026-10-14T10:00:00.000Z"), v: TRADE_SUMMARY_VERSION - 1 }, summary: summary("old") });
  assert.equal(await loadTradeSummaryMeta(db, l.id), null, "unreadable as a meta");
  assert.equal(await loadTradeSummaryStartedAt(db, l.id), "2026-10-14T10:00:00.000Z");
});

test("a build that started earlier never overwrites a newer one", async () => {
  const l = await league();
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("newer") }), "saved");
  _resetTradeSummaryStore(); // another process: nothing remembered
  assert.equal(await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T09:00:00.000Z", { trades: 1 }), summary: summary("older") }), "older");
  const got = await loadTradeSummary<any>(db, l.id);
  assert.equal(got?.meta.startedAt, "2026-10-14T10:00:00.000Z");
  assert.deepEqual(got?.summary, summary("newer"));
});

test("a payload from another build than the meta is never loaded", async () => {
  const l = await league();
  await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") });
  await db.execute(sql`update hosted_season_history set data = jsonb_set(data, '{startedAt}', '"2026-10-14T08:00:00.000Z"') where league_id = ${l.id} and kind = ${TRADE_SUMMARY_KIND} and season = 0`);
  assert.equal(await loadTradeSummary(db, l.id), null);
  assert.ok(await loadTradeSummaryMeta(db, l.id), "the meta alone still reads");
});

test("loadTradeSummaryMeta reads the meta row only, never the payload", async () => {
  const l = await league();
  await saveTradeSummary(db, l.id, { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") });
  await loadTradeSummaryMeta(db, l.id); // the table probe, cached
  const n = countQueries(client);
  n.log = [];
  assert.ok(await loadTradeSummaryMeta(db, l.id));
  const reads = n.log.filter((s) => s.includes("hosted_season_history"));
  assert.equal(reads.length, 1);
  assert.match(reads[0], /season = \$\d+/);
  assert.doesNotMatch(reads[0], /season in/);
  assert.equal(n.rows, 1, "one row of two");
});

test("without the table: null, off and no candidates", async () => {
  resetSchemaProbe();
  const none: any = { execute: async () => ({ rows: [{ t: null }] }) };
  assert.equal(await loadTradeSummaryMeta(none, "x"), null);
  assert.equal(await loadTradeSummaryStartedAt(none, "x"), null);
  assert.equal(await loadTradeSummary(none, "x"), null);
  assert.equal(await saveTradeSummary(none, "x", { meta: meta("2026-10-14T10:00:00.000Z"), summary: summary("a") }), "off");
  assert.deepEqual(await warmCandidates(none, { nowIso: "2026-10-14T12:00:00.000Z", repriceOpen: true, limit: 10 }), []);
  resetSchemaProbe();
});

test("warmCandidates: the due leagues, most urgent reason first, then the oldest build", async () => {
  ({ db, client } = await createTestDb()); // a database of its own: the query is global
  resetSchemaProbe();
  const NOW = "2026-10-14T12:00:00.000Z";
  const T0 = "2026-10-10T00:00:00.000Z";
  const OLD = "2026-10-01T00:00:00.000Z";
  const NEWER = "2026-10-12T00:00:00.000Z";
  const withMeta = async (m: TradeSummaryMeta, opts: Parameters<typeof league>[0] = {}) => {
    const l = await league(opts);
    await historyRow(l.id, "transactions", 2025, OLD);
    await saveTradeSummary(db, l.id, { meta: m, summary: summary(l.id) });
    return l.id as string;
  };
  const ids: Record<string, string> = {};
  ids.import = await withMeta(meta(T0));
  await historyRow(ids.import, "transactions", 2026, NEWER);
  ids.importOlderBuild = await withMeta(meta("2026-10-09T00:00:00.000Z"));
  await historyRow(ids.importOlderBuild, "draft", 2026, NEWER);
  ids.pickFix = await withMeta(meta(T0));
  await historyRow(ids.pickFix, PICK_FIX_KIND, PICK_FIX_SEASON, NEWER);
  ids.rollover = await withMeta(meta(T0), { seasonYear: 2027 });
  ids.version = await withMeta(meta(T0, { inputs: { code: "0.0.0.0.0" } }));
  ids.reprice = await withMeta(meta(T0, { repriceAt: "2026-10-13T00:00:00.000Z" }));
  // Never due:
  await withMeta(meta(T0, { trades: 0, inputs: { code: "0.0.0.0.0" } }));
  await withMeta(meta(T0, { trades: 0, repriceAt: "2026-10-13T00:00:00.000Z" }));
  await withMeta(meta(T0, { repriceAt: "2026-10-15T00:00:00.000Z" })); // up to date, reprice not due yet
  await withMeta(meta(T0)); // up to date
  const valuesOnly = await withMeta(meta(T0));
  await historyRow(valuesOnly, "trade_values", 2026, NEWER);
  const teamLogOnly = await withMeta(meta(T0));
  await historyRow(teamLogOnly, "trade_teamlog", 0, NEWER);
  for (const opts of [{ visibility: "sample" }, { settings: { yahooImport: { status: "running" } } }, { settings: { fantraxImport: { status: "running" } } }]) {
    const id = await withMeta(meta(T0), opts);
    await historyRow(id, "transactions", 2026, NEWER);
  }
  // No stored summary yet: only a fresh import makes it a candidate.
  const fresh = await league();
  await historyRow(fresh.id, "transactions", 2026, "2026-10-13T00:00:00.000Z");
  await historyRow(fresh.id, "transactions", 2025, "2026-10-13T00:00:00.000Z");
  ids.fresh = fresh.id;
  const stale = await league();
  await historyRow(stale.id, "transactions", 2026, "2026-10-06T00:00:00.000Z");
  const freshSample = await league({ visibility: "sample" });
  await historyRow(freshSample.id, "transactions", 2026, "2026-10-13T00:00:00.000Z");

  const got = await warmCandidates(db, { nowIso: NOW, repriceOpen: true, limit: 50 });
  assert.deepEqual(got.map((c) => [c.leagueId, c.reason]), [
    [ids.fresh, "import"],
    [ids.importOlderBuild, "import"],
    [ids.import, "import"],
    [ids.pickFix, "pick_fix"],
    [ids.rollover, "rollover"],
    [ids.version, "version"],
    [ids.reprice, "reprice"],
  ]);
  assert.equal(got[0].metaStartedAt, null);
  assert.equal(got[1].metaStartedAt, "2026-10-09T00:00:00.000Z");

  const closed = await warmCandidates(db, { nowIso: NOW, repriceOpen: false, limit: 50 });
  assert.deepEqual(closed.map((c) => c.leagueId), [ids.fresh, ids.importOlderBuild, ids.import, ids.pickFix, ids.rollover, ids.version], "no reprice before the window opens");
  assert.deepEqual((await warmCandidates(db, { nowIso: NOW, repriceOpen: true, limit: 2 })).map((c) => c.leagueId), [ids.fresh, ids.importOlderBuild]);
  assert.deepEqual((await warmCandidates(db, { nowIso: NOW, repriceOpen: true, limit: 50, exclude: [ids.fresh, ids.import] })).map((c) => c.leagueId),
    [ids.importOlderBuild, ids.pickFix, ids.rollover, ids.version, ids.reprice], "excluded leagues are left out, with a stored summary or without");
});

test("loadWarmLeague: the Drizzle row, or null for a sample, an importing or a missing league", async () => {
  const l = await league({ seasonYear: 2026 });
  const got = await loadWarmLeague(db, l.id);
  assert.equal(got?.id, l.id);
  assert.equal(got?.seasonYear, 2026, "camelCase, as the routes pass m.league");
  assert.equal(await loadWarmLeague(db, (await league({ visibility: "sample" })).id), null);
  assert.equal(await loadWarmLeague(db, (await league({ settings: { yahooImport: { status: "running" } } })).id), null);
  assert.equal(await loadWarmLeague(db, (await league({ settings: { fantraxImport: { status: "running" } } })).id), null);
  assert.ok(await loadWarmLeague(db, (await league({ settings: { yahooImport: { status: "done" } } })).id));
  assert.equal(await loadWarmLeague(db, "00000000-0000-0000-0000-000000000000"), null);
});
