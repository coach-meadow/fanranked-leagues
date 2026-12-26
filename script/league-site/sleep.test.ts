/**
 * A league site whose server sleeps ends up exactly where one that never slept does. Two copies of one database live
 * through the same long weekend: a waiver run with drops, a review that ends, an offer that expires, two slow drafts and
 * a week's last day. On one the server ticks the whole time; the other is off from Friday to Monday and catches up.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDb, TestPg } from "../../server/hosted/testDb";
import { hostedDraftSelections, hostedDrafts, hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { hostedIngestLog } from "../../shared/models/hostedIngest";
import { hostedTrades, hostedTransactions } from "../../shared/models/hostedTransactions";

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** Fri Apr 9 2027, 8 AM Eastern, and Mon Apr 12, 11 AM. */
const DOWN = Date.UTC(2027, 3, 9, 12), UP = Date.UTC(2027, 3, 12, 15);

let current: any;
/**
 * pglite has one connection, so a read made on the side while a transaction is open (a trade's player values) would wait
 * for it forever. It fails at once, as in the other hosted tests, where no such database is reachable.
 */
const inTx = new AsyncLocalStorage<boolean>();
function marked(db: any): any {
  const transaction = db.transaction.bind(db);
  db.transaction = (fn: any, opts?: any) => transaction((tx: any) => inTx.run(true, () => fn(tx)), opts);
  return db;
}
const dbNow: any = new Proxy({}, { get: (_t, key) => { if (inTx.getStore()) throw new Error("no side reads in this test"); const v = current[key]; return typeof v === "function" ? v.bind(current) : v; } });
mock.module("../../server/db.ts", { namedExports: { db: dbNow, pool: {}, pingDb: async () => ({ ok: true, ms: 0 }), poolStats: () => ({}), warmPool: async () => {}, shrinkPoolForShutdown: () => {}, endPool: async () => {} } });
// The jobs are run by the test's clock, never the machine's.
mock.module("node-cron", { defaultExport: { validate: () => true, schedule: () => ({ stop() {}, destroy() {}, on() {} }) } });
globalThis.fetch = async () => { throw new Error("no network in this test"); };
mock.timers.enable({ apis: ["Date"], now: DOWN });

const { LEAGUE_JOB_MODULES } = await import("../../server/jobs/leagueJobs");
const { listJobSpecs, registerJobModules, runJobNow, stopAllJobs } = await import("../../server/jobs/registry");
const { nextFire } = await import("../../server/jobs/cronMath");
const { startDraft } = await import("../../server/hosted/draftEngine");
const { tickExpiredDrafts, tickScheduledStarts } = await import("../../server/hosted/clockWorker");
const { sweepDaySnapshots } = await import("../../server/hosted/dayLineups");
const { runFunTick } = await import("../../server/hosted/fun/funWorker");
const { appendStatEvents } = await import("../../server/hosted/scoring/ledger");
const { acceptTrade, proposeTrade, submitWaiverClaim } = await import("../../server/hosted/transactionEngine");
const { catchUp } = await import("../../league-site/server/sleep/catchUp");
const { clockWork, EVERY_DAY_JOBS, LATEST_ONLY_JOBS, nextDue, rowsOf } = await import("../../league-site/server/sleep/due");
await registerJobModules(LEAGUE_JOB_MODULES);

const POOL = Array.from({ length: 60 }, (_, i) => `d${i + 1}`);
const rankedPool = async () => POOL;
const lookup = async (ids: string[]) => new Map(ids.map((id) => [id, { positions: ["OF"], name: id }])) as any;
const fun: any = { lookup, lineups: async () => null, board: async () => [] };
/** One reads the salary cap tables, which a hosted test database does not build, and one reads the MLB feed. */
const NOT_HERE = ["keeper-lock-reminder", "hosted-backfill-actives"];
const cronOf = (job: string) => listJobSpecs().filter((s) => !NOT_HERE.includes(s.name)).find((s) => s.name === job)?.cron ?? null;
const works = () => clockWork({
  db: dbNow, rankedPool, lookup, fun, cronOf,
  runJob: async (job, at) => { const r = await runJobNow(job, "catchup", at); if (r.status !== "ok") throw new Error(`${job}: ${JSON.stringify(r)}`); },
});

/** The weekend's box scores: every night adds a day. */
const PLAYERS = ["a1", "a2", "b1", "b2", "c1", "c2", "e1", "e2", "x1", "x2"];
const DAYS = ["2027-04-05", "2027-04-06", "2027-04-07", "2027-04-08", "2027-04-09", "2027-04-10", "2027-04-11"];
async function gamesPlayed(day: string): Promise<void> {
  const n = DAYS.indexOf(day);
  await current.insert(hostedDaySchedule).values({ gamePk: 500 + n, gameDate: day, homeTeamId: 1, awayTeamId: 2, status: "Final", startUtc: new Date(`${day}T23:05:00Z`) } as any);
  await appendStatEvents(current, PLAYERS.map((playerId, i) => ({ sourceEventKey: `${500 + n}:${playerId}:HR`, gameDate: day, gamePk: 500 + n, playerId, stat: "HR", value: (i * 3 + n) % 4 })));
  // The box-score sync's next run over the day, after the mirror saw the game final: week scoring waits for it (TM-04).
  const read = new Date(Date.now() + MINUTE);
  await current.insert(hostedIngestLog).values({ gameDate: day, source: "statsapi", firstSyncedAt: read, lastSyncedAt: read });
}

async function seed(): Promise<void> {
  const db = current;  await db.execute(sql.raw(`insert into players (id, name, team, positions) values ${[...PLAYERS, ...POOL].map((p) => `('${p}','${p}','NYY','{OF}')`).join(",")}`));
  const league = async (name: string, state: string, teams: number, settings: object) => {
    const [l] = await db.insert(hostedLeagues).values({ name, kind: "dynasty", commissionerUserId: "u1", teamCount: teams, seasonYear: 2027, inviteCode: `sleep-${name}`, state, settings }).returning();
    const f = await db.insert(hostedFranchises).values(Array.from({ length: teams }, (_, i) => ({ leagueId: l.id, name: `${name} ${i + 1}`, userId: `u${i + 1}`, claimToken: `${name}-${i}`, draftPosition: i + 1 }))).returning();
    return { l, f };
  };
  const { l, f: [A, B, C, E] } = await league("Season", "in_season", 4, {
    scoring: { format: "h2h_points", weights: { HR: 4 } }, roster: { slots: { OF: 2, BN: 3 } }, faab: { budget: 100 },
    waivers: { mode: "faab" }, trades: { review: "commissioner", reviewHours: 48 },
  });
  const held = (f: any, ids: string[]) => ids.map((playerId, i) => ({ leagueId: l.id, franchiseId: f.id, playerId, slot: i < 2 ? "OF" : "bench", acquiredVia: "draft" }));
  await db.insert(hostedRosters).values([...held(A, ["a1", "a2"]), ...held(B, ["b1", "b2"]), ...held(C, ["c1", "c2"]), ...held(E, ["e1", "e2"])]);
  const week = (n: number, startsOn: string, endsOn: string) => [[A, B], [C, E]].map(([a, b]) => ({ leagueId: l.id, week: n, franchiseA: a.id, franchiseB: b.id, startsOn, endsOn, status: "scheduled" }));
  await db.insert(hostedMatchups).values([...week(1, "2027-04-05", "2027-04-11"), ...week(2, "2027-04-12", "2027-04-18")]);
  for (const day of DAYS.slice(0, 4)) await gamesPlayed(day);

    const claim = (f: any, playerId: string, dropPlayerId: string, bid: number, at: number) => submitWaiverClaim(db, { leagueId: l.id, franchiseId: f.id, playerId, dropPlayerId, bid, processAfterMs: at });
  await claim(A, "x1", "a2", 5, DOWN + 20 * HOUR);
  await claim(B, "x1", "b2", 7, DOWN + 20 * HOUR);
  await claim(A, "x2", "a1", 90, DOWN + 50 * HOUR);
    const accepted = await proposeTrade(db, { leagueId: l.id, proposerFranchiseId: C.id, nowMs: DOWN, assets: [{ kind: "player", playerId: "c1", from: C.id, to: E.id }, { kind: "player", playerId: "e1", from: E.id, to: C.id }] as any });
    await acceptTrade(db, accepted.id, E.id, DOWN);
  await proposeTrade(db, { leagueId: l.id, proposerFranchiseId: E.id, nowMs: DOWN, expiresAtMs: DOWN + 30 * HOUR, assets: [{ kind: "player", playerId: "e2", from: E.id, to: B.id }, { kind: "player", playerId: "b1", from: B.id, to: E.id }] as any });

    for (const [name, clock, startsAt] of [["Running", 4 * 3600, null], ["Scheduled", 2 * 3600, DOWN + 26 * HOUR + 7 * MINUTE], ["Live", 60, DOWN + 5 * HOUR]] as const) {
    const { l: dl, f } = await league(name, "predraft", 3, {});
    const [draft] = await db.insert(hostedDrafts).values({
      leagueId: dl.id, rounds: 4, pickClockSeconds: clock, mode: clock > 900 ? "slow" : "live", draftOrder: f.map((x: any) => x.id), poolFilter: { kind: "universe" },
      ...(startsAt ? { status: "scheduled", scheduledAt: new Date(startsAt) } : {}),
    }).returning();
        if (!startsAt) await startDraft(db, draft.id, DOWN);
  }
}

const setClock = (ms: number) => mock.timers.setTime(ms);

/** The database's own now() follows the test's clock, as a real one would have on a server that was up. */
async function databaseClock(client: TestPg): Promise<(ms: number) => Promise<unknown>> {
  await client.exec(`create function public.sim_now() returns timestamptz language sql volatile as $$ select current_setting('sim.now')::timestamptz $$`);
  const { rows } = await client.query<{ t: string; c: string }>(`select table_name t, column_name c from information_schema.columns where table_schema = 'public' and column_default = 'now()'`);
  await client.exec(rows.map((r) => `alter table "${r.t}" alter column "${r.c}" set default public.sim_now();`).join("\n"));
  const set = (ms: number) => client.query(`select set_config('sim.now', $1, false)`, [new Date(ms).toISOString()]);
  await set(Date.now());
  return set;
}

const SLOW = sql`select id, status, coalesce(current_pick_deadline, scheduled_at) as at from hosted_drafts where mode = 'slow' and status in ('active', 'scheduled')`;

/** A server that is up the whole time: the draft clock right after each deadline, seats and picks every five minutes, each job at its cron. */
async function neverSleeps(setDb: (ms: number) => Promise<unknown>): Promise<void> {
  const jobs = ["hosted-waivers", "hosted-trades", "hosted-blind-auction", "hosted-contract-years", ...EVERY_DAY_JOBS, ...LATEST_ONLY_JOBS].filter((job) => !NOT_HERE.includes(job));
  const failed: string[] = [];
  const at = async (ms: number) => { setClock(ms); await setDb(ms); };
  for (let t = DOWN + MINUTE; t <= UP; t += MINUTE) {
    for (let last = ""; ;) {
      const due = rowsOf(await current.execute(SLOW)).filter((d) => new Date(d.at as string).getTime() < t).sort((a, b) => +new Date(a.at as string) - +new Date(b.at as string))[0];
      if (!due) break;
      assert.notEqual(`${due.id} ${due.status} ${due.at}`, last, "a due draft moves on");
      last = `${due.id} ${due.status} ${due.at}`;
      const now = new Date(due.at as string).getTime() + 1;
      await at(now);
      if (due.status === "scheduled") await tickScheduledStarts(current, now, undefined, 1, String(due.id));
      else await tickExpiredDrafts(current, rankedPool, now, lookup, 1, String(due.id));
    }
    await at(t);
    const night = DAYS.find((d) => Date.parse(`${d}T00:00:00Z`) + 29 * HOUR === t); // 1 AM Eastern, the night's last game over
    if (night && DAYS.indexOf(night) >= 4) await gamesPlayed(night);
    if (t % (5 * MINUTE) === 0) { await sweepDaySnapshots(current, t); await runFunTick(current, fun, t, { refreshSchedule: false }); }
    for (const job of jobs) if (nextFire(cronOf(job)!, t) === t) { const r = await runJobNow(job, "schedule", t); if (r.status !== "ok") failed.push(`${job}: ${JSON.stringify(r)}`); }
  }
  assert.deepEqual(failed, []);
}

const ISO = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?(Z|\+00(:00)?)?/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * Every hosted table's rows as text, in a fixed order. New ids differ by chance and read as "new"; times are to the
 * minute. Left out: the live draft, compared on its own; feeds; the nightly backups, of which the sleeper takes one; when
 * a day's seats were last looked at; and reminders, which are for a moment ahead and not sent once it has passed.
 */
const LEFT_OUT = ["hosted_scoring_events", "hosted_ingest_log", "hosted_day_schedule", "hosted_league_backups"];
const REMINDER = /"type": "(draft_reminder|trade_expiring|trade_review_closing|clock_warning)"/;
async function contents(client: TestPg, known: ReadonlySet<string>, liveDraft: string): Promise<Record<string, string[]>> {
  const { rows } = await client.query<{ t: string }>(`select table_name t from information_schema.tables where table_schema = 'public' and table_name like 'hosted\\_%' order by 1`);
  const out: Record<string, string[]> = {};
  for (const { t } of rows) {
    if (LEFT_OUT.includes(t)) continue;
    const all = (await client.query<{ j: string }>(`select (to_jsonb(x)${t === "hosted_lineups" ? " - 'updated_at'" : ""})::text j from "${t}" x`)).rows.map((r) => r.j)
      .filter((j) => !j.includes(liveDraft) && !(t === "hosted_notifications" && REMINDER.test(j)));
    out[t] = all.map((j) => j.replace(UUID, (id) => (known.has(id) ? id : "new")).replace(ISO, (d) => new Date(d.replace(" ", "T")).toISOString().slice(0, 16))).sort();
  }
  return out;
}

const tableIds = async (client: TestPg): Promise<Set<string>> => {
  const { rows } = await client.query<{ t: string }>(`select table_name t from information_schema.tables where table_schema = 'public' and table_name like 'hosted\\_%'`);
  const ids = new Set<string>();
  for (const { t } of rows) for (const r of (await client.query<{ j: string }>(`select to_jsonb(x)::text j from "${t}" x`)).rows) for (const id of r.j.match(UUID) ?? []) ids.add(id);
  return ids;
};

test("a server asleep from Friday to Monday ends up where one that never slept does", async (t) => {
  const seeded = await createTestDb();
  current = marked(seeded.db);
  await seed();
    const copy = async () => { const client = new TestPg({ loadDataDir: await seeded.client.dumpDataDir("none") }); return { client, db: marked(drizzle(client)) as ReturnType<typeof drizzle> }; };
  const known = await tableIds(seeded.client);
  const awake = await copy(), asleep = await copy();
  // pglite keeps a timer of its own going, which would hold the test process open.
  t.after(async () => { stopAllJobs(); for (const c of [seeded.client, awake.client, asleep.client]) await c.close(); });
  const [live] = await seeded.db.select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId }).from(hostedDrafts).where(eq(hostedDrafts.mode, "live"));

  current = awake.db;
  await neverSleeps(await databaseClock(awake.client));

  setClock(UP);
  current = asleep.db;
  const input = { db: dbNow, lastUpMs: DOWN, lastOk: new Map<string, number>(), loadResults: async () => { for (const d of DAYS.slice(4)) await gamesPlayed(d); } };
  // The host restarts the server halfway through; the second start carries on from where the first had got to.
  let doneBefore = DOWN;
  let left = 12;
  const cutOff = async (ms: number) => { if (!left--) throw new Error("restarted"); doneBefore = ms; };
  await assert.rejects(catchUp({ ...input, works: works(), doneBefore: cutOff }), /restarted/);
  const steps = await catchUp({ ...input, works: works(), lastUpMs: doneBefore - 1, loadResults: async () => {}, doneBefore: async () => {} });
  assert.deepEqual(steps.filter((s) => s.error), []);
  assert.deepEqual(steps.map((s) => s.at), steps.map((s) => s.at).sort((a, b) => a - b), "played back in time order");

  const [want, got] = [await contents(awake.client, known, live.leagueId), await contents(asleep.client, known, live.leagueId)];
  for (const t of Object.keys(want)) assert.deepEqual(got[t], want[t], t);

  // What the weekend was meant to hold did happen.
  const status = async (table: any) => (await asleep.db.select({ s: table.status }).from(table)).map((r: any) => r.s).sort();
  assert.deepEqual(await status(hostedTrades), ["executed", "expired"]);
  assert.equal((await status(hostedTransactions)).includes("proposed"), false);
  assert.deepEqual((await asleep.db.select({ week: hostedMatchups.week, s: hostedMatchups.status }).from(hostedMatchups)).filter((m) => m.week === 1).map((m) => m.s), ["final", "final"]);
  assert.ok((await asleep.db.select().from(hostedDraftSelections)).length >= 24);

  // The live draft is left for the clock worker to start now, with its managers' full clocks.
  assert.equal((await asleep.db.select({ s: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.id, live.id)))[0].s, "scheduled");

  assert.deepEqual(await catchUp({ ...input, works: works(), lastUpMs: UP, doneBefore: async () => {} }), [], "nothing is owed any more");
  // A job that had failed since Thursday is tried again from there, and leaves the days that were played alone.
  const again = await catchUp({ ...input, works: works(), lastUpMs: UP, lastOk: new Map(EVERY_DAY_JOBS.map((job) => [job, DOWN])), loadResults: async () => {}, doneBefore: async () => {} });
  assert.equal(again.length, 16); // hosted-score-weeks runs at 06:30 and 10:30 UTC (TM-04), so its days count twice
  assert.deepEqual(await contents(asleep.client, known, live.leagueId), got, "running a day's jobs again changes nothing");

  const next = await nextDue(dbNow, works(), UP);
  assert.ok(next.at >= UP && next.at <= UP + 12 * HOUR);
});
