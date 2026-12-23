/**
 * Reserve spot rule, route level: parking needs a player who qualifies now and an open
 * spot (0 spots means none); a team blocked by a healthy player left on the IL can still move its lineup
 * and drop him, but not drop anyone else; the lineup mover never ejects players parked over the count;
 * the legality read carries the banner lines. The real routers run over the pglite test database.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "../hosted/testDb";
import { hostedRosters } from "../../shared/models/hostedRosters";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";

const { db, client } = await createTestDb();
mock.module("../db.ts", { namedExports: { db } });

const express = (await import("express")).default;
const hostedRoutes = (await import("./hosted.routes")).default;
const hostedFunRoutes = (await import("./hostedFun.routes")).default;

const d: any = db;
const rows = (r: any): any[] => r?.rows ?? r ?? [];
let uniq = 1;

/** A dynasty league: "mem" owns team 1, "other" team 2. Slots OF 2, BN 3, plus the reserve spots given. Season 2027 and
 *  in season, so Season Mode holds on the real clock (a 2026 league is in Off-Season Mode after Sep 28 2026). */
async function seed(slots: Record<string, number>, rules: any = { roster: { il: { graceDays: 0 } } }) {
  const tag = uniq++;
  const settings = { roster: { slots: { OF: 2, BN: 3, ...slots } }, rules };
  const id = rows(await d.execute(sql`insert into hosted_leagues (name, commissioner_user_id, team_count, season_year, invite_code, state, settings, kind)
    values (${`Reserve ${tag}`}, 'host', 2, 2027, ${`rsvr-${tag}`}, 'in_season', ${JSON.stringify(settings)}::jsonb, 'dynasty') returning id`))[0].id as string;
  const f: string[] = [];
  for (const [i, owner] of ["mem", "other"].entries()) {
    f.push(rows(await d.execute(sql`insert into hosted_franchises (league_id, name, user_id, claim_token, draft_position)
      values (${id}::uuid, ${`Team ${i + 1}`}, ${owner}, ${`rsvr-${tag}-${i}`}, ${i + 1}) returning id`))[0].id as string);
  }
  const p = (x: string) => `${x}-r${tag}`;
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, injury_status) VALUES "
    + `('${p("hl")}','Healthy Guy','NYY','{OF}',false,NULL,28,NULL), ('${p("inj")}','Hurt Guy','NYY','{OF}',false,NULL,28,'10-Day IL'), `
    + `('${p("inj2")}','Also Hurt','NYY','{OF}',false,NULL,28,'60-Day IL'), ('${p("kid")}','Real Prospect','BOS','{OF}',true,'AA',20,NULL), `
    + `('${p("o1")}','One','SEA','{OF}',false,NULL,28,NULL), ('${p("o2")}','Two','SEA','{OF}',false,NULL,28,NULL)`);
  return { id, f, p };
}
async function put(leagueId: string, franchiseId: string, playerId: string, slot: string) {
  await d.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot, acquiredVia: "draft" });
}
const slotOf = async (leagueId: string, playerId: string) => (await d.select({ slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))))[0]?.slot ?? null;

async function boot() {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const id = req.header("x-user");
    if (id) req.user = { id, email: `${id}@example.com` };
    next();
  });
  app.use(hostedRoutes);
  app.use(hostedFunRoutes);
  const server = await new Promise<Server>((resolve) => { const s: Server = app.listen(0, "127.0.0.1", () => resolve(s)); });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const srv = await boot();
test.after(async () => { await srv.close(); });

async function call(method: string, path: string, user: string, body?: any) {
  const res = await fetch(srv.base + path, { method, headers: { "x-user": user, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json, text };
}
const park = (id: string, playerId: string, slot: string) => call("PUT", `/api/hosted/leagues/${id}/roster/park`, "mem", { playerId, slot });

test("park: a healthy player cannot go on the IL, an injured one can while a spot is open", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  await put(L.id, L.f[0], L.p("hl"), "bench");
  await put(L.id, L.f[0], L.p("inj"), "bench");
  await put(L.id, L.f[0], L.p("inj2"), "bench");
  const healthy = await park(L.id, L.p("hl"), "il");
  assert.equal(healthy.status, 409, healthy.text);
  assert.match(healthy.body.error, /injured list/);
  const ok = await park(L.id, L.p("inj"), "il");
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await slotOf(L.id, L.p("inj")), "il");
  // The one IL spot is taken now.
  const full = await park(L.id, L.p("inj2"), "il");
  assert.equal(full.status, 409, full.text);
  assert.match(full.body.error, /Every IL spot is taken \(1 of 1\)/);
});

test("park: a league with 0 IL spots has none (it used to mean unlimited)", async () => {
  const L = await seed({ MiLB: 1 });
  await put(L.id, L.f[0], L.p("inj"), "bench");
  const r = await park(L.id, L.p("inj"), "il");
  assert.equal(r.status, 409, r.text);
  assert.match(r.body.error, /This league has no IL spots/);
  assert.equal(await slotOf(L.id, L.p("inj")), "bench");
});

test("park: a player who is not minors-eligible cannot take a minor-league spot; a prospect can", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  await put(L.id, L.f[0], L.p("o1"), "bench");
  await put(L.id, L.f[0], L.p("kid"), "bench");
  const no = await park(L.id, L.p("o1"), "minors");
  assert.equal(no.status, 409, no.text);
  assert.match(no.body.error, /minors-eligible/);
  const yes = await park(L.id, L.p("kid"), "minors");
  assert.equal(yes.status, 200, yes.text);
});

test("blocked team: the lineup mover still works, drops of others are refused, dropping him is allowed", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  await put(L.id, L.f[0], L.p("hl"), "il");
  await put(L.id, L.f[0], L.p("o1"), "bench");
  await put(L.id, L.f[0], L.p("o2"), "bench");
  // Banner data.
  const lg = await call("GET", `/api/hosted/leagues/${L.id}/legality`, "mem");
  assert.equal(lg.status, 200, lg.text);
  assert.equal(lg.body.reserve.length, 1);
  assert.equal(lg.body.reserve[0].due, true);
  assert.equal(lg.body.reserve[0].enforcement, "block_moves");
  // A lineup move for another player goes through and leaves him parked.
  const lineup = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("o1"), slot: "BN" });
  assert.equal(lineup.status, 200, lineup.text);
  assert.equal(await slotOf(L.id, L.p("hl")), "il", "another player's lineup move does not move him");
  // Dropping someone else is refused with the reason.
  const other = await call("POST", `/api/hosted/leagues/${L.id}/roster/drop`, "mem", { playerId: L.p("o2") });
  assert.equal(other.status, 409, other.text);
  assert.match(other.body.error, /Move Healthy Guy out of the IL spot: he is healthy\. Adds, trades, claims and other drops are paused until you do\./);
  // Dropping him is the fix.
  const fix = await call("POST", `/api/hosted/leagues/${L.id}/roster/drop`, "mem", { playerId: L.p("hl") });
  assert.equal(fix.status, 200, fix.text);
  assert.equal(await slotOf(L.id, L.p("hl")), null);
});

test("blocked team: activating him through the lineup mover is allowed and clears the block", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  await put(L.id, L.f[0], L.p("hl"), "il");
  await put(L.id, L.f[0], L.p("o1"), "bench");
  const up = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("hl"), slot: "BN" });
  assert.equal(up.status, 200, up.text);
  assert.ok(["BN", "bench"].includes(String(await slotOf(L.id, L.p("hl")))), "he is on the bench now");
  const lg = await call("GET", `/api/hosted/leagues/${L.id}/legality`, "mem");
  assert.equal(lg.body.reserve.length, 0);
});

test("grandfathered: two parked against one IL spot stay put through a lineup move, and nobody joins them", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  await put(L.id, L.f[0], L.p("inj"), "il");
  await put(L.id, L.f[0], L.p("inj2"), "il");
  await put(L.id, L.f[0], L.p("o1"), "bench");
  const lineup = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("o1"), slot: "OF" });
  assert.equal(lineup.status, 200, lineup.text);
  assert.equal(await slotOf(L.id, L.p("inj")), "il");
  assert.equal(await slotOf(L.id, L.p("inj2")), "il");
  // Swap them to bench and back through the mover: a spot is free only once the count drops below one.
  const out = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("inj2"), slot: "BN" });
  assert.equal(out.status, 200, out.text);
  const back = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("inj2"), slot: "IR" });
  assert.equal(back.status, 409, back.text);
  assert.match(back.body.error, /Every IL spot is taken \(1 of 1\)/);
});

test("the old week-lineup writer is gone: a hand-made PUT /lineup cannot rewrite a past day (audit LU1)", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  await put(L.id, L.f[0], L.p("o1"), "bench");
  const r = await call("PUT", `/api/hosted/leagues/${L.id}/lineup`, "mem", { periodKey: "D2027-04-10", assignments: { OF: [L.p("o1")] } });
  assert.equal(r.status, 404, r.text);
  const stored = rows(await d.execute(sql`select period_key from hosted_lineups where league_id = ${L.id}::uuid`));
  assert.equal(stored.length, 0, "nothing was written");
});

test("RO1: Activate through the lineup mover needs an open active spot, as the park route does; a swap still works", async () => {
  const L = await seed({ IL: 1, MiLB: 1 });
  for (const x of ["hl", "inj2", "kid", "o1", "o2"]) await put(L.id, L.f[0], L.p(x), "bench");
  await put(L.id, L.f[0], L.p("inj"), "il");
  // Five active of five (OF 2 + BN 3): the website's Activate (slot "auto") and a move to the bench are both refused.
  for (const slot of ["auto", "BN"]) {
    const r = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("inj"), slot });
    assert.equal(r.status, 409, r.text);
    assert.match(r.body.error, /Every active spot is taken \(5 of 5\)/);
  }
  assert.equal(await slotOf(L.id, L.p("inj")), "il");
  // Dropping a player makes room.
  await d.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, L.id), eq(hostedRosters.playerId, L.p("o2"))));
  const ok = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("inj"), slot: "auto" });
  assert.equal(ok.status, 200, ok.text);
});

test("RO1: a return from the IL gives up the IL replacement spot it earned, on the park route too", async () => {
  const L = await seed({ IL: 1, MiLB: 1 }, { roster: { il: { graceDays: 0, replacementSpots: 1 } } });
  for (const x of ["hl", "inj2", "kid", "o1", "o2"]) await put(L.id, L.f[0], L.p(x), "bench");
  await put(L.id, L.f[0], L.p("inj"), "il");
  // Five active against five plus one replacement spot: back from the IL he would make six against five.
  const r = await park(L.id, L.p("inj"), "bench");
  assert.equal(r.status, 409, r.text);
  assert.match(r.body.error, /Every active spot is taken \(5 of 5\)/);
  assert.equal(await slotOf(L.id, L.p("inj")), "il");
});
