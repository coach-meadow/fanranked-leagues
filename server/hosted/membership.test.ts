import test from "node:test";
import assert from "node:assert/strict";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { loadMembership, leagueReadScope, withSharedLeagueReads, resetMembershipMemo, MEMBERSHIP_MEMO_MS, leagueRows } from "./membership";
import { bumpLeague, bumpAllLeagues, resetLeagueReadCache } from "./leagueReadCache";

const LEAGUE_ID = "11111111-1111-4111-8111-111111111111";

function fakeDb() {
  const league: any = { id: LEAGUE_ID, commissionerUserId: "commish", visibility: "private", settings: { leagueNumber: 2600001 }, kind: "dynasty" };
  const franchises: any[] = [
    { id: "f1", leagueId: LEAGUE_ID, userId: "commish", draftPosition: 1, name: "One" },
    { id: "f2", leagueId: LEAGUE_ID, userId: "alice", draftPosition: 2, name: "Two" },
    { id: "f3", leagueId: LEAGUE_ID, userId: "bob", draftPosition: 3, name: "Three" },
  ];
  const reads = { leagues: 0, franchises: 0 };
  const db: any = {
    select: () => ({
      from: (table: unknown) => {
        const rows = () => (table === hostedLeagues ? (reads.leagues++, [league]) : (reads.franchises++, franchises)).map((r) => structuredClone(r));
        const q: any = { where: () => q, orderBy: () => q, then: (ok: any, no: any) => Promise.resolve().then(rows).then(ok, no) };
        return q;
      },
    }),
  };
  return { db, league, franchises, reads };
}

const fresh = () => { resetMembershipMemo(); resetLeagueReadCache(); };
const asRead = <T>(fn: () => Promise<T>) => withSharedLeagueReads(fn);
/** Run fn the way leagueReadScope runs a request with this method. */
const asRequest = <T>(method: string, fn: () => Promise<T>) => new Promise<T>((resolve, reject) => leagueReadScope({ method }, {}, () => fn().then(resolve, reject)));

test("reads share the league rows: a second load in the memo window does not touch the database", async () => {
  fresh();
  const { db, reads } = fakeDb();
  await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  assert.deepEqual(reads, { leagues: 1, franchises: 1 });
});

test("concurrent reads of one league share one load", async () => {
  fresh();
  const { db, reads } = fakeDb();
  await Promise.all(Array.from({ length: 12 }, () => asRequest("GET", () => loadMembership(db, LEAGUE_ID, "alice"))));
  assert.deepEqual(reads, { leagues: 1, franchises: 1 });
});

test("a league bump (any write) drops the shared rows at once", async () => {
  fresh();
  const { db, league, reads } = fakeDb();
  await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  league.settings = { ...league.settings, teamLocks: { f2: { by: "commish" } } };
  bumpLeague(LEAGUE_ID);
  const m = await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  assert.equal(reads.leagues, 2);
  assert.deepEqual((m!.league.settings as any).teamLocks, { f2: { by: "commish" } });
  bumpAllLeagues();
  await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  assert.equal(reads.leagues, 3, "a write outside a league URL drops every league");
});

test("the memo expires on its own after the window", async () => {
  fresh();
  const { db, reads } = fakeDb();
  let t = 1_000_000;
  await asRead(() => leagueRows(db, LEAGUE_ID, { now: () => t }));
  t += MEMBERSHIP_MEMO_MS - 1;
  await asRead(() => leagueRows(db, LEAGUE_ID, { now: () => t }));
  assert.equal(reads.leagues, 1);
  t += 2;
  await asRead(() => leagueRows(db, LEAGUE_ID, { now: () => t }));
  assert.equal(reads.leagues, 2);
});

test("two users in the same league each get their own team and role from the shared rows", async () => {
  fresh();
  const { db, reads } = fakeDb();
  const [a, b, c, stranger] = await Promise.all(["alice", "bob", "commish", "zed"].map((u) => asRead(() => loadMembership(db, LEAGUE_ID, u))));
  assert.equal(reads.leagues, 1);
  assert.equal(a!.mine?.id, "f2");
  assert.equal(b!.mine?.id, "f3");
  assert.equal(c!.mine?.id, "f1");
  assert.equal(a!.isCommissioner, false);
  assert.equal(c!.isCommissioner, true);
  assert.equal(stranger!.mine, null);
  assert.equal(stranger!.isMember, false);
});

test("each caller gets its own copy: editing one request's rows never reaches the next", async () => {
  fresh();
  const { db } = fakeDb();
  const one = await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  (one!.league.settings as any).leagueNumber = 999;
  one!.franchises.pop();
  const two = await asRead(() => loadMembership(db, LEAGUE_ID, "alice"));
  assert.equal((two!.league.settings as any).leagueNumber, 2600001);
  assert.equal(two!.franchises.length, 3);
});

test("writes read fresh: a manager removed a moment ago cannot act on a remembered seat", async () => {
  fresh();
  const { db, franchises, reads } = fakeDb();
  const before = await asRequest("GET", () => loadMembership(db, LEAGUE_ID, "bob"));
  assert.equal(before!.mine?.id, "f3");
  // Removed in another process (a job, another instance) with no bump reaching this one.
  franchises[2].userId = null;
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    const m = await asRequest(method, () => loadMembership(db, LEAGUE_ID, "bob"));
    assert.equal(m!.mine, null, `${method} reads the seat fresh`);
    assert.equal(m!.isMember, false);
  }
  assert.equal(reads.leagues, 5, "one shared read, then four fresh writes");
  // Outside any request (jobs, workers) the default is fresh too.
  await loadMembership(db, LEAGUE_ID, "bob");
  assert.equal(reads.leagues, 6);
});

test("public reads: only the routes that open public leagues to visitors count a visitor as a member", async () => {
  fresh();
  const { db, league } = fakeDb();
  league.visibility = "public";
  assert.equal((await loadMembership(db, LEAGUE_ID, "zed"))!.isMember, false);
  assert.equal((await loadMembership(db, LEAGUE_ID, "zed", { publicReads: true }))!.isMember, true);
  const anon = await loadMembership(db, LEAGUE_ID, null, { publicReads: true });
  assert.equal(anon!.mine, null);
  assert.equal(anon!.isCommissioner, false);
});

test("a missing league is null", async () => {
  fresh();
  const db: any = { select: () => ({ from: () => { const q: any = { where: () => q, orderBy: () => q, then: (ok: any) => Promise.resolve([]).then(ok) }; return q; } }) };
  assert.equal(await asRead(() => loadMembership(db, LEAGUE_ID, "alice")), null);
});
