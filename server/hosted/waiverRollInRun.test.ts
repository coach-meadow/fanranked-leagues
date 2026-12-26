/**
 * WA4: "winner should drop to the bottom after a successful claim even if they have multiple in the
 * same run". Rolling priority moves a winner to the bottom at once, so its next claim in the same run is decided on the
 * new order, and the list saved after the run is the order the run ended on. FAAB does the same with the priority that
 * breaks its ties. Reverse standings keeps one order for the whole run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { submitWaiverClaim, processWaivers } from "./transactionEngine";
import { runLeagueWaivers, priorityOrder, claimsWaiting, runFailedNotice } from "./waiverEngine";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { patchLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
let uniq = 4400;

/** Three teams, A drafted first. Each of A and B claims X, then Y; C claims nothing. */
async function seed(settings: Record<string, unknown>) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const [league] = await d.insert(hostedLeagues).values({ name: `Roll ${n}`, commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `roll-${n}`, state: "in_season", settings }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values(["A", "B", "C"].map((name, i) => ({ leagueId: league.id, name, userId: `u${name}${n}`, claimToken: `roll-${n}-${i}`, draftPosition: i + 1 }))).returning();
  const claim = (f: any, playerId: string, bid = 0) => submitWaiverClaim(d, { leagueId: league.id, franchiseId: f.id, playerId, bid, processAfterMs: NOW });
  const ax = await claim(A, "p-x", 5), ay = await claim(A, "p-y", 5), bx = await claim(B, "p-x", 5), by = await claim(B, "p-y", 5);
  await patchLeagueSettings(d, league.id, (s: any) => ({ ...s, claimOrder: { [A.id]: [ax.id, ay.id], [B.id]: [bx.id, by.id] } }));
  const owner = async (playerId: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0]?.f ?? null;
  const fresh = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  return { d, league, A, B, C, owner, fresh };
}

test("rolling: the top team wins the first player, drops to the bottom, and the other team wins the second", async () => {
  const s = await seed({ waivers: { mode: "rolling" } });
  const r = await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.owner("p-x"), s.A.id, "A is first on the list and wins X");
  assert.equal(await s.owner("p-y"), s.B.id, "A dropped to the bottom on winning X, so B is ahead of it for Y");
  assert.deepEqual(r.awarded.map((a) => [a.playerId, a.franchiseId]), [["p-x", s.A.id], ["p-y", s.B.id]]);
  assert.deepEqual(r.priorityAfter?.waivers, [s.C.id, s.A.id, s.B.id], "each winner dropped to the bottom in the order it won");
});

test("rolling: the list saved after the run is the order the run ended on", async () => {
  const s = await seed({ waivers: { mode: "rolling" } });
  await patchLeagueSettings(s.d, s.league.id, (x: any) => ({ ...x, waiverOrder: [s.A.id, s.B.id, s.C.id] }));
  const r = await runLeagueWaivers(s.d, await s.fresh(), NOW + 1);
  assert.equal(await s.owner("p-x"), s.A.id);
  assert.equal(await s.owner("p-y"), s.B.id);
  const saved = (await s.fresh()).settings.waiverOrder;
  assert.deepEqual(saved, [s.C.id, s.A.id, s.B.id]);
  assert.deepEqual(saved, r.priorityAfter?.waivers);
});

test("FAAB: a tie on the same bid and FAAB left goes against a team that already won a player this run", async () => {
  const s = await seed({ waivers: { mode: "faab" }, faab: { budget: 100 } });
  const r = await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.owner("p-x"), s.A.id, "the same $5 and the same FAAB left: A's better priority takes X");
  assert.equal(await s.owner("p-y"), s.B.id, "A dropped to the bottom of the tie-break order on winning X");
  assert.deepEqual(r.priorityAfter?.waivers, [s.C.id, s.A.id, s.B.id]);
  assert.equal((await s.fresh()).settings.waiverOrder, undefined, "a FAAB league still saves no list");
});

test("reverse standings: the order does not move during the run", async () => {
  const s = await seed({ waivers: { mode: "reverse_standings" } });
  const r = await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  assert.equal(await s.owner("p-x"), s.A.id);
  // Each team wins at most one player a round: B lost X to A, so its turn in the same round goes to its next claim, Y.
  assert.equal(await s.owner("p-y"), s.B.id, "B's next claim is tried in its own turn, before A's second round");
  assert.deepEqual(r.priorityAfter?.waivers, [s.A.id, s.B.id, s.C.id]);
});

// ── A claim that cannot go through passes the team's turn to its next claim ──────────────────────────────

/** Three teams in order A, B, C, with these claims in each team's order; `drops` names a claim's drop. */
async function seedClaims(mode: string, lists: Record<"A" | "B" | "C", string[]>, drops: Record<string, string> = {}) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const [league] = await d.insert(hostedLeagues).values({ name: `Turn ${n}`, commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `turn-${n}`, state: "in_season", settings: { waivers: { mode } } }).returning();
  const teams = await d.insert(hostedFranchises).values(["A", "B", "C"].map((name, i) => ({ leagueId: league.id, name, userId: `u${name}${n}`, claimToken: `turn-${n}-${i}`, draftPosition: i + 1 }))).returning();
  const byName: Record<string, any> = { A: teams[0], B: teams[1], C: teams[2] };
  const order: Record<string, string[]> = {};
  for (const [name, list] of Object.entries(lists)) {
    for (const playerId of list) {
      const key = `${name}:${playerId}`;
      if (drops[key]) await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: byName[name].id, playerId: drops[key], slot: "BN", acquiredVia: "draft" });
      const c = await submitWaiverClaim(d, { leagueId: league.id, franchiseId: byName[name].id, playerId, dropPlayerId: drops[key] ?? null, bid: 0, processAfterMs: NOW });
      (order[byName[name].id] ??= []).push(c.id);
    }
  }
  await patchLeagueSettings(d, league.id, (s: any) => ({ ...s, claimOrder: order, waiverOrder: teams.map((t: any) => t.id) }));
  const owner = async (playerId: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0]?.f ?? null;
  return { d, league, ...byName, ids: teams.map((t: any) => t.id), owner } as any;
}

for (const mode of ["rolling", "reverse_standings"]) {
  test(`${mode}: a claim that fails its checks moves on to the team's next claim in the same turn`, async () => {
    // A's first claim drops a player who has left the roster since, so it cannot go through; A's next claim is Y.
    const s = await seedClaims(mode, { A: ["p-x", "p-y"], B: ["p-y"], C: [] }, { "A:p-x": "p-gone" });
    await s.d.delete(hostedRosters).where(eq(hostedRosters.playerId, "p-gone"));
    await processWaivers(s.d, s.league.id, s.ids, NOW + 1);
    assert.equal(await s.owner("p-x"), null, "the claim whose drop is gone is not awarded");
    assert.equal(await s.owner("p-y"), s.A.id, "A is ahead of B, so its next claim takes Y before B's turn");
  });

  test(`${mode}: a team whose first choice was just taken gets its next claim before a team behind it`, async () => {
    const s = await seedClaims(mode, { A: ["p-x"], B: ["p-x", "p-y"], C: ["p-y"] });
    await processWaivers(s.d, s.league.id, s.ids, NOW + 1);
    assert.equal(await s.owner("p-x"), s.A.id);
    assert.equal(await s.owner("p-y"), s.B.id, "B lost X to A, so its next claim is tried ahead of C");
  });
}

test("reverse standings after the rollover: last season's final standings set the order until this season has standings", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const [league] = await d.insert(hostedLeagues).values({ name: `Rolled ${n}`, kind: "dynasty", commissionerUserId: "c", teamCount: 3, seasonYear: 2028, inviteCode: `rolled-${n}`, state: "in_season", settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, waivers: { mode: "reverse_standings" } } }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values(["A", "B", "C"].map((name, i) => ({ leagueId: league.id, name, userId: `u${name}${n}`, claimToken: `rolled-${n}-${i}`, draftPosition: i + 1 }))).returning();
  // Nothing played this season: with no archive, reverse draft order.
  assert.deepEqual(await priorityOrder(d, league), [C.id, B.id, A.id]);
  // Last season B won it, C was second and A finished last: A claims first, then C, then B.
  await d.insert(hostedSeasonArchive).values({ leagueId: league.id, season: 2027, standings: [{ rank: 1, name: "B", franchiseId: B.id }, { rank: 2, name: "C", franchiseId: C.id }, { rank: 3, name: "A", franchiseId: A.id }], awards: {} });
  assert.deepEqual(await priorityOrder(d, league), [A.id, C.id, B.id]);
});

test("Process Claims before the run time: nothing is decided, and the claims waiting and their run time are named", async () => {
  const s = await seed({ waivers: { mode: "rolling" } });
  const early = NOW - 3_600_000;
  const r = await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], early);
  assert.equal(r.processed, 0);
  assert.deepEqual(await claimsWaiting(s.d, s.league.id, early), { waiting: 4, nextClaimAt: new Date(NOW).toISOString() });
  assert.deepEqual(await claimsWaiting(s.d, s.league.id, NOW + 1), { waiting: 0, nextClaimAt: null }, "once their time has passed they are due, not waiting");
});

test("a cron tick that meets the commissioner's run already in progress is not a failed run", async () => {
  const s = await seed({ waivers: { mode: "rolling" } });
  // The first run holds the league; a second started beside it is refused as busy.
  const first = processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1);
  const second = await processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], NOW + 1).then(() => null, (e) => e);
  await first;
  assert.equal(second?.code, "busy");
  assert.equal(runFailedNotice(second), null, "no \"waiver run failed\" notice for a run that was simply already going");
  assert.equal(runFailedNotice(new Error("connection reset")), "connection reset");
});
