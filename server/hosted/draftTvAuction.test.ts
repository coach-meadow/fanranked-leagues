/**
 * The TV's feed for an auction held in the room: the lot and its player, every team's money and Max Bid,
 * every sale with its time; an auction run online stays unsupported.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { resetLeagueReadCache } from "./leagueReadCache";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { startAnyDraft, nominate, placeBid, sellRoomLot } from "./auctionEngine";
import { loadDraftTvBoard } from "./draftTvBoard";

const NOW = Date.UTC(2027, 2, 20, 16, 0, 0);

async function seed(db: any, mode: "offline" | "live") {
  resetSchemaProbe();
  resetLeagueReadCache();
  const [league] = await db.insert(hostedLeagues).values({ name: "Room Auction League", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `tva-${mode}`, state: "predraft", settings: {} }).returning();
  const teams: any[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `tva-${mode}-${i}`, draftPosition: i + 1 }).returning();
    teams.push(f);
  }
  const [draft] = await db.insert(hostedDraftsV2).values({
    leagueId: league.id, type: "startup", mode, rounds: 2, pickClockSeconds: 30, draftOrder: teams.map((t) => t.id), poolFilter: { kind: "universe" },
    format: "auction", auction: { budget: 20, minBid: 1, increment: 1, nominationClockSeconds: 30, bidClockSeconds: 30, defaultYears: 1, bidding: "proxy" },
  }).returning();
  return { league, teams, draft };
}

test("TV feed: an auction held in the room sends its lot, books and sales; one run online stays unsupported", async () => {
  const t = await createTestDb();
  const db = t.db as any;
  await t.client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('p1', 'Bobby Witt Jr.', 'KC', '{SS}'), ('p2', 'Cam Smith', 'HOU', '{OF}') ON CONFLICT DO NOTHING`);
  const s = await seed(db, "offline");
  const [A, B] = s.teams;
  await startAnyDraft(db, s.draft.id, NOW);

  let feed: any = await loadDraftTvBoard(db, s.draft.id, NOW);
  assert.equal(feed.kind, "auction");
  assert.deepEqual(feed.settings, { budget: 20, minBid: 1, increment: 1, spots: 2 });
  assert.deepEqual(feed.teams.map((x: any) => x.name), ["Team 1", "Team 2", "Team 3"]);
  assert.ok(feed.teams.every((x: any) => /^#[0-9A-F]{6}$/i.test(x.color)), "each team's color");
  assert.deepEqual([feed.lot.state, feed.lot.nominator, feed.lotPlayer], ["nominating", A.id, null]);
  assert.deepEqual(feed.books[A.id], { spent: 0, filled: 0, left: 20, maxBid: 19 });
  assert.ok(!JSON.stringify(feed).includes("\"u1\""), "no user ids");

  await nominate(db, { draftId: s.draft.id, franchiseId: A.id, playerId: "p1", bid: 1, madeBy: "user" }, NOW + 1000);
  await placeBid(db, { draftId: s.draft.id, franchiseId: B.id, max: 6, madeBy: "commissioner" }, NOW + 2000);
  feed = await loadDraftTvBoard(db, s.draft.id, NOW + 2500);
  assert.deepEqual([feed.lot.state, feed.lot.price, feed.lot.leader], ["bidding", 6, B.id]);
  assert.deepEqual([feed.lotPlayer.name, feed.lotPlayer.positions, feed.lotPlayer.mlb], ["Bobby Witt Jr.", ["SS"], "KC"]);

  await sellRoomLot(db, s.draft.id, { lotNo: 1, playerId: "p1" }, NOW + 3000);
  feed = await loadDraftTvBoard(db, s.draft.id, NOW + 3500);
  assert.deepEqual(feed.sales.map((x: any) => [x.lotNo, x.franchiseId, x.player.name, x.price, x.keeper]), [[1, B.id, "Bobby Witt Jr.", 6, false]]);
  assert.ok(feed.sales[0].at > 0, "the sale's time, for the Sold announcement");
  assert.deepEqual([feed.lot.state, feed.lot.nominator], ["nominating", B.id]);
  assert.deepEqual(feed.books[B.id], { spent: 6, filled: 1, left: 14, maxBid: 14 });

  const online = await seed(db, "live");
  const off: any = await loadDraftTvBoard(db, online.draft.id, NOW);
  assert.deepEqual(off, { kind: "unsupported", reason: "auction", league: { name: "Room Auction League" } });
  await db.update(hostedDraftsV2).set({ mode: "offline" }).where(eq(hostedDraftsV2.id, online.draft.id));
  assert.equal(((await loadDraftTvBoard(db, online.draft.id, NOW)) as any).lot, null, "not started: no lot yet");
});
