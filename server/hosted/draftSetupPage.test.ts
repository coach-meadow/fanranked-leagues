/**
 * Draft Setup's read and save (server/hosted/draftSetupPage.ts): what the page gets for a keeper league holding players
 * and traded picks, and the commissioner's choices kept in the league's settings.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resetSchemaProbe } from "./schemaProbe";
import { draftSetupFacts, saveDraftSetup } from "./draftSetupPage";

const SETTINGS = { keepers: { count: 2, costType: "none", prospectSpots: 1 }, roster: { slots: { C: 1, OF: 1, BN: 1, IL: 1, MiLB: 2 } } };

async function seed(db: any) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Setup", leagueType: "keeper", kind: "dynasty", commissionerUserId: "u1", teamCount: 3, seasonYear: 2027, inviteCode: "ds-page-1", state: "predraft", settings: SETTINGS }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `ds-page-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  for (const f of ids) for (let r = 1; r <= 4; r++) await db.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2027, round: r, originalFranchiseId: f, currentFranchiseId: f });
  // Team 3's round 2 pick belongs to Team 1 now: the rounds teams hold run to 2.
  await db.update(hostedDraftPicks).set({ currentFranchiseId: ids[0] }).where(eq(hostedDraftPicks.originalFranchiseId, ids[2]));
  await db.update(hostedDraftPicks).set({ currentFranchiseId: ids[2] }).where(eq(hostedDraftPicks.round, 3));
  await db.update(hostedDraftPicks).set({ currentFranchiseId: ids[2] }).where(eq(hostedDraftPicks.round, 4));
  const roster = (franchiseId: string, playerId: string, slot: string) => ({ leagueId: league.id, franchiseId, playerId, slot, acquiredVia: "draft" });
  await db.insert(hostedRosters).values([roster(ids[0], "p1", "C"), roster(ids[0], "p2", "minors"), roster(ids[1], "p3", "OF"), roster(ids[1], "p4", "il")]);
  return { league: (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0], ids };
}

test("the page's facts: full at the active and bench spots, the held rounds, each team's players, the seat order", async () => {
  const { db } = await createTestDb();
  const { league, ids } = await seed(db);
  const f = await draftSetupFacts(db as any, league, "u1");
  assert.equal(f.season, 2027);
  assert.equal(f.fullAt, 3, "C, OF and BN; IL and MiLB never count");
  assert.equal(f.minorsSpots, 2);
  assert.equal(f.holdsPlayers, true);
  assert.deepEqual(f.keepers, { count: 2, cost: "none", usePicks: true, minorsAssume: 1 });
  assert.equal(f.pickRounds, 4);
  assert.ok(f.heldRounds >= 2, "a traded round 2 at least");
  assert.deepEqual(f.orders.seats, ids);
  const byId = new Map(f.teams.map((t) => [t.id, t]));
  assert.equal(byId.get(ids[0])?.mine, true);
  assert.deepEqual([byId.get(ids[0])?.activeNow, byId.get(ids[0])?.minorsNow], [1, 1]);
  assert.deepEqual([byId.get(ids[1])?.activeNow, byId.get(ids[1])?.minorsNow], [1, 0], "IL is outside the count");
  assert.equal(f.saved, null);
});

test("the setup saves into the league's settings and reads back; a setup with no draft type is refused", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db);
  await saveDraftSetup(db as any, league, { type: "keeper", keeperPicks: "outside", length: "full", style: "slow", rounds: 7, season: 2027, junk: 1 });
  const [after] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(after.settings.draftSetup.type, "keeper");
  assert.equal(after.settings.draftSetup.junk, undefined);
  assert.equal(after.settings.draftSetup.keeperPicks, undefined, "the keeper rule is never written from the draft page");
  assert.equal(after.settings.keepers.count, 2, "the rest of the settings stay");
  const f = await draftSetupFacts(db as any, after, "u1");
  assert.equal(f.saved?.type, "keeper");
  assert.equal(f.saved?.rounds, 7);
  await assert.rejects(saveDraftSetup(db as any, league, { style: "slow" }));
});
