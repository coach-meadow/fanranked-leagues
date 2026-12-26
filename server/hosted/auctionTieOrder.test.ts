import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { startAnyDraft, nominate, placeBid, tickAuctions, auctionView } from "./auctionEngine";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 2, 20, 16, 0, 0);
let uniq = 9100;

async function seed(db: any, bidding: string) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Tie League", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `tie-${uniq++}`, state: "predraft", settings: {} }).returning();
  const teams: any[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `t${i + 1}`, claimToken: `tie-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    teams.push(f);
  }
  const [draft] = await db.insert(hostedDraftsV2).values({
    leagueId: league.id, type: "startup", mode: "live", rounds: 2, pickClockSeconds: 30, draftOrder: teams.map((t) => t.id), poolFilter: { kind: "universe" },
    format: "auction", auction: { budget: 20, minBid: 1, increment: 1, nominationClockSeconds: 30, bidClockSeconds: 30, bidding },
  }).returning();
  await startAnyDraft(db, draft.id, NOW);
  return { teams, draft };
}

test("proxy: a team that raises its max to match the leader's does not take the lead; the team that reached it first keeps it", async () => {
  const d = (await createTestDb()).db as any;
  const { teams: [A, B], draft } = await seed(d, "proxy");
  await nominate(d, { draftId: draft.id, franchiseId: A.id, playerId: "p1", bid: 3, madeBy: "user" }, NOW);
  let r: any = await placeBid(d, { draftId: draft.id, franchiseId: B.id, max: 10 }, NOW + 1000);
  assert.equal(r.leading, true);
  r = await placeBid(d, { draftId: draft.id, franchiseId: A.id, max: 10 }, NOW + 2000);
  assert.equal(r.leading, false, "B set $10 first, so the tie stays with B");
  assert.equal(r.lot.price, 10);
  await tickAuctions(d, async () => ["p1", "p2"], NOW + 60_000);
  const won = (await auctionView(d, draft.id, null))!.selections.find((x) => x.playerId === "p1")!;
  assert.equal(won.franchiseId, B.id);
  assert.equal(won.bid, 10);
});

test("sealed: a bid changed later to match another team's goes behind it in a tie", async () => {
  const d = (await createTestDb()).db as any;
  const { teams: [A, B], draft } = await seed(d, "sealed");
  await nominate(d, { draftId: draft.id, franchiseId: A.id, playerId: "p1", bid: 3, madeBy: "user" }, NOW);
  await placeBid(d, { draftId: draft.id, franchiseId: B.id, max: 8 }, NOW + 1000);
  await placeBid(d, { draftId: draft.id, franchiseId: A.id, max: 8 }, NOW + 2000);
  // Saving the same bid again keeps its place.
  await placeBid(d, { draftId: draft.id, franchiseId: B.id, max: 8 }, NOW + 3000);
  await tickAuctions(d, async () => ["p1", "p2"], NOW + 60_000);
  const won = (await auctionView(d, draft.id, null))!.selections.find((x) => x.playerId === "p1")!;
  assert.equal(won.franchiseId, B.id, "B bid $8 first");
  const [row] = await d.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draft.id));
  assert.ok(row);
});
