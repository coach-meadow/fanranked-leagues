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
import { runLeagueWaivers } from "./waiverEngine";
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
  assert.equal(await s.owner("p-y"), s.A.id, "A stays first all run and wins its second claim too");
  assert.deepEqual(r.priorityAfter?.waivers, [s.A.id, s.B.id, s.C.id]);
});
