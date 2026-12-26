/**
 * A league vote while teams still have no manager: 2 of 12 teams claimed, Votes
 * to Veto 6. Teams with no manager were counted as voters, so a trade needed more vetoes than there were people to
 * cast them and nothing could stop it. Only managers outside the deal are the electorate.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { proposeTrade, acceptTrade, voteOnTrade, processTradeWindows, vetoesNeededFor } from "./transactionEngine";
import { addPlayer } from "./rosterEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { settleTrades } from "./testTrades";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
let uniq = 31400;

/** Six teams, the first `managed` of them with a manager; the rest are open. */
async function seed(db: any, managed: number) {
  const settings = { faab: { budget: 100 }, trades: { review: "vote", votesToVeto: 4, windowHours: 24 } };
  const [league] = await db.insert(hostedLeagues).values({ name: "Filling League", commissionerUserId: "u1", teamCount: 6, seasonYear: SEASON, inviteCode: `ov-${uniq++}`, state: "in_season", settings }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 6; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i < managed ? `u${i + 1}` : null, claimToken: `ov-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}
const pair = (x: any, px: string, y: any, py: string) => [{ from: x.id, to: y.id, kind: "player", playerId: px }, { from: y.id, to: x.id, kind: "player", playerId: py }] as any[];
const statusOf = async (db: any, id: string) => (await db.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0].status;

test("teams with no manager are not voters: the one manager outside the deal can stop it", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, 3);
  const [fA, fB, fC] = franchises;
  for (const [f, p] of [[fA, "p-1"], [fB, "p-2"]] as const) await addPlayer(db, league.id, f.id, p, { season: SEASON });
  const assets = pair(fA, "p-1", fB, "p-2");
  // One real voter (the three open teams cannot vote), so one veto blocks it; counting open teams it took four.
  assert.equal(await vetoesNeededFor(db, league, assets), 1);
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets });
  const accepted: any = await acceptTrade(db, t.id, fB.id, NOW);
  assert.equal(accepted.votesToVeto, 1);
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 3_600_000), { executed: 0, vetoed: 0 }, "it waits for the vote");
  assert.equal((await voteOnTrade(db, t.id, fC.id, "veto", NOW + 2 * 3_600_000)).status, "vetoed");
  assert.equal(await statusOf(db, t.id), "vetoed");
});

test("with only the two trading managers in the league nobody can vote, so the trade waits out its window", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, 2);
  const [fA, fB] = franchises;
  for (const [f, p] of [[fA, "p-1"], [fB, "p-2"]] as const) await addPlayer(db, league.id, f.id, p, { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-1", fB, "p-2") });
  await acceptTrade(db, t.id, fB.id, NOW);
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 3_600_000), { executed: 0, vetoed: 0 }, "no instant approval");
  assert.equal(await statusOf(db, t.id), "accepted");
  // The window closed with no veto: it is approved, and goes through at the next day boundary.
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 25 * 3_600_000), { executed: 0, vetoed: 0 });
  assert.deepEqual(await settleTrades(db, league.id, NOW + 25 * 3_600_000), { executed: 1, vetoed: 0 });
});

test("a co-manager of a team in the deal is no voter, even from a team of their own outside it", async () => {
  const { db } = await createTestDb({ coManagers: true });
  resetSchemaProbe();
  const { hostedTeamManagers } = await import("../../shared/models/hostedTeamManagers");
  // Four managed teams, Votes to Veto 4: u3 owns T3 and helps run T1, so only u4 may vote on a T1-T2 deal.
  const { league, franchises } = await seed(db, 4);
  const [fA, fB, fC, fD] = franchises;
  await db.insert(hostedTeamManagers).values({ leagueId: league.id, franchiseId: fA.id, userId: "u3", addedBy: "u1" });
  for (const [f, p] of [[fA, "p-1"], [fB, "p-2"]] as const) await addPlayer(db, league.id, f.id, p, { season: SEASON });
  const assets = pair(fA, "p-1", fB, "p-2");
  assert.equal(await vetoesNeededFor(db, league, assets), 1, "one person can vote, so one veto blocks it");
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets });
  await acceptTrade(db, t.id, fB.id, NOW);
  await assert.rejects(voteOnTrade(db, t.id, fC.id, "veto", NOW + 3_600_000, league.id, "u3"), /run a team in this trade/);
  assert.equal((await voteOnTrade(db, t.id, fD.id, "veto", NOW + 2 * 3_600_000, league.id, "u4")).status, "vetoed");
});
