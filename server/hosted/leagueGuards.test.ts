// test-isolation: own-process (failed when sharing a process with other hosted tests, Dec 2026: module state such as the schema probe outlives a file)
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { submitWaiverClaim, processWaivers, proposeTrade, acceptTrade, closeOffersPastDeadline, commissionerResolveTrade, cancelWaiverClaim, remindExpiringTrades, voteOnTrade } from "./transactionEngine";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { hostedNotifications } from "../../shared/models/hostedLeagues";
import { queueDynastyMove } from "./fun/dynastyMoves";
import { liftLegalityLockIfClean, teamLockRefusal } from "./legality";
import { dynastyRosterMove } from "./fun/rosterMove";
import { changeTradeBlock } from "./tradeBlock";
import { addPlayer } from "./rosterEngine";
import { DraftEngineError } from "./core/errors";
import { cantDropEntry, protectedPlayerIds, normalizeCantDrop, validateCantDrop, teamLockOf, tradeClosedMessage, teamLockMessage, teamLockBanner, commissionerPassesLock, lockGatedWrite } from "@shared/hosted/leagueGuards";
import { tradeEntryBlock, commissionerMayResolve, commissionerMayVeto, FOR_OTHERS_CLOSED_WARNING } from "@shared/hosted/trades";
import { BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";

const SEASON = 2027;
// Jul 15 2027, noon ET: before the default 2027 trade deadline.
const MIDSEASON = Date.UTC(2027, 6, 15, 16, 0, 0);
// Aug 10 2027: after it.
const PAST_DEADLINE = Date.UTC(2027, 7, 10, 16, 0, 0);
let uniq = 900;

async function seed(db: any, settings: any = {}, teams = 2) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Guards League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `grd-${uniq++}`, state: "in_season", settings: { faab: { budget: 100 }, ...settings },
  }).returning();
  const fs: any[] = [];
  // A third team is the commissioner's own.
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i === 2 ? "commish" : `u${i + 1}`, claimToken: `grd-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  return { league, franchises: fs };
}

test("can't-drop list: dates, normalizing and validation", () => {
  const settings = { cantDrop: { players: [{ playerId: "p1", until: "2027-06-30", note: "first-rounder" }, { playerId: "p2" }, { playerId: "p1" }] } };
  assert.ok(cantDropEntry(settings, "p1", "2027-06-30"), "protected through the last day");
  assert.equal(cantDropEntry(settings, "p1", "2027-07-01"), null, "free the day after");
  assert.ok(cantDropEntry(settings, "p2", "2030-01-01"), "no date means until removed");
  assert.deepEqual([...protectedPlayerIds(settings, "2027-07-01")], ["p2"]);
  assert.equal(validateCantDrop([{ playerId: "x", until: "June" }]), "Protected Through must be a date (YYYY-MM-DD)");
  assert.equal(validateCantDrop("nope"), "players must be a list");
  const next = normalizeCantDrop([{ playerId: "p2" }, { playerId: "p3", note: "  " }], [{ playerId: "p2", until: null, note: null, addedAt: "2027-01-01T00:00:00.000Z" }], "2027-05-01T00:00:00.000Z");
  assert.equal(next[0].addedAt, "2027-01-01T00:00:00.000Z", "keeps the original date for a player already on it");
  assert.equal(next[1].note, null);
});

test("team lock gate: reads the league id as the router does, decoded, and gives none for an id that does not decode (security audit, Dec 2026)", () => {
  // The router hands the route a decoded req.params.id, so the gate must look up that same league.
  assert.deepEqual(lockGatedWrite("/api/hosted/leagues/%32600016/keepers"), { leagueId: "2600016", path: "/api/hosted/leagues/%32600016/keepers" });
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600%3016/roster/park")?.leagueId, "2600016");
  assert.equal(lockGatedWrite("/API/Hosted/Leagues/%32600016/WAIVERS/order/")?.leagueId, "2600016");
  assert.equal(lockGatedWrite("/api/hosted/leagues/%32600016/WAIVERS/order")?.path, "/api/hosted/leagues/%32600016/waivers/order");
  // The id keeps the case the route reads.
  assert.equal(lockGatedWrite("/api/hosted/leagues/AbCd-12/lineup")?.leagueId, "AbCd-12");
  // A malformed encoding is still a gated write, with no league to look up: the gate refuses it.
  assert.deepEqual(lockGatedWrite("/api/hosted/leagues/%E0%A4%A/keepers"), { leagueId: null, path: "/api/hosted/leagues/%e0%a4%a/keepers" });
  // The router does not decode the rest of the path, so neither does the gate: this reaches no route.
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600016/keeper%73"), null);
});

test("trade closed message names the deadline and the reopening", () => {
  assert.equal(tradeClosedMessage({ phase: "playoffs", deadline: "2027-07-31" }, "2027-11-01"), "The trade deadline (Jul 31, 2027) has passed. Trades reopen Nov 1, 2027.");
  assert.equal(tradeClosedMessage({ phase: "complete", deadline: "2027-07-31" }, null), "Trades are closed for the season.");
});

test("can't-drop: a claim cannot name a protected drop; the commissioner can; a claim made before the protection goes invalid at the run", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { cantDrop: { players: [{ playerId: "keeper-1" }] } });
  const [fA] = franchises;
  await addPlayer(db, league.id, fA.id, "keeper-1", { season: SEASON });
  await addPlayer(db, league.id, fA.id, "bench-1", { season: SEASON });
  await assert.rejects(
    submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-1", dropPlayerId: "keeper-1", bid: 1, processAfterMs: MIDSEASON }),
    (e: DraftEngineError) => e.code === "cant_drop" && /can't-drop list/.test(e.message),
  );
  const byCommish = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-1", dropPlayerId: "keeper-1", bid: 1, processAfterMs: MIDSEASON, byCommissioner: true });
  assert.ok(byCommish.id);

  // bench-1 goes on the list after a claim that drops him was made.
  const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-2", dropPlayerId: "bench-1", bid: 1, processAfterMs: MIDSEASON });
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, cantDrop: { players: [{ playerId: "keeper-1" }, { playerId: "bench-1" }] } } }).where(eq(hostedLeagues.id, league.id));
  await processWaivers(db, league.id, [fA.id], MIDSEASON + 1000);
  const [after] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, claim.id));
  assert.equal(after.status, "invalid");
  const still = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "bench-1")));
  assert.equal(still.length, 1, "the protected player stays");
});

test("can't-drop: a trade can move a protected player but not drop him", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { cantDrop: { players: [{ playerId: "keep-a" }] } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "keep-a", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "star-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "keep-a" },
    { from: fB.id, to: fA.id, kind: "player", playerId: "star-b" },
  ] });
  assert.ok(t.id, "trading a protected player is allowed");
  await assert.rejects(
    proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, nowMs: MIDSEASON, assets: [
      { from: fB.id, to: fA.id, kind: "player", playerId: "star-b" },
      { from: fA.id, to: fA.id, kind: "drop", playerId: "keep-a" },
    ] }),
    (e: DraftEngineError) => e.code === "cant_drop",
  );
});

test("team lock: a locked team cannot propose, be offered or accept a trade, or claim", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
  const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "a1" },
    { from: fB.id, to: fA.id, kind: "player", playerId: "b1" },
  ] });
  const locks = { [fB.id]: { at: "2027-07-14T00:00:00.000Z", by: "commish", note: "unpaid dues" } };
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, teamLocks: locks } }).where(eq(hostedLeagues.id, league.id));
  assert.equal(teamLockOf({ teamLocks: locks }, fB.id)?.note, "unpaid dues");
  await assert.rejects(acceptTrade(db, offer.id, fB.id, MIDSEASON), (e: DraftEngineError) => e.code === "team_locked" && /unpaid dues/.test(e.message));
  await assert.rejects(
    proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }] }),
    (e: DraftEngineError) => e.code === "team_locked",
  );
  await assert.rejects(
    submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-9", bid: 0, processAfterMs: MIDSEASON }),
    (e: DraftEngineError) => e.code === "team_locked",
  );
});

test("TRADE-2: For Other Teams skips the gates only between other teams; the commissioner's own deal runs every gate", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { calendar: { tradeDeadline: "2027-07-31" } }, 3);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "c1", { season: SEASON });
  // Between two other teams, past the deadline: it goes out, with the warning that nobody can accept it.
  const others = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, byCommissioner: true, nowMs: PAST_DEADLINE, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b1" }] });
  assert.equal((others as any).warning, FOR_OTHERS_CLOSED_WARNING);
  // The commissioner's own team in the deal: the deadline holds.
  await assert.rejects(
    proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, byCommissioner: true, nowMs: PAST_DEADLINE, assets: [{ from: fC.id, to: fA.id, kind: "player", playerId: "c1" }, { from: fA.id, to: fC.id, kind: "player", playerId: "a1" }] }),
    (e: DraftEngineError) => e.code === "trade_closed",
  );
  // And so does a partner's lock; before the deadline the lock alone refuses it.
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, calendar: { tradeDeadline: "2027-07-31" }, teamLocks: { [fB.id]: { at: "2027-07-14T00:00:00.000Z", by: "commish", note: "unpaid dues" } } } }).where(eq(hostedLeagues.id, league.id));
  await assert.rejects(
    proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, byCommissioner: true, nowMs: MIDSEASON, assets: [{ from: fC.id, to: fB.id, kind: "player", playerId: "c1" }, { from: fB.id, to: fC.id, kind: "player", playerId: "b1" }] }),
    (e: DraftEngineError) => e.code === "team_locked",
  );
  // The commissioner can still make a deal for two other teams, a locked one included, with no warning while trading is open.
  const forced = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, byCommissioner: true, nowMs: MIDSEASON, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }] });
  assert.ok(forced.id);
  assert.equal((forced as any).warning, undefined);
});

test("TRADE-2: a For Other Teams offer sent while trading is closed waits for trades to reopen; the deadline sweep closes only offers that were open when it passed", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { calendar: { tradeDeadline: "2027-07-31" } }, 3);
  const [fA, fB, fC] = franchises;
  for (const [f, p] of [[fA, "a1"], [fB, "b1"], [fA, "a2"], [fB, "b2"]] as const) await addPlayer(db, league.id, f.id, p, { season: SEASON });
  const before = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b1" }] });
  const sentClosed = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, byCommissioner: true, nowMs: PAST_DEADLINE, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a2" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b2" }] });
  assert.equal((sentClosed as any).warning, FOR_OTHERS_CLOSED_WARNING);
  assert.deepEqual(await closeOffersPastDeadline(db, league.id, PAST_DEADLINE + 3_600_000), { closed: 1 });
  const status = async (id: string) => (await db.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0].status;
  assert.equal(await status(before.id), "expired", "open when the deadline passed: closed");
  assert.equal(await status(sentClosed.id), "offered", "sent while closed, as the warning said: still waiting for trades to reopen");
});

test("TRADE-6: a commissioner who runs a team in the deal cannot approve or veto it", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { trades: { review: "commissioner" } }, 3);
  const [fA, , fC] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "c1", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, nowMs: MIDSEASON, assets: [{ from: fC.id, to: fA.id, kind: "player", playerId: "c1" }, { from: fA.id, to: fC.id, kind: "player", playerId: "a1" }] });
  const r = await acceptTrade(db, t.id, fA.id, MIDSEASON + 1000);
  assert.equal(r.status, "accepted");
  for (const action of ["approve", "veto"] as const) {
    await assert.rejects(commissionerResolveTrade(db, t.id, action, "commish", MIDSEASON + 2000, league.id, "no reason"), (e: DraftEngineError) => e.code === "party_to_trade" && /co-commissioner who is not in the deal/.test(e.message));
  }
  // A commissioner outside the deal still decides it.
  const done = await commissionerResolveTrade(db, t.id, "veto", "someone-else", MIDSEASON + 3000, league.id, "lopsided");
  assert.equal(done.status, "vetoed");
  // The same rule decides the buttons.
  assert.equal(commissionerMayResolve({ accepted: true, underReview: true, blocked: false }, { isCommissioner: true, party: true }), false);
  assert.equal(commissionerMayResolve({ accepted: true, underReview: false, blocked: false }, { isCommissioner: true, party: false }), false, "a held trade with no review goes through on its own");
  assert.equal(commissionerMayResolve({ accepted: true, underReview: false, blocked: true }, { isCommissioner: true, party: false }), true, "a blocked one can be retried");
  assert.equal(commissionerMayVeto({ accepted: true }, { isCommissioner: true, party: false }), true, "a held trade can still be vetoed before it goes through");
  assert.equal(commissionerMayVeto({ accepted: true }, { isCommissioner: true, party: true }), false);
});

test("TRADE-19: offers close when the commissioner closes offseason trades, not only at the deadline", async () => {
  const { db } = await createTestDb();
  // Mid-October, past Season Ends: Offseason Mode, with trades open (the default).
  const OFFSEASON = Date.UTC(2027, 9, 15, 16, 0, 0);
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
  const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: OFFSEASON, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b1" }] });
  assert.deepEqual(await closeOffersPastDeadline(db, league.id, OFFSEASON), { closed: 0 });
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, season: { offseasonTrades: false } } }).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(await closeOffersPastDeadline(db, league.id, OFFSEASON), { closed: 1 });
  const [row] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, offer.id));
  assert.equal(row.status, "expired");
  assert.equal((row.payload as any).closedBy, "trades_closed");
});

test("TRADE-18: the proposer is reminded too before their offer expires", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
  await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, expiresAtMs: MIDSEASON + 6 * 3_600_000, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b1" }] });
  await remindExpiringTrades(db, MIDSEASON + 1000);
  const sent = (await db.select().from(hostedNotifications).where(eq(hostedNotifications.type, "trade_expiring"))).filter((n: any) => n.leagueId === league.id);
  assert.deepEqual(sent.map((n: any) => n.userId).sort(), ["u1", "u2"]);
  assert.equal((sent.find((n: any) => n.userId === "u1")!.payload as any).proposer, true);
});

test("TRADE-1, TRADE-10: one rule says why a manager cannot start a trade", () => {
  assert.equal(tradeEntryBlock({ settings: { bestBallLeague: { enabled: true } }, franchiseId: "f1" }), BEST_BALL_MOVES_CLOSED);
  assert.match(tradeEntryBlock({ settings: { teamLocks: { f1: { at: "x", by: "commish", note: "dues" } } }, franchiseId: "f1" })!, /^Your team is locked by the commissioner \(dues\)/);
  assert.equal(tradeEntryBlock({ settings: {}, franchiseId: "f1", window: { open: false, message: "Trades are closed in the offseason." } }), "Trades are closed in the offseason.");
  assert.equal(tradeEntryBlock({ settings: {}, franchiseId: "f1", window: { open: false, phase: "trade_frozen", deadline: "2027-07-31" } }), "The trade deadline (Jul 31, 2027) has passed.");
  assert.equal(tradeEntryBlock({ settings: {}, franchiseId: "f1", window: { open: true } }), null);
});

test("WAIV-2, WAIV-15: the lock's words name what locked the team", () => {
  const legality = { at: "x", by: "legality", note: "Illegal roster" };
  assert.match(teamLockMessage(null, legality, true), /^Your team is locked until its roster is legal\./);
  assert.deepEqual(teamLockBanner({ at: "x", by: "guillotine", note: "Eliminated in Period 3", period: 3 }, true), { title: "Cut From the Guillotine.", body: "Your team was cut in Period 3. Its season is over." });
  assert.equal(teamLockBanner(legality).title, "Illegal Roster.");
  const commish = teamLockBanner({ at: "x", by: "commish", note: "unpaid dues" });
  assert.equal(commish.title, "Team Locked by the Commissioner.");
  assert.match(commish.body, /^unpaid dues\. .*until it is unlocked\.$/);
});

test("WAIV-15: a claim from a locked team fails with the lock's own reason", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA] = franchises;
  const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-1", bid: 1, processAfterMs: MIDSEASON });
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, teamLocks: { [fA.id]: { at: "x", by: "legality", note: "Illegal roster" } } } }).where(eq(hostedLeagues.id, league.id));
  await processWaivers(db, league.id, [fA.id], MIDSEASON + 1000);
  const [after] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, claim.id));
  assert.equal(after.status, "invalid");
  assert.match(String(after.note), /locked until its roster is legal/);
});

test("WAIV-11: cancelling a queued next-day move posts a line beside the one that announced it, where the league can read both", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { waivers: { pendingVisibleTo: "all" } });
  const [fA] = franchises;
  await addPlayer(db, league.id, fA.id, "keep-1", { season: SEASON });
  const q = await queueDynastyMove(db, league, { id: fA.id, name: fA.name }, { drop: "keep-1" }, MIDSEASON, { names: async () => ({ "keep-1": "Pat Keeper" }) });
  assert.equal(q.problem, null);
  await cancelWaiverClaim(db, { leagueId: league.id, claimId: q.body!.claimId, actor: { userId: "u1", franchiseIds: [fA.id], isCommissioner: false } as any, nowMs: MIDSEASON + 1000 });
  const lines = (await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((r: any) => r.body);
  assert.ok(lines.some((l: string) => /T1 dropped Pat Keeper; the move takes effect/.test(l)), lines.join(" | "));
  // The cancel reads names from the players table, which this test leaves empty.
  assert.ok(lines.some((l: string) => /^T1 cancelled its queued move \(dropped .+\), so it will not take effect\.$/.test(l)), lines.join(" | "));
});


test("trade deadline: proposing after it fails with a clear message, and open offers close", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { calendar: { tradeDeadline: "2027-07-31" } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
  const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "a1" },
    { from: fB.id, to: fA.id, kind: "player", playerId: "b1" },
  ] });
  await assert.rejects(
    proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: PAST_DEADLINE, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a1" }] }),
    (e: DraftEngineError) => e.code === "trade_closed" && e.message.startsWith("The trade deadline (Jul 31, 2027) has passed."),
  );
  await assert.rejects(acceptTrade(db, offer.id, fB.id, PAST_DEADLINE), (e: DraftEngineError) => e.code === "trade_closed");
  assert.deepEqual(await closeOffersPastDeadline(db, league.id, MIDSEASON), { closed: 0 }, "nothing closes before the deadline");
  assert.deepEqual(await closeOffersPastDeadline(db, league.id, PAST_DEADLINE), { closed: 1 });
  const [row] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, offer.id));
  assert.equal(row.status, "expired");
  assert.equal((row.payload as any).closedBy, "trade_deadline");
  assert.deepEqual(await closeOffersPastDeadline(db, league.id, PAST_DEADLINE), { closed: 0 }, "idempotent");
});

test("WAIV-14: a sweep lock on a roster that is legal again comes off at once; a commissioner lock never does", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, legality: { enforcement: { roster_over: "lock_team" } }, teamLocks: {
    [fA.id]: { at: "2027-07-14T00:00:00.000Z", by: "legality", note: "Illegal roster" },
    [fB.id]: { at: "2027-07-14T00:00:00.000Z", by: "commish", note: "unpaid dues" },
  } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal(await liftLegalityLockIfClean(db, league.id, fB.id, MIDSEASON), false, "the commissioner's lock stays");
  assert.equal(await liftLegalityLockIfClean(db, league.id, fA.id, MIDSEASON), true);
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(teamLockOf(after.settings, fA.id), null);
  assert.equal(teamLockOf(after.settings, fB.id)?.note, "unpaid dues");
  const lines = (await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((r: any) => r.body);
  assert.ok(lines.includes("T1's roster is legal again, so the lock is lifted."), lines.join(" | "));
  assert.equal(await liftLegalityLockIfClean(db, league.id, fA.id, MIDSEASON), false, "nothing left to lift");
});

test("ME3: a locked team's add, drop and trade block are refused inside the engine, whichever surface calls it (Discord /claim, /block)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, teamLocks: { [fA.id]: { at: "2027-07-14T00:00:00.000Z", by: "commish", note: "unpaid dues" } } } }).where(eq(hostedLeagues.id, league.id));
  const [fresh] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const locked = (e: DraftEngineError) => e.code === "team_locked" && /unpaid dues/.test(e.message);
  await assert.rejects(dynastyRosterMove(db, fresh, { id: fA.id, name: fA.name }, "u1", { add: "fa-1", drop: null }, { byCommissioner: false }), locked);
  await assert.rejects(dynastyRosterMove(db, fresh, { id: fA.id, name: fA.name }, "u1", { add: null, drop: "a1" }, { byCommissioner: false }), locked);
  await assert.rejects(changeTradeBlock(db, fresh, { id: fA.id, name: fA.name }, "u1", { add: ["a1"] }), locked);
  // The commissioner working on that team's roster is not held by its lock; another team is not held either.
  await dynastyRosterMove(db, fresh, { id: fA.id, name: fA.name }, "commish", { add: null, drop: "a1" }, { byCommissioner: true }).catch((e: DraftEngineError) => assert.notEqual(e.code, "team_locked"));
  const block = await changeTradeBlock(db, fresh, { id: fB.id, name: fB.name }, "u2", { wants: "A closer" });
  assert.equal(block.wants, "A closer");
});

test("a lock refusal names the team when a commissioner acts for someone else's, and says Your team on their own", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, {}, 3);
  const [fA, , mine] = franchises;
  const at = "2027-07-14T00:00:00.000Z";
  const move = "/api/hosted/leagues/x/fun/roster/move";
  const cut = { id: league.id, commissionerUserId: "commish", settings: { guillotine: { enabled: true }, guillotineCuts: [{ franchiseId: fA.id, period: 2, cutAt: at }, { franchiseId: mine.id, period: 3, cutAt: at }] } };
  assert.match((await teamLockRefusal(db, cut, fA, true, move, { add: "p1" }, "commish"))!.error, /^T1 was cut/);
  assert.match((await teamLockRefusal(db, cut, mine, true, move, { add: "p1" }, "commish"))!.error, /^Your team was cut/);
  assert.match((await teamLockRefusal(db, cut, fA, false, move, { add: "p1" }, "u1"))!.error, /^Your team was cut/);
});

test("ME4: a commissioner passes only a commissioner's lock they set or, as owner, any commissioner's lock; never a guillotine cut, a sweep lock, or the owner's lock on a co-commissioner", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, {}, 3);
  const [fA, fB, mine] = franchises; // mine is the commissioner's own team
  const at = "2027-07-14T00:00:00.000Z";
  const move = "/api/hosted/leagues/x/fun/roster/move";
  const settingsWith = (s: any) => ({ faab: { budget: 100 }, commissioners: { co: ["u2"] }, ...s });
  const asLeague = (s: any) => ({ id: league.id, commissionerUserId: "commish", settings: settingsWith(s) });
  // Pinned (appApiActions.routes.test.ts): the commissioner's own lock on their own team does not hold them.
  assert.equal(await teamLockRefusal(db, asLeague({ teamLocks: { [mine.id]: { at, by: "commish", note: null } } }), mine, true, move, { add: "p1" }, "commish"), null);
  // The owner passes a lock a co-commissioner set on the owner's team.
  assert.equal(await teamLockRefusal(db, asLeague({ teamLocks: { [mine.id]: { at, by: "u2", note: null } } }), mine, true, move, { add: "p1" }, "commish"), null);
  // A co-commissioner (u2 runs T2) locked by the owner is held like any manager.
  const coLocked = await teamLockRefusal(db, asLeague({ teamLocks: { [fB.id]: { at, by: "commish", note: "unpaid dues" } } }), fB, true, move, { add: "p1" }, "u2");
  assert.equal(coLocked?.code, "team_locked");
  // A co-commissioner's own lock on their own team does not hold them.
  assert.equal(await teamLockRefusal(db, asLeague({ teamLocks: { [fB.id]: { at, by: "u2", note: null } } }), fB, true, move, { add: "p1" }, "u2"), null);
  // A guillotine cut holds the commissioner's own team.
  const cut = asLeague({ guillotine: { enabled: true }, guillotineCuts: [{ franchiseId: mine.id, period: 3, cutAt: at }] });
  assert.equal((await teamLockRefusal(db, cut, mine, true, move, { add: "p1" }, "commish"))?.code, "team_locked");
  // The sweep's lock holds the commissioner's add too; its fixes still go through.
  await db.update(hostedLeagues).set({ settings: settingsWith({ legality: { enforcement: { roster_over: "lock_team" } }, teamLocks: { [mine.id]: { at, by: "legality", note: null } } }) }).where(eq(hostedLeagues.id, league.id));
  await addPlayer(db, league.id, mine.id, "m1", { season: SEASON });
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(await teamLockRefusal(db, lg, mine, true, move, { drop: "m1" }, "commish"), null);
  assert.equal(commissionerPassesLock({ at, by: "legality", note: null }, lg, "commish"), false, "an add meets the sweep lock like any manager's");
  // And inside the engine: the commissioner's own cut team cannot add a free agent.
  await db.update(hostedLeagues).set({ settings: cut.settings }).where(eq(hostedLeagues.id, league.id));
  const [cutLeague] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await assert.rejects(dynastyRosterMove(db, cutLeague, { id: mine.id, name: mine.name }, "commish", { add: "fa-1", drop: null }, { byCommissioner: false }), (e: DraftEngineError) => e.code === "team_locked");
  void fA;
});

test("ME6: co-managers count in the conflict checks: resolving, trading with yourself and voting", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb({ coManagers: true });
  const coManage = (leagueId: string, franchiseId: string, userId: string) => db.execute(sql`insert into hosted_team_managers (league_id, franchise_id, user_id, added_by) values (${leagueId}::uuid, ${franchiseId}::uuid, ${userId}, 'test')`);
  const swap = (a: any, b: any, pa: string, pb: string) => [{ from: a.id, to: b.id, kind: "player" as const, playerId: pa }, { from: b.id, to: a.id, kind: "player" as const, playerId: pb }];

  // A commissioner with no team of their own who co-manages T1 does not decide a T1 trade.
  { const { league, franchises: [fA, fB] } = await seed(db, { trades: { review: "commissioner" } }, 2);
    await coManage(league.id, fA.id, "commish");
    await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
    await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
    const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, nowMs: MIDSEASON, assets: swap(fB, fA, "b1", "a1") });
    assert.equal((await acceptTrade(db, t.id, fA.id, MIDSEASON + 1000)).status, "accepted");
    await assert.rejects(commissionerResolveTrade(db, t.id, "approve", "commish", MIDSEASON + 2000, league.id), (e: DraftEngineError) => e.code === "party_to_trade");
  }
  // Someone who owns T1 and co-manages T2 cannot trade T1 with T2.
  { const { league, franchises: [fA, fB] } = await seed(db, {}, 2);
    await coManage(league.id, fB.id, "u1");
    await addPlayer(db, league.id, fA.id, "a2", { season: SEASON });
    await addPlayer(db, league.id, fB.id, "b2", { season: SEASON });
    await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: swap(fA, fB, "a2", "b2") }), (e: DraftEngineError) => e.code === "self_trade");
  }
  // T3's owner, who also co-manages T1, does not vote on a T1 trade.
  { const { league, franchises: [fA, fB, fC] } = await seed(db, { trades: { review: "vote", votesToVeto: 1 } }, 3);
    await coManage(league.id, fA.id, fC.userId);
    await addPlayer(db, league.id, fA.id, "a3", { season: SEASON });
    await addPlayer(db, league.id, fB.id, "b3", { season: SEASON });
    const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, nowMs: MIDSEASON, assets: swap(fB, fA, "b3", "a3") });
    assert.equal((await acceptTrade(db, t.id, fA.id, MIDSEASON + 1000)).status, "accepted");
    await assert.rejects(voteOnTrade(db, t.id, fC.id, "veto", MIDSEASON + 2000, league.id, fC.userId), (e: DraftEngineError) => e.code === "not_allowed");
  }
});
