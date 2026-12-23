/**
 * PD1: a player picked in a draft still running is held for the team that picked him. Rosters fill only
 * when the draft completes, so before this fix another team could add or claim him in the meantime, and the drafting
 * team silently lost him at completion (with a keeper ledger entry for a player it did not hold). Every add path reads
 * the hold, a player nobody picked stays free to add, and the fill reports a pick it still has to skip.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { addPlayer } from "./rosterEngine";
import { submitWaiverClaim, processWaivers } from "./transactionEngine";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { commissionerRosterMove } from "./fun/commish";
import { startDraft, applyPick, pauseDraft } from "./draftEngine";
import { draftHeldRows, draftHoldersOf } from "./draftHolds";
import { canHold } from "./playerCopies";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
let uniq = 7700;

async function seed(opts: { state?: string; settings?: any } = {}) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  await client.exec("INSERT INTO players (id, name, team, positions) VALUES ('p-x','Picked Player','LAD','{OF}'), ('p-y','Free Player','NYY','{OF}'), ('p-z','Other Player','SEA','{OF}'), ('p-w','Fourth Player','BOS','{OF}')");
  const [league] = await db.insert(hostedLeagues).values({
    name: "Held League", commissionerUserId: "commish", teamCount: 2, kind: "dynasty", seasonYear: SEASON, inviteCode: `held-${uniq++}`,
    state: opts.state ?? "in_season", settings: { faab: { budget: 100 }, waivers: { mode: "faab", budget: 100 }, roster: { slots: { OF: 3, BN: 3 } }, ...(opts.settings ?? {}) },
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `held-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { db, league, franchises };
}

async function draftOf(db: any, league: any, franchises: any[], type: string, rounds = 2) {
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type, mode: "slow", rounds, pickClockSeconds: 3600, draftOrder: franchises.map((f: any) => f.id), poolFilter: { kind: "universe" } }).returning();
  await startDraft(db, draft.id, NOW);
  return draft;
}

const pick = (db: any, draft: any, pickNo: number, f: any, playerId: string) => applyPick(db, { draftId: draft.id, pickNo, playerId, franchiseId: f.id, madeBy: "user" }, NOW);
const holdersOf = async (db: any, leagueId: string, playerId: string) =>
  (await db.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId)))).map((r: any) => r.franchiseId);

test("PD1: a player picked in a running supplemental draft cannot be added, claimed or seated by anyone else", async () => {
  const { db, league, franchises: [a, b] } = await seed();
  const draft = await draftOf(db, league, [a, b], "supplemental");
  await pick(db, draft, 1, a, "p-x");
  assert.deepEqual(await draftHoldersOf(db, league.id, "p-x"), [a.id]);

  const held = (e: any) => e.code === "player_owned" && /picked in the draft under way/.test(e.message);
  await assert.rejects(addPlayer(db, league.id, b.id, "p-x", { season: SEASON, via: "free_agent" }), held, "a free agent add");
  await assert.rejects(addPlayer(db, league.id, b.id, "p-x", { season: SEASON, byCommissioner: true }), held, "a commissioner add through the engine");
  await assert.rejects(submitWaiverClaim(db, { leagueId: league.id, franchiseId: b.id, playerId: "p-x", bid: 1, processAfterMs: NOW }), held, "a waiver claim");
  await assert.rejects(commissionerRosterMove(db, league as any, "commish", b.id, { add: "p-x" }), (e: any) => e.code === "conflict" && /picked in the draft under way/.test(e.message), "Edit a Roster");
  assert.equal(await canHold(db, league, b.id, "p-x"), false, "imports and reversals read the hold too");
  // The team that picked him cannot add a second copy before the fill either.
  await assert.rejects(addPlayer(db, league.id, a.id, "p-x", { season: SEASON, via: "free_agent" }), (e: any) => e.code === "player_owned" && /picked by this team/.test(e.message));
  assert.deepEqual(await holdersOf(db, league.id, "p-x"), []);

  // A player nobody picked is still a free agent for every team.
  await addPlayer(db, league.id, b.id, "p-y", { season: SEASON, via: "free_agent" });
  assert.deepEqual(await holdersOf(db, league.id, "p-y"), [b.id]);
});

test("PD1: a paused draft still holds its picks; a finished one hands them to the roster", async () => {
  const { db, league, franchises: [a, b] } = await seed();
  const draft = await draftOf(db, league, [a, b], "supplemental", 1);
  await pick(db, draft, 1, a, "p-x");
  await pauseDraft(db, draft.id, "commish", NOW);
  await assert.rejects(addPlayer(db, league.id, b.id, "p-x", { season: SEASON, via: "free_agent" }), (e: any) => e.code === "player_owned");
  assert.deepEqual((await draftHeldRows(db, league.id)).map((r) => r.playerId), ["p-x"]);
});

test("PD1: the fill seats the drafting team once the draft ends", async () => {
  const { db, league, franchises: [a, b] } = await seed();
  const draft = await draftOf(db, league, [a, b], "supplemental", 1);
  await pick(db, draft, 1, a, "p-x");
  await assert.rejects(addPlayer(db, league.id, b.id, "p-x", { season: SEASON, via: "free_agent" }), (e: any) => e.code === "player_owned");
  await pick(db, draft, 2, b, "p-z");
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  assert.deepEqual(await holdersOf(db, league.id, "p-x"), [a.id], "the drafting team has him, not the team that tried to add him");
  assert.deepEqual(await draftHeldRows(db, league.id), [], "a finished draft holds nobody");
});

test("PD1: a draft left running from before the last rollover holds nobody", async () => {
  const { db, league, franchises: [a, b] } = await seed();
  const draft = await draftOf(db, league, [a, b], "supplemental");
  await pick(db, draft, 1, a, "p-x");
  await db.update(hostedLeagues).set({ settings: { ...(league.settings as any), history: { lastRollover: { at: new Date(NOW + 86_400_000).toISOString() } } } }).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(await draftHoldersOf(db, league.id, "p-x"), []);
  await addPlayer(db, league.id, b.id, "p-x", { season: SEASON, via: "free_agent" });
});

test("PD1: with one copy a startup draft on the whole player universe cannot pick a player already on a roster", async () => {
  const { db, league, franchises: [a, b] } = await seed({ state: "predraft", settings: { season: { offseasonAdds: true } } });
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: b.id, playerId: "p-y", slot: "bench", acquiredVia: "free_agent" });
  const draft = await draftOf(db, league, [a, b], "startup");
  await assert.rejects(pick(db, draft, 1, a, "p-y"), (e: any) => e.code === "player_taken");
  await pick(db, draft, 1, a, "p-x");
});

test("PD1: a pick the fill still cannot seat is reported, and the keeper ledger leaves it out", async () => {
  // In season, so the draft fills its rosters at the end (rosterEngine.fillsRosterAtPick); a draft that fills pick by
  // pick refuses such a pick at once instead (draftFillByPick.test.ts).
  const { db, league, franchises: [a, b] } = await seed({ state: "in_season" });
  const draft = await draftOf(db, league, [a, b], "startup", 1);
  await pick(db, draft, 1, a, "p-x");
  // A roster row written around the engine (an old row, or a race the hold cannot see) puts him on B's roster.
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: b.id, playerId: "p-x", slot: "bench", acquiredVia: "free_agent" });
  await pick(db, draft, 2, b, "p-z");
  assert.deepEqual(await holdersOf(db, league.id, "p-x"), [b.id]);
  const audit = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "draft_picks_skipped")));
  assert.equal(audit.length, 1);
  assert.deepEqual((audit[0].payload as any).picks.map((k: any) => [k.pickNo, k.franchiseId, k.playerId]), [[1, a.id, "p-x"]]);
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((c: any) => c.body === "Pick 1 did not reach a roster: T2 already had Picked Player, so T1 is one player short. The commissioner can seat a player with Edit a Roster."), JSON.stringify(chat.map((c: any) => c.body)));
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const ledger = (after.settings as any)?.keeperLedger ?? {};
  assert.equal(ledger["p-x"], undefined, "no draft entry for a player the drafting team does not hold");
  assert.equal(ledger["p-z"]?.via, "draft", "a pick that landed is on the ledger as before");
});

test("PD1: a claim that reaches its run after a running draft picked the player says why, not \"player already rostered\"", async () => {
  const { db, league, franchises: [a, b] } = await seed();
  const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: b.id, playerId: "p-x", bid: 1, processAfterMs: NOW - 1000 });
  const draft = await draftOf(db, league, [a, b], "supplemental");
  await pick(db, draft, 1, a, "p-x");
  await processWaivers(db, league.id, [a.id, b.id], NOW);
  const [row] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, claim.id));
  assert.equal(row.status, "invalid");
  assert.equal(row.note, "Picked Player was picked in the draft under way and joins that team's roster when the draft ends.");
});
