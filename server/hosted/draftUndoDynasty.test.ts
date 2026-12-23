/**Undo after a completed dynasty, keeper or redraft draft. The undone player comes off his
 * roster, the league goes back to drafting, the player can be drafted by another team without two rosters holding him,
 * the re-made pick lands on the roster when the draft completes again, and a player dropped after the first completion
 * is never put back.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft, applyPick, undoLastPick } from "./draftEngine";
import { draftOptionsOf } from "../../shared/hosted/draftMath";

const NOW = Date.UTC(2026, 2, 1, 18, 0, 0);
let uniq = 9100;

async function seed(db: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Undo Dynasty", kind: "dynasty", mode: "season", commissionerUserId: "commish", teamCount: 2, seasonYear: 2026,
    inviteCode: `ud-${uniq++}`, state: "predraft", settings: {},
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `user-${i + 1}`, claimToken: `ud-ct-${uniq++}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const pool = Array.from({ length: 8 }, (_, i) => `up-${i + 1}`);
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, type: "startup", mode: "live", rounds: 2, pickClockSeconds: 60,
    draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "custom", playerIds: pool }, status: "scheduled",
  }).returning();
  return { league, franchises, draft, pool };
}

const rosterOf = async (db: any, leagueId: string) =>
  (await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId))).map((r: any) => `${r.franchiseId}:${r.playerId}`).sort();
const stateOf = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0].state;

test("undo after a completed dynasty draft takes the player off his roster and the re-made pick lands", async () => {
  const { db } = await createTestDb();
  const { league, franchises: [a, b], draft, pool } = await seed(db);
  await startDraft(db, draft.id, NOW);
  // Snake: 1 A, 2 B, 3 B, 4 A.
  await applyPick(db, { draftId: draft.id, pickNo: 1, playerId: pool[0], franchiseId: a.id, madeBy: "user" }, NOW + 1000);
  await applyPick(db, { draftId: draft.id, pickNo: 2, playerId: pool[1], franchiseId: b.id, madeBy: "user" }, NOW + 2000);
  await applyPick(db, { draftId: draft.id, pickNo: 3, playerId: pool[2], franchiseId: b.id, madeBy: "user" }, NOW + 3000);
  await applyPick(db, { draftId: draft.id, pickNo: 4, playerId: pool[3], franchiseId: a.id, madeBy: "user" }, NOW + 4000);
  assert.equal(await stateOf(db, league.id), "in_season");
  assert.equal((await rosterOf(db, league.id)).length, 4);

  // Team A drops pool[0] after the draft; a refill must never put him back.
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, pool[0])));

  await undoLastPick(db, draft.id, "commish", NOW + 5000);
  await undoLastPick(db, draft.id, "commish", NOW + 6000);
  assert.equal(await stateOf(db, league.id), "drafting", "the league goes back to drafting");
  assert.deepEqual(await rosterOf(db, league.id), [`${b.id}:${pool[1]}`], "both undone players came off their rosters");
  const [reopened] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(draftOptionsOf(reopened).refillFrom, 3, "the lowest undone pick");

  // While reopened, the player taken back from team A (pool[3]) goes to team B; then team A takes someone new.
  await applyPick(db, { draftId: draft.id, pickNo: 3, playerId: pool[3], franchiseId: b.id, madeBy: "user" }, NOW + 7000);
  await applyPick(db, { draftId: draft.id, pickNo: 4, playerId: pool[5], franchiseId: a.id, madeBy: "user" }, NOW + 8000);
  assert.equal(await stateOf(db, league.id), "in_season");
  assert.deepEqual(await rosterOf(db, league.id), [`${b.id}:${pool[1]}`, `${b.id}:${pool[3]}`, `${a.id}:${pool[5]}`].sort(),
    "re-made picks land, the dropped pool[0] stays off, nobody holds a player twice");
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(draftOptionsOf(done).rostersStale, undefined);
  assert.equal(draftOptionsOf(done).refillFrom, undefined);
  const audit = (await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id))).map((x: any) => x.action);
  assert.ok(audit.includes("draft_refilled"));
});
