/**
 * WA9: the direct drop route and the Waivers claim sheet's route go through the normal
 * move path, so the lineup lock and every timing rule hold for them too. The real routers run over the pglite test
 * database, on the real clock (a 2027 league, so Season Mode holds).
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "../hosted/testDb";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { etDate } from "../../shared/hosted/etTime";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";

const { db, client } = await createTestDb();
mock.module("../db.ts", { namedExports: { db } });

const express = (await import("express")).default;
const hostedRoutes = (await import("./hosted.routes")).default;
const rosterDayRoutes = (await import("./hostedRosterDay.routes")).default;

const d: any = db;
const rows = (r: any): any[] => r?.rows ?? r ?? [];
let uniq = 1;

/** A season league: "mem" owns team 1 with a Yankee who is playing right now and a Mariner who is not. */
async function seed(waivers: Record<string, unknown>) {
  const tag = uniq++;
  const settings = { roster: { slots: { OF: 2, BN: 3 } }, waivers: { postDropDays: 0, ...waivers } };
  const id = rows(await d.execute(sql`insert into hosted_leagues (name, commissioner_user_id, team_count, season_year, invite_code, state, settings, kind)
    values (${`Waiver Routes ${tag}`}, 'host', 2, 2027, ${`wvr-${tag}`}, 'in_season', ${JSON.stringify(settings)}::jsonb, 'dynasty') returning id`))[0].id as string;
  const f: string[] = [];
  for (const [i, owner] of ["mem", "other"].entries()) {
    f.push(rows(await d.execute(sql`insert into hosted_franchises (league_id, name, user_id, claim_token, draft_position)
      values (${id}::uuid, ${`Team ${i + 1}`}, ${owner}, ${`wvr-${tag}-${i}`}, ${i + 1}) returning id`))[0].id as string);
  }
  const p = (x: string) => `${x}-w${tag}`;
  await client.exec("INSERT INTO players (id, name, team, positions) VALUES "
    + `('${p("yk")}','Yankee','NYY','{OF}'), ('${p("sea")}','Mariner','SEA','{OF}'), ('${p("fa")}','Free Agent','SEA','{OF}')`);
  await d.insert(hostedRosters).values([
    { leagueId: id, franchiseId: f[0], playerId: p("yk"), slot: "OF", acquiredVia: "draft" },
    { leagueId: id, franchiseId: f[0], playerId: p("sea"), slot: "OF", acquiredVia: "draft" },
  ]);
  return { id, f, p };
}
const ownerOf = async (leagueId: string, playerId: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))))[0]?.f ?? null;

async function boot() {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const id = req.header("x-user");
    if (id) req.user = { id, email: `${id}@example.com` };
    next();
  });
  app.use(hostedRoutes);
  app.use(rosterDayRoutes);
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

test("WA9: the direct drop route keeps a player whose game is under way, as the Players list's drop does", async () => {
  const L = await seed({ mode: "faab" });
  // The Yankees game started an hour ago.
  const now = Date.now();
  await d.insert(hostedDaySchedule).values({ gamePk: 990000 + uniq, gameDate: etDate(now), homeTeamId: 111, awayTeamId: 147, startUtc: new Date(now - 3_600_000) }).onConflictDoNothing();
  const locked = await call("POST", `/api/hosted/leagues/${L.id}/roster/drop`, "mem", { playerId: L.p("yk") });
  assert.equal(locked.status, 409, locked.text);
  assert.equal(await ownerOf(L.id, L.p("yk")), L.f[0], "he stays on the roster");
  // A player whose game has not started drops at once.
  const ok = await call("POST", `/api/hosted/leagues/${L.id}/roster/drop`, "mem", { playerId: L.p("sea") });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await ownerOf(L.id, L.p("sea")), null);
});

test("WA9: the claim sheet's route follows the league's timing: an Add at Once free agent is added, not left as a stray claim", async () => {
  const L = await seed({ mode: "faab", freeAgents: "instant" });
  const r = await call("POST", `/api/hosted/leagues/${L.id}/waivers`, "mem", { playerId: L.p("fa"), bid: 3 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.added, L.p("fa"));
  assert.equal(await ownerOf(L.id, L.p("fa")), L.f[0]);
  assert.equal((await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, L.id))).length, 0);
  // In a league whose free agents wait for the run it is still a claim, alternate drops and all.
  const C = await seed({ mode: "faab" });
  const c = await call("POST", `/api/hosted/leagues/${C.id}/waivers`, "mem", { playerId: C.p("fa"), bid: 3, dropPlayerId: C.p("yk"), altDropPlayerIds: [C.p("sea")] });
  assert.equal(c.status, 200, c.text);
  assert.equal(c.body.claimed, true);
  // The answer is still the claim row it always was (the app's claim tests file through this route and read its id).
  assert.deepEqual([c.body.id, c.body.playerId, c.body.status, Number(c.body.bid)], [c.body.claimId, C.p("fa"), "pending", 3]);
  const [lg] = rows(await d.execute(sql`select settings from hosted_leagues where id = ${C.id}::uuid`));
  assert.deepEqual(lg.settings.claimAltDrops?.[c.body.claimId], [C.p("sea")]);
});

test("the Players tab's move route holds a claim's alternate drops to the claim route's rules", async () => {
  const L = await seed({ mode: "faab" });
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('${L.p("a1")}','Spare One','SEA','{OF}'), ('${L.p("a2")}','Spare Two','SEA','{OF}'), ('${L.p("star")}','Protected','SEA','{OF}'), ('${L.p("theirs")}','Theirs','SEA','{OF}')`);
  await d.insert(hostedRosters).values([
    ...["a1", "a2", "star"].map((x) => ({ leagueId: L.id, franchiseId: L.f[0], playerId: L.p(x), slot: "BN", acquiredVia: "draft" })),
    { leagueId: L.id, franchiseId: L.f[1], playerId: L.p("theirs"), slot: "OF", acquiredVia: "draft" },
  ]);
  await d.execute(sql`update hosted_leagues set settings = settings || ${JSON.stringify({ cantDrop: { players: [{ playerId: L.p("star") }] } })}::jsonb where id = ${L.id}::uuid`);
  // The two routes name the claimed player and the drop differently, and answer a bad alternate alike.
  const viaMove = (alts: unknown, drop: string | null = L.p("sea")) => call("POST", `/api/hosted/leagues/${L.id}/fun/roster/move`, "mem", { add: L.p("fa"), drop, bid: 3, altDropPlayerIds: alts });
  const viaClaims = (alts: unknown) => call("POST", `/api/hosted/leagues/${L.id}/waivers`, "mem", { playerId: L.p("fa"), dropPlayerId: L.p("sea"), bid: 3, altDropPlayerIds: alts });
  for (const [alt, code] of [["theirs", "not_found"], ["nobody", "not_found"], ["star", "cant_drop"]] as const) {
    const [move, claims] = [await viaMove([L.p(alt)]), await viaClaims([L.p(alt)])];
    assert.deepEqual([move.status, move.body.code], [code === "not_found" ? 404 : 409, code], move.text);
    assert.deepEqual([claims.status, claims.body.error], [move.status, move.body.error], claims.text);
  }
  assert.equal((await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, L.id))).length, 0, "a refused alternate leaves no claim behind");

  const altsOf = async (claimId: string) => rows(await d.execute(sql`select settings from hosted_leagues where id = ${L.id}::uuid`))[0].settings.claimAltDrops?.[claimId];
  // Two kept, in order, with the first drop and a repeat left out.
  const ok = await viaMove([L.p("a1"), L.p("sea"), L.p("a1"), L.p("a2"), L.p("yk")]);
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(await altsOf(ok.body.claimId), [L.p("a1"), L.p("a2")]);
  // One claim a player at a time, so each of these starts with none waiting.
  const clear = () => d.delete(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, L.id));
  // Alternates ride only with a first drop, and a body that is not a list is ignored.
  await clear();
  const bare = await viaMove([L.p("a1")], null);
  assert.equal(bare.status, 200, bare.text);
  assert.equal(await altsOf(bare.body.claimId), undefined);
  await clear();
  const odd = await viaMove("a1");
  assert.equal(odd.status, 200, odd.text);
  assert.equal(await altsOf(odd.body.claimId), undefined);
});
