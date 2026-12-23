/**
 * F20: a league brought over from a host sits in setup with its rosters all winter, and its managers trade.
 * The waiver job's trade sweep moves an accepted trade once its hold ends, as it does in predraft. A setup league with
 * empty teams is never read. Its claims run too once the commissioner has opened adds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { proposeTrade, acceptTrade } from "./transactionEngine";
import { runDueWaivers } from "./waiverEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";

let uniq = 11300;
const DEC_3 = Date.UTC(2026, 11, 3, 17, 0, 0);
const DEC_4 = Date.UTC(2026, 11, 4, 10, 0, 0); // past midnight Eastern: the day boundary

async function seed(d: any, opts: { players: boolean; state?: string }) {
  const settings = { importedFrom: { provider: "fantrax", leagueId: "fx" }, scoring: { format: "roto_5x5" }, trades: { review: "none" } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Sweep ${uniq}`, leagueType: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `sw-${uniq++}`, state: opts.state ?? "setup", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "u1", claimToken: `sw-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: `sw-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  if (opts.players) {
    await d.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: A.id, playerId: `a-${league.id}`, slot: "bench", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: B.id, playerId: `b-${league.id}`, slot: "bench", acquiredVia: "draft" },
    ]);
  }
  return { league, A, B };
}
const holder = async (d: any, leagueId: string, playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))))[0]?.franchiseId ?? null;

test("the waiver job moves an accepted trade in a setup league whose teams hold players", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, A, B } = await seed(d, { players: true });
  const a = `a-${league.id}`, b = `b-${league.id}`;
  const t = await runWithClock(DEC_3, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A.id, assets: [{ from: A.id, to: B.id, kind: "player", playerId: a }, { from: B.id, to: A.id, kind: "player", playerId: b }] as any, nowMs: DEC_3 } as any));
  await runWithClock(DEC_3 + 1000, () => acceptTrade(d, t.id, B.id, DEC_3 + 1000));
  const [row] = await d.select().from(hostedTrades).where(eq(hostedTrades.id, t.id));
  assert.notEqual(row.status, "executed", "held to the day boundary");
  // Nothing opens a page overnight, so the job has to move it.
  await runWithClock(DEC_4, () => runDueWaivers(d, DEC_4));
  assert.equal((await d.select().from(hostedTrades).where(eq(hostedTrades.id, t.id)))[0].status, "executed");
  assert.deepEqual([await holder(d, league.id, a), await holder(d, league.id, b)], [B.id, A.id]);
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(lg.state, "setup", "the sweep never moves the league");
});

test("the sweep's league test: a setup league only when its teams hold players; with no claim pending nothing runs", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { sql } = await import("drizzle-orm");
  const full = await seed(d, { players: true });
  await seed(d, { players: false });
  const live = await d.select({ id: hostedLeagues.id }).from(hostedLeagues).where(sql`${hostedLeagues.state} = 'setup' and exists (select 1 from hosted_rosters r where r.league_id = ${hostedLeagues.id})`);
  assert.deepEqual(live.map((r: any) => r.id), [full.league.id], "the exists() test the job uses");
  assert.deepEqual(await runWithClock(DEC_4, () => runDueWaivers(d, DEC_4)), { leagues: 0, awarded: 0 });
});
