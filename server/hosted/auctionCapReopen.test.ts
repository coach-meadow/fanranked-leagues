import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { startAnyDraft, tickAuctions, auctionView, undoAny } from "./auctionEngine";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 2, 20, 16, 0, 0);
const POOL = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"];

test("a finished auction reopened by an undo in a hard-cap league: the lots already on rosters are not charged to the cap room twice", async () => {
  resetSchemaProbe();
  const d = (await createTestDb()).db as any;
  const [league] = await d.insert(hostedLeagues).values({ name: "Cap Auction", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: "capreopen-1", state: "predraft",
    settings: { keepers: { count: 1, costType: "salary", salaryCap: { enabled: true, amount: 15, overCap: "blocked" } } } }).returning();
  const teams: any[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `C${i + 1}`, userId: `c${i + 1}`, claimToken: `capreopen-ct-${i}`, draftPosition: i + 1 }).returning();
    teams.push(f);
  }
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: teams[0].id, playerId: "k1", slot: "bench", keeper: true });
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: teams[0].id, playerId: "k1", salary: "5", years: 2, startSeason: 2026 });
  const [draft] = await d.insert(hostedDraftsV2).values({
    leagueId: league.id, type: "startup", mode: "live", rounds: 3, pickClockSeconds: 30, draftOrder: teams.map((t) => t.id), poolFilter: { kind: "universe" },
    format: "auction", auction: { budget: 20, minBid: 1, increment: 1, nominationClockSeconds: 30, bidClockSeconds: 30, bidding: "open" },
  }).returning();
  await startAnyDraft(d, draft.id, NOW);
  // The clock nominates every lot at $1 and sells it, until every roster is full.
  let t = NOW;
  for (let i = 0; i < 40; i++) {
    t += 31_000;
    await tickAuctions(d, async () => POOL, t);
    const [row] = await d.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draft.id));
    if (row.status === "complete") break;
  }
  const [done] = await d.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draft.id));
  assert.equal(done.status, "complete");
  await undoAny(d, draft.id, "c", t + 1000);
  const v = (await auctionView(d, draft.id, null))!;
  const open = Object.entries(v.books).find(([, b]) => b.filled < v.spots)!;
  assert.ok(open, "the undone lot's team has a spot open");
  const [fid, books] = open;
  // One spot open: its most is its cap room, $15 less every salary it holds (keepers and lots alike, each counted once).
  const held = v.selections.filter((x) => x.franchiseId === fid).reduce((s, x) => s + x.bid, 0);
  assert.equal(books.maxBid, Math.min(15 - held, 20 - books.spent), "cap room counts each lot once");
});
