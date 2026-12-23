/**A trade takes the league's draft
 * locks before it checks its pick rows, so it cannot cross a pick made in the same instant (SD4), and Equal Roster Size
 * refuses a pick trade to a team that already has a player for every round (SD5).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb, logStatements } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { ensureStartupPicks } from "./picks";
import { startDraft, applyPick } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { saveDraftOptions } from "./draftOptions";
import { proposeTrade } from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
let uniq = 9900;

/** A 3-team keeper league (2027) and its 2-round slow startup draft with pick rows. Snake: A B C, C B A. */
async function seed(db: any) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Pick Trades", leagueType: "keeper", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `dpt-${uniq++}`, state: "predraft", settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `dpt-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "live", rounds: 2, pickClockSeconds: 90, draftOrder: ids, poolFilter: { kind: "universe" } }).returning();
  await ensureStartupPicks(db, draft, 2027, "c");
  const pickOf = async (round: number, original: string) => (await db.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, round), eq(hostedDraftPicks.originalFranchiseId, original))))[0];
  return { league, ids, draft, pickOf };
}

test("SD4: a pick trade takes the league's draft lock before it checks the pick rows it moves", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B], draft, pickOf } = await seed(d);
  await startDraft(d, draft.id, NOW);
  const [give, get] = [await pickOf(2, A), await pickOf(2, B)];
  const trade = await proposeTrade(d, {
    leagueId: league.id, proposerFranchiseId: A,
    assets: [{ from: A, to: B, kind: "pick", pickId: give.id }, { from: B, to: A, kind: "pick", pickId: get.id }],
  });
  const log = logStatements(client);
  const res = await acceptAndSettle(d, trade.id, B, NOW);
  assert.equal(res.status, "executed");
  const update = log.findIndex((q) => /^update "hosted_draft_picks"/i.test(q));
  assert.ok(update > 0, "the pick rows moved");
  const lock = log.findIndex((q) => /from "hosted_drafts"[\s\S]*for update/i.test(q));
  assert.ok(lock >= 0 && lock < update, "the draft lock comes before the pick rows move");
  assert.ok(log.slice(lock, update).some((q) => /from "hosted_draft_picks"/i.test(q)), "and the pick rows are checked again under it");
});

test("SD4: a trade for a pick the draft has just spent is refused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B], draft, pickOf } = await seed(d);
  await startDraft(d, draft.id, NOW);
  const [give, get] = [await pickOf(1, A), await pickOf(2, B)];
  const trade = await proposeTrade(d, {
    leagueId: league.id, proposerFranchiseId: B,
    assets: [{ from: A, to: B, kind: "pick", pickId: give.id }, { from: B, to: A, kind: "pick", pickId: get.id }],
  });
  await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "player-1", franchiseId: A, madeBy: "user" }, NOW + 1000);
  await assert.rejects(acceptAndSettle(d, trade.id, A, NOW + 2000), (e: any) => e.code === "pick_used" || /already used in a draft/.test(e.message));
});

test("SD5: Equal Roster Size refuses a pick trade to a team that already has a player for every round", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B, C], draft, pickOf } = await seed(d);
  await saveDraftOptions(d, draft.id, { equalRosters: true });
  await startDraft(d, draft.id, NOW);
  // Picks 1 A, 2 B, 3 C, 4 C, 5 B: team B has its two players, and A's round 2 pick (6) is on the clock.
  for (const [pn, fid] of [[1, A], [2, B], [3, C], [4, C], [5, B]] as const) {
    await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `player-${pn}`, franchiseId: fid, madeBy: "user" }, NOW + pn * 1000);
  }
  const six = await pickOf(2, A);
  await assert.rejects(
    proposeTrade(d, { leagueId: league.id, proposerFranchiseId: B, assets: [{ from: A, to: B, kind: "pick", pickId: six.id }, { from: B, to: A, kind: "cash", amount: 5 }] }),
    (e: any) => e instanceof DraftEngineError && e.code === "roster_full" && /T2 already has a player for every round of the draft/.test(e.message),
  );
  // Without the setting the same offer goes through, as before.
  await saveDraftOptions(d, draft.id, { equalRosters: undefined });
  const ok = await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: B, assets: [{ from: A, to: B, kind: "pick", pickId: six.id }, { from: B, to: A, kind: "cash", amount: 5 }] });
  assert.ok(ok.id);
});
