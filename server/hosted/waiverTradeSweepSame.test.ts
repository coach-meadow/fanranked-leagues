/**
 * The waiver job's trade sweep reads only leagues with an open offer or a parked trade (processAllTradeWindows). It
 * used to call processTradeWindows for every live league. This test keeps that old loop and runs it beside the job on
 * two copies of one seeded database: every row of every table must come out the same.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades, hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { proposeTrade, acceptTrade, voteOnTrade, submitWaiverClaim, processTradeWindows } from "./transactionEngine";
import { jobLeagues, type JobScope } from "./jobScope";
import { runDueWaivers } from "./waiverEngine";
import { nextTradeRunAt } from "./testTrades";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";

const H = 3_600_000;
const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const RUN = NOW + 24 * H; // a 24-hour review window opened at NOW ends exactly here

/** runDueWaivers as it was: the claims part (the new sweep's league read answers "none"), then every live league. */
async function oldRunDueWaivers(d: any, nowMs: number, scope: JobScope = {}) {
  const claimsOnly = new Proxy(d, { get: (t, k) => (k === "selectDistinct" ? () => ({ from: () => ({ where: async () => [] }) }) : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
  const out = await runDueWaivers(claimsOnly, nowMs, scope);
  const setupWithRosters = sql`${hostedLeagues.state} = 'setup' and exists (select 1 from hosted_rosters r where r.league_id = ${hostedLeagues.id})`;
  const live: { id: string }[] = await d.select({ id: hostedLeagues.id }).from(hostedLeagues).where(and(
    or(inArray(hostedLeagues.state, ["predraft", "in_season", "offseason"]), setupWithRosters),
    ne(hostedLeagues.visibility, "sample"), jobLeagues(scope)));
  for (const l of live) {
    try { await processTradeWindows(d, l.id, nowMs); } catch { /* the next league still runs */ }
  }
  return out;
}

let n = 0;
type Seeded = { id: string; teams: string[]; p: (i: number) => string };
/** Four teams with one player each (p0..p3), and two free agents (p4, p5). */
async function league(d: any, client: any, settings: any = {}, row: any = {}): Promise<Seeded> {
  const k = ++n;
  const p = (i: number) => `s${k}p${i}`;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ${[0, 1, 2, 3, 4, 5].map((i) => `('${p(i)}','Player ${k} ${i}','NYY','{OF}')`).join(",")}`);
  const [l] = await d.insert(hostedLeagues).values({ name: `Same ${k}`, commissionerUserId: "commish", teamCount: 4, seasonYear: 2027, inviteCode: `same-${k}`, state: "in_season",
    settings: { faab: { budget: 100 }, trades: { review: "window", windowHours: 24 }, waivers: { mode: "continual", postDropDays: 2 }, ...settings }, ...row }).returning();
  const teams: string[] = [];
  for (let i = 0; i < 4; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: l.id, name: `S${k}T${i}`, userId: `u${i}`, claimToken: `same-${k}-${i}`, draftPosition: i + 1 }).returning();
    teams.push(f.id);
    await d.insert(hostedRosters).values({ leagueId: l.id, franchiseId: f.id, playerId: p(i), slot: "bench", acquiredVia: "draft" });
  }
  return { id: l.id, teams, p };
}
const offer = (d: any, l: Seeded, a = 0, b = 1) => proposeTrade(d, { leagueId: l.id, proposerFranchiseId: l.teams[a], nowMs: NOW, assets: [
  { kind: "player", playerId: l.p(a), from: l.teams[a], to: l.teams[b] }, { kind: "player", playerId: l.p(b), from: l.teams[b], to: l.teams[a] }] as any });
async function accepted(d: any, l: Seeded, at = NOW, a = 0, b = 1): Promise<string> {
  const t = await offer(d, l, a, b);
  await acceptTrade(d, t.id, l.teams[b], at);
  return t.id;
}
const claim = (d: any, l: Seeded, team: number, player: number, drop?: number) =>
  submitWaiverClaim(d, { leagueId: l.id, franchiseId: l.teams[team], playerId: l.p(player), bid: 0, ...(drop == null ? {} : { dropPlayerId: l.p(drop) }), processAfterMs: NOW + H });

/** Every row of every table, with ids made during the run and the machine's own clock taken out. */
async function dump(client: any, seededIds: Set<string>): Promise<Record<string, string[]>> {
  const { rows: tables } = await client.query(`select tablename t from pg_tables where schemaname = 'public' order by 1`);
  const out: Record<string, string[]> = {};
  const clean = (v: string) => v
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => (seededIds.has(id) ? id : "<new>"))
    .replace(/20\d\d-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)/g, (at) => (Math.abs(Date.parse(at) - Date.now()) < H ? "<clock>" : at));
  for (const { t } of tables) out[t] = (await client.query(`select row_to_json(x)::text j from "${t}" x`)).rows.map((r: any) => clean(r.j)).sort();
  return out;
}

type Ctx = { d: any; client: any };
type Hook = (client: any) => void;
/** Seed once, restore twice, run old on one copy and new on the other, compare everything. Returns the new copy to look at. */
async function same(seed: (c: Ctx) => Promise<void>, opts: { at?: number[]; hook?: Hook; scope?: () => JobScope; between?: (d: any, run: number) => Promise<void> } = {}): Promise<Ctx & { before: Record<string, string[]> }> {
  resetSchemaProbe();
  const first = await createTestDb();
  await runWithClock(NOW, () => seed({ d: first.db, client: first.client }));
  const image = await first.client.dumpDataDir("none");
  const copy = async () => { const client = new PGlite({ loadDataDir: image }); return { client, d: drizzle(client) as any }; };
  const [was, is] = [await copy(), await copy()];
  const ids = new Set((JSON.stringify(await dumpRaw(first.client)).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []));
  const before = await dump(is.client, ids);
  await first.client.close();
  opts.hook?.(was.client); opts.hook?.(is.client);
  for (const [i, at] of (opts.at ?? [RUN]).entries()) {
    if (opts.between) { await opts.between(was.d, i); await opts.between(is.d, i); }
    const a = await runWithClock(at, () => oldRunDueWaivers(was.d, at, opts.scope?.()));
    const b = await runWithClock(at, () => runDueWaivers(is.d, at, opts.scope?.()));
    assert.deepEqual(b, a, "the same leagues and awards");
    assert.deepEqual(await dump(is.client, ids), await dump(was.client, ids), `every table the same after the run at ${new Date(at).toISOString()}`);
  }
  await was.client.close();
  return { ...is, before };
}
async function dumpRaw(client: any) {
  const { rows } = await client.query(`select tablename t from pg_tables where schemaname = 'public'`);
  return Promise.all(rows.map(async ({ t }: any) => (await client.query(`select row_to_json(x)::text j from "${t}" x`)).rows));
}
const status = async (d: any, id: string) => (await d.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0].status;
const holder = async (d: any, l: Seeded, i: number) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, l.id), eq(hostedRosters.playerId, l.p(i)))))[0]?.franchiseId ?? null;
const text = async (client: any, table: string, l: Seeded) => JSON.stringify((await client.query(`select * from ${table} where league_id = $1`, [l.id])).rows);

test("a trade and a claim due in the same run: claims are decided first, then the trade, as before", async () => {
  let both!: Seeded, clash!: Seeded, t1 = "", t2 = "";
  const { d, client } = await same(async ({ d }) => {
    const c = { exec: (q: string) => d.execute(sql.raw(q)) };
    both = await league(d, c, { trades: { review: "none" } });
    t1 = await accepted(d, both); // held to the day boundary
    await claim(d, both, 2, 4);
    // The claim drops the player the trade sends: the claim goes first, so the trade closes.
    clash = await league(d, c, { trades: { review: "none" } });
    t2 = await accepted(d, clash);
    await claim(d, clash, 0, 4, 0);
  }, { at: [nextTradeRunAt(NOW), nextTradeRunAt(NOW) + 24 * H] });
  assert.equal(await status(d, t1), "executed");
  assert.deepEqual([await holder(d, both, 0), await holder(d, both, 1), await holder(d, both, 4)], [both.teams[1], both.teams[0], both.teams[2]]);
  assert.equal(await holder(d, clash, 4), clash.teams[0], "the claim won");
  assert.equal(await status(d, t2), "closed", "the deal it broke closed");
  await client.close();
});

test("one run with a trade and claims both due at its own instant", async () => {
  let l!: Seeded, t = "";
  const { d, client } = await same(async ({ d }) => {
    l = await league(d, { exec: (q: string) => d.execute(sql.raw(q)) }, { trades: { review: "none" } });
    t = await accepted(d, l);
    await claim(d, l, 2, 4); await claim(d, l, 3, 5, 3);
  }, { at: [nextTradeRunAt(NOW)] });
  assert.equal(await status(d, t), "executed");
  assert.deepEqual([await holder(d, l, 4), await holder(d, l, 5), await holder(d, l, 3)], [l.teams[2], l.teams[3], null]);
  assert.match(await text(client, "hosted_notifications", l), /trade_executed/);
  await client.close();
});

test("every way a trade leaves the sweep, and the leagues it must not touch", async () => {
  const L: Record<string, Seeded> = {}, T: Record<string, string> = {};
  const { d, client } = await same(async ({ d }) => {
    const c = { exec: (q: string) => d.execute(sql.raw(q)) };
    const add = async (k: string, settings: any = {}, at = NOW) => { L[k] = await league(d, c, settings); T[k] = await accepted(d, L[k], at); return L[k]; };
    const row = (k: string, set: any) => d.update(hostedLeagues).set(set).where(eq(hostedLeagues.id, L[k].id));
    await add("window"); // ends exactly at the run
    await add("notYet", {}, NOW + 1); // one millisecond later
    await add("commissioner", { trades: { review: "commissioner", windowHours: 24 } });
    await add("vote", { trades: { review: "vote", votesToVeto: 2, windowHours: 24 } });
    await add("vetoed", { trades: { review: "vote", votesToVeto: 2, windowHours: 48 } });
    await voteOnTrade(d, T.vetoed, L.vetoed.teams[2], "veto", NOW + H);
    await row("vetoed", { settings: { trades: { review: "vote", votesToVeto: 1, windowHours: 48 } } }); // the threshold came down
    await add("blocked"); // his player left every roster: blocked, everyone told
    await d.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, L.blocked.id), eq(hostedRosters.playerId, L.blocked.p(0))));
    await add("predraft"); await row("predraft", { state: "predraft" });
    await add("offseason"); await row("offseason", { state: "offseason" });
    await add("setupFull"); await row("setupFull", { state: "setup" });
    await add("setupEmpty"); await row("setupEmpty", { state: "setup" }); await d.delete(hostedRosters).where(eq(hostedRosters.leagueId, L.setupEmpty.id));
    await add("drafting"); await row("drafting", { state: "drafting" });
    await add("sample"); await row("sample", { visibility: "sample" });
    await add("demo"); await row("demo", { settings: { trades: { review: "window", windowHours: 24 }, demo: { today: "2026-05-01" } } });
    await add("football"); await row("football", { kind: "fb_playoff_draft" });
    L.moved = await league(d, c); T.moved = (await offer(d, L.moved)).id; // an open offer whose player is gone
    await d.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, L.moved.id), eq(hostedRosters.playerId, L.moved.p(0))));
    L.deadline = await league(d, c); T.deadline = (await offer(d, L.deadline)).id; // an open offer, trades now closed
    await row("deadline", { settings: { season: { manual: { mode: "offseason", setOn: "2027-05-10", seasonYear: 2027, by: "commish" }, offseasonTrades: false } } });
    L.quiet = await league(d, c); // nothing open
    L.finished = await league(d, c); T.finished = (await offer(d, L.finished)).id;
    await d.update(hostedTrades).set({ status: "withdrawn" }).where(eq(hostedTrades.id, T.finished));
  }, { at: [RUN, RUN + 15 * 60_000, nextTradeRunAt(RUN), nextTradeRunAt(RUN) + 72 * H, nextTradeRunAt(RUN) + 96 * H] });
  const got: Record<string, string> = {};
  for (const k of Object.keys(T)) got[k] = await status(d, T[k]);
  assert.deepEqual(got, {
    window: "executed", notYet: "executed", commissioner: "executed", vote: "executed", vetoed: "vetoed", blocked: "expired",
    predraft: "executed", offseason: "executed", setupFull: "executed", football: "executed",
    setupEmpty: "accepted", drafting: "accepted", sample: "accepted", demo: "accepted",
    moved: "closed", deadline: "expired", finished: "withdrawn",
  });
  await client.close();
});

test("the demo advance: scoped to one league, only that league moves", async () => {
  let demo!: Seeded, real!: Seeded, td = "", tr = "";
  const { d, client } = await same(async ({ d }) => {
    const c = { exec: (q: string) => d.execute(sql.raw(q)) };
    demo = await league(d, c); td = await accepted(d, demo); await claim(d, demo, 2, 4);
    real = await league(d, c); tr = await accepted(d, real); await claim(d, real, 2, 4);
    await d.update(hostedLeagues).set({ settings: sql`${hostedLeagues.settings} || '{"demo":{"today":"2027-05-10"}}'::jsonb` }).where(eq(hostedLeagues.id, demo.id));
  }, { at: [RUN, nextTradeRunAt(RUN)], scope: () => ({ leagueId: demo.id }) });
  assert.deepEqual([await status(d, td), await status(d, tr)], ["executed", "accepted"]);
  assert.deepEqual([await holder(d, demo, 4), await holder(d, real, 4)], [demo.teams[2], null]);
  await client.close();
});

test("one league's failure, in its claims or its trades, does not stop the others", async () => {
  const L: Seeded[] = [], T: string[] = [];
  let badTrades = "", badClaims = "", threw = 0;
  const { d, client } = await same(async ({ d }) => {
    const c = { exec: (q: string) => d.execute(sql.raw(q)) };
    for (let i = 0; i < 5; i++) { L.push(await league(d, c, { trades: { review: "none" } })); T.push(await accepted(d, L[i])); await claim(d, L[i], 2, 4); }
    badTrades = L[1].id; badClaims = L[3].id;
  }, { at: [nextTradeRunAt(NOW)], hook: (client) => {
    const query = client.query.bind(client);
    client.query = async (q: string, params: any[], ...rest: any[]) => {
      // The sweep's own read of this league's accepted trades, outside its per-trade catch.
      if (/^select .* from "hosted_trades"/.test(q) && params?.includes(badTrades) && params.includes("accepted")) { threw++; throw new Error("database gone for this league"); }
      if (/from "hosted_drafts"/.test(q) && params?.includes(badClaims)) { threw++; throw new Error("no draft order"); }
      return query(q, params, ...rest);
    };
  } });
  assert.ok(threw >= 4, "both failures happened on both sides");
  const at: string[] = [];
  for (const t of T) at.push((await client.query(`select status from hosted_trades where id = '${t}'::uuid`)).rows[0].status as string);
  assert.deepEqual(at, ["executed", "accepted", "executed", "executed", "executed"]);
  const claims = await d.select().from(hostedWaiverClaims);
  assert.deepEqual(L.map((l) => claims.find((c: any) => c.leagueId === l.id).status), ["won", "won", "won", "pending", "won"]);
  await client.close();
});

test("a trade that becomes due while the claims run is still moved by that run", async () => {
  let l!: Seeded, other!: Seeded, t = "", fired = 0;
  const { d, client } = await same(async ({ d }) => {
    const c = { exec: (q: string) => d.execute(sql.raw(q)) };
    other = await league(d, c); await claim(d, other, 2, 4);
    // The league has no open trade when the job starts; its only one turns accepted, and due, after the claims are read.
    l = await league(d, c, { trades: { review: "none" } }); t = await accepted(d, l);
    await d.update(hostedTrades).set({ status: "draft" }).where(eq(hostedTrades.id, t));
  }, { at: [nextTradeRunAt(NOW)], hook: (client) => {
    const query = client.query.bind(client);
    let done = false;
    client.query = async (q: string, ...rest: any[]) => {
      const r = await query(q, ...rest);
      if (!done && /from "hosted_waiver_claims".*group by/.test(q)) { done = true; fired++; await query(`update hosted_trades set status = 'accepted' where id = '${t}'::uuid`); }
      return r;
    };
  } });
  assert.equal(fired, 2);
  assert.equal(await status(d, t), "executed");
  assert.equal(await holder(d, other, 4), other.teams[2]);
  await client.close();
});

test("leagues with nothing open cost the sweep nothing", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  let q = 0;
  const query = client.query.bind(client);
  const counted = async () => { q = 0; await runWithClock(RUN, () => runDueWaivers(d, RUN)); return q; };
  (client as any).query = (...a: any[]) => { q++; return (query as any)(...a); };
  for (let i = 0; i < 2; i++) await league(d, client);
  const two = await counted();
  for (let i = 0; i < 6; i++) await league(d, client);
  assert.equal(await counted(), two, "the same reads for eight leagues as for two");
  await client.close();
});

/** The same numbers every time for one seed (mulberry32). */
const dice = (seed: number) => () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const STATES = ["in_season", "in_season", "in_season", "predraft", "offseason", "setup", "drafting", "complete"];
const STATUSES = ["offered", "accepted", "executed", "declined", "countered", "withdrawn", "vetoed", "expired", "closed", "reversed", "draft"];

test("random leagues, trades and claims: the same after every run, and a league with nothing open is never written to", async (t) => {
  const met: Record<string, number> = {};
  const count = (k: string) => { met[k] = (met[k] ?? 0) + 1; };
  // SWEEP_SEEDS=20 for a wider search; each seed is 24 leagues and four runs.
  for (let seed = 3; seed < 3 + Number(process.env.SWEEP_SEEDS ?? 2); seed++) {
    const r = dice(seed), pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
    const all: Seeded[] = [];
    // Between runs leagues move on as they do in life: a rollover, a draft starting or ending, trades closed, a pause.
    const moves = [1, 2, 3, 4].map(() => Array.from({ length: 6 }, () => (r() < 0.4 ? { i: Math.floor(r() * 24), state: "in_season", year: 0, closed: true } : { i: Math.floor(r() * 24), state: pick(STATES), year: r() < 0.4 ? 1 : 0, closed: false })));
    let broken = "";
    const { d, client, before } = await same(async ({ d }) => {
      const c = { exec: (q: string) => d.execute(sql.raw(q)) };
      for (let i = 0; i < 24; i++) {
        const l = await league(d, c, { trades: { review: pick(["none", "window", "commissioner", "vote", "vote"]), votesToVeto: 2, windowHours: pick([12, 24, 48]) }, waivers: { mode: pick(["continual", "daily", "weekly"]), postDropDays: 2 } });
        all.push(l);
        for (let k = Math.floor(r() * 4); k > 0; k--) {
          const a = Math.floor(r() * 4), b = (a + 1 + Math.floor(r() * 3)) % 4;
          try {
            const t = await offer(d, l, a, b); // trades of one league often want the same players
            if (r() < 0.7) await acceptTrade(d, t.id, l.teams[b], NOW - Math.floor(r() * 3) * 6 * H);
            if (r() < 0.6) await voteOnTrade(d, t.id, l.teams[[0, 1, 2, 3].find((x) => x !== a && x !== b)!], "veto", NOW + H);
            if (r() < 0.3) await d.update(hostedTrades).set({ status: pick(STATUSES) }).where(eq(hostedTrades.id, t.id));
          } catch { count("refused while seeding"); }
        }
        for (const p of [4, 5]) if (r() < 0.5) {
          const team = Math.floor(r() * 4);
          await submitWaiverClaim(d, { leagueId: l.id, franchiseId: l.teams[team], playerId: l.p(p), bid: Math.floor(r() * 5), ...(r() < 0.5 ? { dropPlayerId: l.p(team) } : {}), processAfterMs: pick([NOW + H, RUN, nextTradeRunAt(NOW)]) }).catch(() => count("refused while seeding"));
        }
        if (r() < 0.15) await d.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, l.id), eq(hostedRosters.playerId, l.p(Math.floor(r() * 4)))));
        if (r() < 0.6) await d.update(hostedLeagues).set({ settings: sql`jsonb_set(${hostedLeagues.settings}, '{trades,votesToVeto}', '1')` }).where(eq(hostedLeagues.id, l.id)); // one vote is now enough
        const state = pick(STATES);
        if (state === "setup" && r() < 0.5) await d.delete(hostedRosters).where(eq(hostedRosters.leagueId, l.id));
        await d.update(hostedLeagues).set({ state, visibility: r() < 0.1 ? "sample" : "private", ...(r() < 0.1 ? { kind: "fb_playoff_draft" } : {}) }).where(eq(hostedLeagues.id, l.id));
        if (r() < 0.1) await d.update(hostedLeagues).set({ settings: sql`${hostedLeagues.settings} || '{"demo":{"today":"2027-05-10"}}'::jsonb` }).where(eq(hostedLeagues.id, l.id));
      }
      const [open] = await d.select().from(hostedTrades).where(eq(hostedTrades.status, "accepted")).limit(1);
      broken = open.leagueId; // its trades cannot be read in any run
    }, {
      at: [nextTradeRunAt(NOW), RUN, nextTradeRunAt(RUN), nextTradeRunAt(RUN) + 24 * H],
      hook: (client) => {
        const query = client.query.bind(client);
        client.query = async (q: string, params: any[], ...rest: any[]) => {
          if (/^select .* from "hosted_trades"/.test(q) && params?.includes(broken) && params.includes("accepted")) { count("league that errors"); throw new Error("database gone for this league"); }
          return query(q, params, ...rest);
        };
      },
      between: async (d, run) => {
        if (run > 0) for (const m of moves[run]) await d.update(hostedLeagues).set({ state: m.state, seasonYear: 2027 + m.year,
          ...(m.closed ? { settings: sql`${hostedLeagues.settings} || '{"season":{"manual":{"mode":"offseason","setOn":"2027-05-10","seasonYear":2027,"by":"commish"},"offseasonTrades":false}}'::jsonb` } : {}) }).where(eq(hostedLeagues.id, all[m.i].id));
      },
    });
    const was = new Map(before.hosted_trades.map((j) => { const t = JSON.parse(j); return [t.id, t.status]; }));
    for (const t of await d.select().from(hostedTrades)) count(`${was.get(t.id)} to ${t.status}`);
    // What the filter rests on: with no offered or accepted trade, a league's sweep writes nothing, whatever its state.
    broken = "";
    const writes: string[] = [];
    const query = client.query.bind(client);
    client.query = async (q: string, ...rest: any[]) => { if (/\b(insert|update|delete)\b/i.test(q)) writes.push(q); return query(q, ...rest); };
    const open = new Set((await d.select().from(hostedTrades).where(inArray(hostedTrades.status, ["offered", "accepted"]))).map((t: any) => t.leagueId));
    for (const l of all) if (!open.has(l.id)) { await runWithClock(RUN + 90 * 24 * H, () => processTradeWindows(d, l.id, RUN + 90 * 24 * H)); count("nothing open"); }
    assert.deepEqual(writes, []);
    await client.close();
  }
  for (const k of ["accepted to executed", "accepted to accepted", "accepted to vetoed", "accepted to closed", "offered to closed", "offered to expired", "offered to offered", "league that errors", "nothing open"]) assert.ok(met[k] > 0, `${k} happened: ${JSON.stringify(met)}`);
  t.diagnostic(JSON.stringify(met));
});
