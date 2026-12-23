/**Two FAAB settings. Claim Groups Decide By: My Order decides a manager's claim group in
 * the order they ranked it, whatever the bids, so a first choice runs before a bigger backup. Bid Tie-Breaker picks who
 * wins equal bids: more FAAB left (the standard), rolling priority, the standings, a random draw, or the first bid in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { submitWaiverClaim, processWaivers, adjustFaab, faabRemaining } from "./transactionEngine";
import { runLeagueWaivers, priorityOrderFor } from "./waiverEngine";
import { patchLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
let uniq = 7100;

/** Three FAAB teams, A drafted first. `waivers` lands in settings.waivers. */
async function seed(waivers: Record<string, unknown> = {}) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const [league] = await d.insert(hostedLeagues).values({ name: `Tie ${n}`, commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `tie-${n}`, state: "in_season", settings: { faab: { budget: 100 }, waivers: { mode: "faab", ...waivers } } }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values(["A", "B", "C"].map((name, i) => ({ leagueId: league.id, name, userId: `u${name}${n}`, claimToken: `tie-${n}-${i}`, draftPosition: i + 1 }))).returning();
  const claim = (f: any, playerId: string, bid: number, atMs = NOW) => submitWaiverClaim(d, { leagueId: league.id, franchiseId: f.id, playerId, bid, processAfterMs: atMs });
  const owner = async (playerId: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0]?.f ?? null;
  const status = async (id: string) => (await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, id)))[0].status as string;
  const fresh = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  const group = (f: any, ids: string[]) => patchLeagueSettings(d, league.id, (s: any) => ({ ...s, claimOrder: { ...(s.claimOrder ?? {}), [f.id]: ids }, claimGroups: { ...(s.claimGroups ?? {}), [f.id]: [{ id: "g1", claimIds: ids, maxAdds: 1 }] } }));
  return { d, league, A, B, C, claim, owner, status, fresh, group };
}

// ── Claim Groups Decide By ──────────────────────────────────────────────────

test("My Order: a $20 first choice is decided before a $30 backup in the same group, and the backup is skipped", async () => {
  const s = await seed({ groupOrder: "rank" });
  const a = await s.claim(s.A, "p-a", 20);
  const b = await s.claim(s.A, "p-b", 30);
  await s.group(s.A, [a.id, b.id]);
  const r = await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.status(a.id), "won");
  assert.equal(await s.status(b.id), "skipped");
  assert.equal(r.skipped, 1);
  assert.equal(await faabRemaining(s.d, s.league.id, s.A.id), 80, "only the $20 is charged");
});

test("Highest Bid First (the standard): the $30 backup runs first, wins, and the first choice is skipped", async () => {
  const s = await seed();
  const a = await s.claim(s.A, "p-a", 20);
  const b = await s.claim(s.A, "p-b", 30);
  await s.group(s.A, [a.id, b.id]);
  await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.status(b.id), "won");
  assert.equal(await s.status(a.id), "skipped");
});

test("My Order: a first choice lost to a bigger outside bid lets the backup run, and it still beats a smaller bid", async () => {
  const s = await seed({ groupOrder: "rank" });
  const a = await s.claim(s.A, "p-a", 20);
  const b = await s.claim(s.A, "p-b", 30);
  await s.group(s.A, [a.id, b.id]);
  await s.claim(s.B, "p-a", 25);
  // C's $10 on the backup player waits behind A's $30 until A's group lets that bid run.
  const c = await s.claim(s.C, "p-b", 10);
  await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.status(a.id), "lost");
  assert.equal(await s.owner("p-a"), s.B.id);
  assert.equal(await s.status(b.id), "won", "the backup runs once the first choice is lost");
  assert.equal(await s.owner("p-b"), s.A.id);
  assert.equal(await s.status(c.id), "lost", "C's smaller bid on the backup player waited for A's and lost to it");
});

test("My Order: when the first choice wins, a smaller outside bid on the backup player goes through", async () => {
  const s = await seed({ groupOrder: "rank" });
  const a = await s.claim(s.A, "p-a", 20);
  const b = await s.claim(s.A, "p-b", 30);
  await s.group(s.A, [a.id, b.id]);
  const c = await s.claim(s.C, "p-b", 10);
  await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.status(a.id), "won");
  assert.equal(await s.status(b.id), "skipped");
  assert.equal(await s.status(c.id), "won", "A no longer wants the backup, so C's $10 gets him");
});

// ── Bid Tie-Breaker ─────────────────────────────────────────────────────────

/** A and B bid $10 on X; B spent $30 first, so A has more FAAB left; B's claim is the older one. */
async function tie(bidTieBreak?: string) {
  const s = await seed(bidTieBreak ? { bidTieBreak } : {});
  await adjustFaab(s.d, { leagueId: s.league.id, franchiseId: s.B.id, amount: -30, actorUserId: "c" });
  await s.claim(s.B, "p-x", 10);
  await s.claim(s.A, "p-x", 10);
  return s;
}

test("Bid Tie-Breaker, Most FAAB Left (the standard): the team with more FAAB left wins the tie", async () => {
  const s = await tie();
  await processWaivers(s.d, s.league.id, [s.B.id, s.A.id, s.C.id], NOW + 1);
  assert.equal(await s.owner("p-x"), s.A.id, "A has $100 left to B's $70, though B is first on the order");
});

test("Bid Tie-Breaker, First Bid In: the older claim wins the tie, whatever FAAB is left", async () => {
  const s = await tie("first_bid");
  await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.owner("p-x"), s.B.id);
});

for (const t of ["priority", "standings", "random"]) {
  test(`Bid Tie-Breaker, ${t}: the order the run is handed decides the tie, not FAAB left`, async () => {
    const s = await tie(t);
    await processWaivers(s.d, s.league.id, [s.B.id, s.A.id, s.C.id], NOW + 1);
    assert.equal(await s.owner("p-x"), s.B.id);
  });
}

test("Bid Tie-Breaker, Rolling Priority: the run reads the league's list and saves it rolled", async () => {
  const s = await tie("priority");
  await patchLeagueSettings(s.d, s.league.id, (x: any) => ({ ...x, waiverOrder: [s.B.id, s.C.id, s.A.id] }));
  assert.deepEqual(await priorityOrderFor(s.d, await s.fresh(), "faab"), [s.B.id, s.C.id, s.A.id]);
  await runLeagueWaivers(s.d, await s.fresh(), NOW + 1);
  assert.equal(await s.owner("p-x"), s.B.id);
  assert.deepEqual((await s.fresh()).settings.waiverOrder, [s.C.id, s.A.id, s.B.id], "B won, so it drops to the bottom");
});

test("Bid Tie-Breaker, Most FAAB Left: a run saves no list, as before", async () => {
  const s = await tie();
  await runLeagueWaivers(s.d, await s.fresh(), NOW + 1);
  assert.equal((await s.fresh()).settings.waiverOrder, undefined);
});

test("Bid Tie-Breaker, Random Draw: the order is fixed for a run and holds every team", async () => {
  const s = await seed({ bidTieBreak: "random" });
  const lg = await s.fresh();
  const one = await priorityOrderFor(s.d, lg, "faab", NOW);
  assert.deepEqual(one, await priorityOrderFor(s.d, lg, "faab", NOW), "the same run draws the same order");
  assert.deepEqual([...one].sort(), [s.A.id, s.B.id, s.C.id].sort());
});

test("Bid Tie-Breaker, Most FAAB Left and First Bid In: the run is handed reverse draft order, as before", async () => {
  for (const t of [undefined, "first_bid"]) {
    const s = await seed(t ? { bidTieBreak: t } : {});
    assert.deepEqual(await priorityOrderFor(s.d, await s.fresh(), "faab"), [s.C.id, s.B.id, s.A.id]);
  }
});
