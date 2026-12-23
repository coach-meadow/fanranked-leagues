/**In a hard-cap league with IL Relief, a player on the IL counts nothing, so bringing him back puts his whole
 * salary on the cap: the website's Activate (the lineup move) and the park route refuse it when it leaves the team over;
 * a return that fits goes through; the commissioner acting for a team is not refused; an add over the cap is refused too.
 * The real routers run over the pglite test database.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "../hosted/testDb";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";

const { db, client } = await createTestDb();
mock.module("../db.ts", { namedExports: { db } });

const express = (await import("express")).default;
const hostedRoutes = (await import("./hosted.routes")).default;
const hostedFunRoutes = (await import("./hostedFun.routes")).default;
const { addPlayer } = await import("../hosted/rosterEngine");

const d: any = db;
const rows = (r: any): any[] => r?.rows ?? r ?? [];
let uniq = 1;

/**
 * A dynasty league with a $50 hard cap and IL Relief 100%: "mem" owns team 1, "other" team 2, "host" is the commissioner
 * with no team. Team 1 holds Hurt Guy ($35) on the IL and One ($20) on the bench: $20 counts, $30 of room. Back from the
 * IL, Hurt Guy makes it $55, $5 over. Season 2027, in season, so Season Mode holds on the real clock.
 */
async function seed(overCap = "blocked") {
  const tag = uniq++;
  const settings = {
    roster: { slots: { OF: 2, BN: 3, IL: 1, MiLB: 1 } }, rules: { roster: { il: { graceDays: 0 } } },
    keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 50, overCap, ilReliefPct: 100 } },
  };
  const id = rows(await d.execute(sql`insert into hosted_leagues (name, commissioner_user_id, team_count, season_year, invite_code, state, settings, kind)
    values (${`Cap ${tag}`}, 'host', 2, 2027, ${`capm-${tag}`}, 'in_season', ${JSON.stringify(settings)}::jsonb, 'dynasty') returning id`))[0].id as string;
  const f: string[] = [];
  for (const [i, owner] of ["mem", "other"].entries()) {
    f.push(rows(await d.execute(sql`insert into hosted_franchises (league_id, name, user_id, claim_token, draft_position)
      values (${id}::uuid, ${`Team ${i + 1}`}, ${owner}, ${`capm-${tag}-${i}`}, ${i + 1}) returning id`))[0].id as string);
  }
  const p = (x: string) => `${x}-c${tag}`;
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, injury_status) VALUES "
    + `('${p("inj")}','Hurt Guy','NYY','{OF}',false,NULL,28,'10-Day IL'), ('${p("o1")}','One','SEA','{OF}',false,NULL,28,NULL), `
    + `('${p("fa")}','Free Agent','SEA','{OF}',false,NULL,28,NULL)`);
  for (const [player, slot, salary] of [["inj", "il", 35], ["o1", "bench", 20]] as const) {
    await d.insert(hostedRosters).values({ leagueId: id, franchiseId: f[0], playerId: p(player), slot, acquiredVia: "draft" });
    await d.insert(hostedContracts).values({ leagueId: id, franchiseId: f[0], playerId: p(player), salary: String(salary), years: 1, startSeason: 2027 });
  }
  return { id, f, p };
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
const OVER = "That move would put the team $5 over the cap. This league blocks moves that go over the cap, so make room under the cap first.";

test("CO10: Activate over a hard cap is refused on the lineup move and the park route; he stays on the IL", async () => {
  const L = await seed();
  for (const slot of ["auto", "BN", "OF"]) {
    const r = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("inj"), slot });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.body.error, OVER);
    assert.equal(r.body.code, "cap_over");
  }
  const park = await call("PUT", `/api/hosted/leagues/${L.id}/roster/park`, "mem", { playerId: L.p("inj"), slot: "bench" });
  assert.equal(park.status, 409, park.text);
  assert.equal(park.body.error, OVER);
  assert.equal(await slotOf(L.id, L.p("inj")), "il");
  // Moving another player around is not an activation and still works.
  const other = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("o1"), slot: "OF" });
  assert.equal(other.status, 200, other.text);
});

test("CO10: Activate that fits under the cap goes through", async () => {
  const L = await seed();
  await d.update(hostedContracts).set({ salary: "15" }).where(and(eq(hostedContracts.leagueId, L.id), eq(hostedContracts.playerId, L.p("o1"))));
  const r = await call("PUT", `/api/hosted/leagues/${L.id}/fun/roster/slot`, "mem", { playerId: L.p("inj"), slot: "auto" });
  assert.equal(r.status, 200, r.text);
  assert.notEqual(await slotOf(L.id, L.p("inj")), "il");
});

test("CO10: the commissioner acting for the team is not refused; a soft cap never refuses", async () => {
  const L = await seed();
  const r = await call("PUT", `/api/hosted/leagues/${L.id}/roster/park`, "host", { playerId: L.p("inj"), slot: "bench", franchiseId: L.f[0] });
  assert.equal(r.status, 200, r.text);
  assert.equal(await slotOf(L.id, L.p("inj")), "bench");
  const soft = await seed("luxury_tax");
  const s = await call("PUT", `/api/hosted/leagues/${soft.id}/fun/roster/slot`, "mem", { playerId: soft.p("inj"), slot: "auto" });
  assert.equal(s.status, 200, s.text);
});

test("CO10: an add that would leave the team over a hard cap is refused in words", async () => {
  const L = await seed();
  // $30 of room; a $31 pickup would put the team $1 over.
  await assert.rejects(addPlayer(d, L.id, L.f[0], L.p("fa"), { season: 2027, salary: 31, via: "free_agent" }),
    (e: any) => e.code === "insufficient_cap" && e.message === "That move would put the team $1 over the cap. This league blocks moves that go over the cap, so make room under the cap first.");
  assert.equal(await slotOf(L.id, L.p("fa")), null);
});
