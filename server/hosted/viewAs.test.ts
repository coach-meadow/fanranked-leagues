import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { viewAsContext, viewAsMembership, currentViewAs, actsAsCommissioner, withViewAs, requestedViewAs, resetViewAsCache } from "./viewAs";
import { setSeasonYear } from "./leagueLifecycle";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

process.env.ADMIN_EMAILS = "boss@fanranked.test";
const USERS: Record<string, { id: string; email: string }> = {
  "Bearer admin": { id: "admin-1", email: "Boss@FanRanked.test" },
  "Bearer u2": { id: "u2", email: "u2@example.test" },
};
const resolveUser = async (req: any) => USERS[req.headers.authorization] ?? null;

let uniq = 8800;
async function seed(db: any) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({
    name: "View League", kind: "dynasty", commissionerUserId: "commish", teamCount: 4, seasonYear: new Date().getFullYear(),
    inviteCode: `va-${uniq++}`, state: "setup", visibility: "private",
    settings: { commissioners: { co: ["u3"] } },
  }).returning();
  const franchises: any[] = [];
  const owners = ["commish", "u2", "u3", null];
  for (let i = 0; i < owners.length; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: owners[i], claimToken: `va-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

/** Run the middleware; inside next(), resolve the membership the way the route helpers do. */
async function run(db: any, league: any, franchises: any[], opts: { viewAs: string; auth: string; method?: string; path?: string; leagueHeader?: string }) {
  const mw = viewAsContext(db, { resolveUser });
  let status = 0, body: any = null, reached = false, membership: any = null, ctx: any = null;
  const res = { status(s: number) { status = s; return this; }, json(b: any) { body = b; return this; } };
  const req: any = {
    method: opts.method ?? "GET",
    originalUrl: opts.path ?? `/api/hosted/leagues/${league.id}/fun`,
    headers: { "x-fr-view-as": opts.viewAs, authorization: opts.auth, ...(opts.leagueHeader ? { "x-fr-view-as-league": opts.leagueHeader } : {}) },
    query: {},
  };
  await mw(req, res, () => {
    reached = true;
    ctx = currentViewAs();
    membership = viewAsMembership(league, franchises, USERS[opts.auth]?.id ?? null);
  });
  return { status, body, reached, membership, ctx };
}

test("view-as header parsing: commissioner, a uuid, junk ignored", () => {
  assert.deepEqual(requestedViewAs({ headers: { "x-fr-view-as": "commissioner" } }), { mode: "commissioner", franchiseId: null });
  assert.equal(requestedViewAs({ headers: { "x-fr-view-as": "2f1b7c1e-8d1c-4f7a-9a51-2b7c4c7e9d10" } })?.mode, "manager");
  assert.equal(requestedViewAs({ headers: { "x-fr-view-as": "someone" } }), null);
  assert.equal(requestedViewAs({ headers: {} }), null);
});

test("view-as never applies outside league, trade and draft URLs (creating a league, push, claims)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  for (const path of ["/api/hosted/leagues", "/api/hosted/push/subscribe", "/api/hosted/claim/abc", "/api/hosted/leagues/home"]) {
    const r = await run(db, league, franchises, { viewAs: franchises[1].id, auth: "Bearer admin", method: "POST", path, leagueHeader: league.id });
    assert.equal(r.status, 0, path); assert.ok(r.reached, path); assert.equal(r.ctx, null, path);
  }
  // A commissioner header on the leagues list does not reach any league either.
  const list = await run(db, league, franchises, { viewAs: "commissioner", auth: "Bearer admin", path: "/api/hosted/leagues", leagueHeader: league.id });
  assert.equal(list.ctx, null);
});

test("non-admin + header: ignored entirely, reads and writes pass through as themselves", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const read = await run(db, league, franchises, { viewAs: "commissioner", auth: "Bearer u2" });
  assert.equal(read.status, 0); assert.ok(read.reached); assert.equal(read.ctx, null); assert.equal(read.membership, null);
  const write = await run(db, league, franchises, { viewAs: franchises[0].id, auth: "Bearer u2", method: "POST" });
  assert.equal(write.status, 0); assert.ok(write.reached); assert.equal(write.ctx, null);
  // Signed out: ignored as well.
  const anon = await run(db, league, franchises, { viewAs: "commissioner", auth: "Bearer nobody" });
  assert.equal(anon.ctx, null);
});

test("view-as applies only to the admin who asked and only to that league", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const ctx = { mode: "commissioner" as const, franchiseId: null, leagueId: league.id, adminUserId: "admin-1", teamName: null };
  withViewAs(ctx, () => {
    assert.equal(viewAsMembership(league, franchises, "u2"), null);
    assert.equal(viewAsMembership({ ...league, id: "other" }, franchises, "admin-1"), null);
    assert.equal(actsAsCommissioner(league, "admin-1"), true);
    assert.equal(actsAsCommissioner(league, "u2"), false);
    assert.equal(actsAsCommissioner({ ...league, id: "other" }, "admin-1"), false);
  });
  assert.equal(actsAsCommissioner(league, "admin-1"), false);
  assert.equal(actsAsCommissioner(league, "commish"), true);
});

test("commissioner view reaches deep commissioner checks; the admin stays the actor", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db);
  const errCode = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
  const next = new Date().getFullYear() + 1;
  assert.equal(await errCode(setSeasonYear(db as any, league, next, "admin-1")), "forbidden");
  const ctx = { mode: "commissioner" as const, franchiseId: null, leagueId: league.id, adminUserId: "admin-1", teamName: null };
  assert.equal(await errCode(withViewAs(ctx, () => setSeasonYear(db as any, league, next, "admin-1"))), null);
  const audit = await (db as any).select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.equal(audit.length, 1); assert.equal(audit[0].actorUserId, "admin-1");
  // Manager view never passes a commissioner check.
  const mctx = { ...ctx, mode: "manager" as const, franchiseId: "x" };
  assert.equal(await errCode(withViewAs(mctx, () => setSeasonYear(db as any, league, next - 1, "admin-1"))), "forbidden");
});

test("app API: a non-admin's header is ignored, and the app's other URLs are never viewed-as", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const read = await run(db, league, franchises, { viewAs: "commissioner", auth: "Bearer u2", path: `/api/app/v1/leagues/${league.id}` });
  assert.equal(read.ctx, null); assert.equal(read.membership, null);
  const write = await run(db, league, franchises, { viewAs: franchises[0].id, auth: "Bearer u2", method: "POST", path: `/api/app/v1/leagues/${league.id}/roster/add` });
  assert.equal(write.status, 0); assert.ok(write.reached); assert.equal(write.ctx, null);
  for (const path of ["/api/app/v1/me", "/api/app/v1/leagues", "/api/app/v1/devices", `/api/app/v1/admin/leagues/${league.id}`, "/api/app/v1/mocks"]) {
    const r = await run(db, league, franchises, { viewAs: franchises[1].id, auth: "Bearer admin", method: "POST", path, leagueHeader: league.id });
    assert.equal(r.status, 0, path); assert.ok(r.reached, path); assert.equal(r.ctx, null, path);
  }
});
