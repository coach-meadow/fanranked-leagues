/** Waking a league site: the call the database makes, what the site answers, and what holds it up while it matters. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { createWaker, secretMatches } from "../../league-site/server/sleep/wake";
import { holdWrites } from "../../league-site/server/sleep/ready";
import { setUpWake } from "../../league-site/server/sleep/wakeInstall";
import { wakeSql } from "../../league-site/setup/wakeSql";

const SECRET = "s".repeat(40);
const MINUTE = 60_000;

/** A Supabase database's roles, with its scheduler and its HTTP calls written down in place of made. */
async function supabase(): Promise<TestPg> {
  const client = new TestPg();
  await client.exec(`
    create role anon; create role authenticated;
    create schema cron; create schema net;
    create table cron.jobs (name text primary key, schedule text, command text);
    create table cron.job_run_details (end_time timestamptz);
    create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
      insert into cron.jobs values ($1, $2, $3) on conflict (name) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;
    create table net.calls (url text, body jsonb, headers jsonb, timeout int);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 2000) returns bigint language sql as $$
      insert into net.calls values (url, body, headers, timeout_milliseconds); select 1::bigint $$;`);
  return client;
}
// pglite does not ship these two extensions; the stand-ins above take their place.
const setup = (url: string, secret = SECRET) => wakeSql(url, secret).replace(/^create extension.*$/gm, "");
const calls = async (c: TestPg) => (await c.query<{ url: string; headers: any }>("select url, headers from net.calls")).rows;

test("the database calls the site when something is due, and leaves it asleep until then", async () => {
  const c = await supabase();
  await c.exec(setup("https://league.example.com/"));
  const { rows: jobs } = await c.query<{ name: string; command: string }>("select name, command from cron.jobs order by name");
  assert.deepEqual(jobs.map((j) => j.name), ["league-site-wake", "league-site-wake-tidy"]);
  const minute = () => c.exec(jobs[0].command);

  await minute();
  assert.deepEqual(await calls(c), [{ url: "https://league.example.com/api/wake", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` } }]);
  await c.exec("update league_wake.state set next_at = now() + interval '3 hours'");
  await minute();
  assert.equal((await calls(c)).length, 1, "nothing due: the site may sleep");
  await c.exec("update league_wake.state set next_at = now() + interval '90 seconds'");
  await minute();
  assert.equal((await calls(c)).length, 2, "two minutes ahead, since waking takes one");
  await c.exec("update league_wake.state set next_at = now() + interval '9 days', called_at = now() - interval '13 hours'");
  await minute();
  assert.equal((await calls(c)).length, 3, "at least twice a day, so the database never looks idle");
  await c.exec(jobs[1].command);

  await c.exec(setup("https://moved.example.com", "t".repeat(40)));
  assert.deepEqual((await c.query("select site_url, secret from league_wake.state")).rows, [{ site_url: "https://moved.example.com", secret: "t".repeat(40) }], "a second run changes the address and the secret");
});

test("the API's roles can read neither the secret nor call the site", async () => {
  const c = await supabase();
  await c.exec(setup("https://league.example.com"));
  for (const role of ["anon", "authenticated"]) {
    await c.exec(`set role ${role}`);
    await assert.rejects(c.query("select secret from league_wake.state"), /permission denied/);
    await assert.rejects(c.query("select league_wake.call_site()"), /permission denied/);
    await c.exec("reset role");
  }
});

test("the setup refuses an address the secret would travel to in the open, and a short secret", () => {
  assert.throws(() => wakeSql("http://league.example.com", SECRET), /https/);
  assert.throws(() => wakeSql("https://league.example.com", "short"), /32/);
  assert.throws(() => wakeSql("https://league.example.com", `${"s".repeat(40)}'; drop`), /32/);
});

const call = async (route: any, authorization?: string) => {
  const out: any = { status: 200 };
  const res = { status(n: number) { out.status = n; return res; }, set() { return res; }, json(b: unknown) { out.body = b; return res; } };
  await route({ headers: { authorization }, method: "POST" }, res, () => { out.passed = true; });
  return out;
};

test("the site stores when it is next needed, tells the caller, and visits itself while that is soon", async () => {
  const c = await supabase();
  await c.exec(setup("https://league.example.com"));
  let now = Date.UTC(2027, 3, 9, 12), at = now + 3 * 60 * MINUTE;
  const visits: string[] = [];
  const waker = createWaker({ db: drizzle(c) as any, siteUrl: "https://league.example.com/", secret: SECRET, now: () => now, nextDue: async () => ({ at, what: "waivers" }), visit: async (url) => { visits.push(url); } });
  assert.deepEqual((await call(waker.route, `Bearer ${SECRET}`)).body, { awake: true, next: null });
  await waker.refresh();
  assert.deepEqual((await call(waker.route, `Bearer ${SECRET}`)).body, { awake: true, next: { at: new Date(at).toISOString(), what: "waivers" } });
  const { rows } = await c.query<{ next_at: Date; what: string }>("select next_at, what from league_wake.state");
  assert.deepEqual([new Date(rows[0].next_at).getTime(), rows[0].what], [at, "waivers"]);

  now += 11 * MINUTE;
  await waker.refresh();
  assert.deepEqual(visits, [], "hours away: it may sleep");
  at = now; // A live draft.
  for (let i = 0; i < 30; i++) { await waker.refresh(); now += MINUTE; at = now; }
  assert.deepEqual(visits, Array(3).fill("https://league.example.com/healthz"), "every ten minutes, under the host's fifteen");
});

test("the wake route needs the secret, and is not there on a site without one", async () => {
  const make = (secret?: string) => createWaker({ db: {} as any, siteUrl: "", secret, nextDue: async () => ({ at: 0, what: "" }) }).route;
  assert.equal((await call(make(SECRET))).status, 401);
  assert.equal((await call(make(SECRET), "Bearer wrong")).status, 401);
  assert.equal((await call(make(), "Bearer undefined")).status, 404);
  assert.equal(secretMatches(`Bearer ${SECRET}`, SECRET), true);
});

test("without the setup, or with the database away, the site goes on and nothing throws", async () => {
  const c = new TestPg();
  let asked = 0;
  await createWaker({ db: drizzle(c) as any, siteUrl: "", secret: SECRET, nextDue: async () => { asked++; return { at: Date.now() + 1e9, what: "x" }; } }).refresh();
  await createWaker({ db: drizzle(c) as any, siteUrl: "", secret: SECRET, nextDue: async () => { asked++; throw new Error("no database"); } }).refresh();
  assert.equal(asked, 2);
});

test("a write made while the site catches up goes in after it; a read does not wait", async () => {
  let ready = () => {};
  const gate = holdWrites(new Promise<void>((resolve) => { ready = resolve; }), 60);
  let read = false;
  await gate({ method: "GET" } as any, {} as any, () => { read = true; });
  assert.equal(read, true);
  const tooLong = await call(gate);
  assert.deepEqual([tooLong.status, tooLong.passed], [503, undefined]);
  const waiting = call(gate);
  ready();
  assert.equal((await waiting).passed, true);
  assert.equal((await call(gate)).passed, true);
});

test("setting it up runs once per address, and says plainly why it cannot", async () => {
  const c = await supabase();
  let ran = 0, scheduler = 2;
  const client = {
    exec: async (sql: string) => { ran++; await c.exec(sql.replace(/^create extension.*$/gm, "")); },
    rows: async (sql: string) => /pg_available_extensions/.test(sql) ? [{ n: scheduler }] : (await c.query<Record<string, unknown>>(sql)).rows,
  };
  // The real scheduler's own table.
  await c.exec("create view cron.job as select name as jobname, true as active from cron.jobs");
  const on = { state: "on", reason: null };
  assert.deepEqual(await setUpWake(client, "https://league.example.com", SECRET), on);
  const once = ran;
  assert.deepEqual(await setUpWake(client, "https://league.example.com", SECRET), on);
  assert.equal(ran, once, "an ordinary start changes nothing");
  await c.exec("update league_wake.state set next_at = '2030-01-01'");
  assert.deepEqual(await setUpWake(client, "https://moved.example.com", SECRET), on);
  assert.deepEqual((await c.query("select site_url, next_at = '2030-01-01' as kept from league_wake.state")).rows, [{ site_url: "https://moved.example.com", kept: true }]);

  assert.match((await setUpWake(client, "http://127.0.0.1:5000", SECRET)).reason!, /https/);
  scheduler = 1;
  assert.match((await setUpWake(client, "https://league.example.com", SECRET)).reason!, /no scheduler/);
});
