import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDraftsV2, hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { startAnyDraft, nominate, placeBid, expireNomination } from "./auctionEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { DraftEngineError } from "./core/errors";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 5, 20, 16, 0, 0);
let uniq = 9300;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

/** A league in season with B holding r1 on its roster, and a supplemental auction to fill the rest. */
async function seed(db: any, settings: Record<string, unknown> = {}) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Supplemental Auction", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `sup-${uniq++}`, state: "active", settings }).returning();
  const teams: any[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `S${i + 1}`, userId: `s${i + 1}`, claimToken: `sup-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    teams.push(f);
  }
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: teams[1].id, playerId: "r1", slot: "bench" });
  const [draft] = await db.insert(hostedDraftsV2).values({
    leagueId: league.id, type: "supplemental", mode: "live", rounds: 2, pickClockSeconds: 30, draftOrder: teams.map((t) => t.id), poolFilter: { kind: "universe" },
    format: "auction", auction: { budget: 20, minBid: 1, increment: 1, nominationClockSeconds: 30, bidClockSeconds: 30, bidding: "open" },
  }).returning();
  await startAnyDraft(db, draft.id, NOW);
  return { league, teams, draft };
}

test("a player already on a roster in the league cannot be put up in a later auction", async () => {
  const d = (await createTestDb()).db as any;
  const { teams: [A], draft } = await seed(d);
  assert.equal(await code(nominate(d, { draftId: draft.id, franchiseId: A.id, playerId: "r1", madeBy: "user" }, NOW)), "player_taken");
});

test("the nomination clock never puts up a player already on a roster", async () => {
  const d = (await createTestDb()).db as any;
  const { teams: [A], draft } = await seed(d);
  const r: any = await expireNomination(d, draft.id, ["r1", "p2"], NOW + 31_000);
  assert.equal(r.skipped, false);
  const [row] = await d.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draft.id));
  assert.equal(row.currentLot.playerId, "p2");
  assert.equal(row.currentLot.nominatedBy, A.id);
});

test("with two copies of each player, another team may put him up, but the team that has him may not bid on him", async () => {
  const d = (await createTestDb()).db as any;
  const { teams: [A, B], draft } = await seed(d, { pool: { copies: 2 } });
  await nominate(d, { draftId: draft.id, franchiseId: A.id, playerId: "r1", madeBy: "user" }, NOW);
  assert.equal(await code(placeBid(d, { draftId: draft.id, franchiseId: B.id, max: 5 }, NOW + 1000)), "player_taken");
  const sel = await d.select().from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draft.id));
  assert.equal(sel.length, 0);
});
