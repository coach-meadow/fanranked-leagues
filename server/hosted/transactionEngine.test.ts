import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import {
  faabRemaining, submitWaiverClaim, processWaivers,
  proposeTrade, acceptTrade, commissionerResolveTrade, voteOnTrade,
  withdrawTrade, expireTrades, remindExpiringTrades, processAllTradeWindows,
  faabByTeam, rosterPreview, tradeHolds, proposeTradeGroup, editTrade, processInstantAdds,
  editWaiverClaim, cancelWaiverClaim,
  counterTrade, declineTrade, closeMovedOffers, dropAndCloseOffers, acceptDropsNeeded, overLimitMessage, processTradeWindows,
} from "./transactionEngine";
import { hostedTradesV2 } from "../../shared/models/hostedTradesV2";
import { hostedTransactions, hostedTrades } from "../../shared/models/hostedTransactions";
import { hostedNotifications, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedCapLedger } from "../../shared/models/hostedRosters";
import { generatePicks, listPicks } from "./picks";
import { setDraftOrder } from "./draftOrder";
import { resetSchemaProbe } from "./schemaProbe";
import { sql } from "drizzle-orm";
import { addPlayer, capSummary } from "./rosterEngine";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { DROP_NOTE, INSTANT_NOTE } from "@shared/hosted/waivers";
import { DraftEngineError } from "./core/errors";
import { visibleTransactions } from "./transactions";
import { acceptAndSettle, settleTrade, settleTrades } from "./testTrades";
import { and, eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
let uniq = 500;

async function seed(db: any, settings: any = { faab: { budget: 100 } }, teams = 3) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Txn League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `txn-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`,
      claimToken: `txn-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

test("FAAB: budget default, bids validated, remaining reflects ledger", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  assert.equal(await faabRemaining(db, league.id, franchises[0].id), 100);
  await assert.rejects(
    submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchises[0].id, playerId: "fa-1", bid: 150 }),
    (e: DraftEngineError) => e.code === "insufficient_faab",
  );
  await assert.rejects(
    submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchises[0].id, playerId: "fa-1", bid: -5 }),
    (e: DraftEngineError) => e.code === "bad_bid",
  );
});

test("processWaivers: highest bid wins, ties break by FAAB then priority, losers lost, ledger debited", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;

  // fC has spent 40 already (ledger), so on equal bids fA/fB outrank fC by remaining.
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fC.id, playerId: "spent-marker", bid: 40, processAfterMs: NOW - 1000 });
  await processWaivers(db, league.id, [fA.id, fB.id, fC.id], NOW - 500);

  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-star", bid: 30, processAfterMs: NOW });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-star", bid: 45, processAfterMs: NOW });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fC.id, playerId: "fa-star", bid: 45, processAfterMs: NOW });

  const result = await processWaivers(db, league.id, [fC.id, fB.id, fA.id], NOW + 1000);
  // fB and fC tie at 45; fB has 100 remaining vs fC 60 -> fB wins.
  assert.deepEqual(result.awarded, [{ playerId: "fa-star", franchiseId: fB.id, bid: 45 }]);
  assert.equal(await faabRemaining(db, league.id, fB.id), 55);
  const [roster] = await db.select().from(hostedRosters).where(and(
    eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "fa-star"),
  ));
  assert.equal(roster.franchiseId, fB.id);
  assert.equal(roster.acquiredVia, "waiver");
});

test("processWaivers: drop-if-won executes, invalid claims flagged, $0 bids priority-break", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "droppable", { season: SEASON });

  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-2", dropPlayerId: "droppable", bid: 0, processAfterMs: NOW });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-2", bid: 0, processAfterMs: NOW });

  // Priority worst-first: fB ahead of fA -> fB wins the $0 tie.
  const r = await processWaivers(db, league.id, [fB.id, fA.id], NOW + 1);
  assert.equal(r.awarded[0].franchiseId, fB.id);
  // fA's claim lost; droppable stays rostered (drop only executes on a win).
  const [dropRow] = await db.select().from(hostedRosters).where(and(
    eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "droppable"),
  ));
  assert.ok(dropRow);

  // fA wins a different player with a drop attached: drop executes.
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-3", dropPlayerId: "droppable", bid: 5, processAfterMs: NOW });
  await processWaivers(db, league.id, [fB.id, fA.id], NOW + 2);
  const dropAfter = await db.select().from(hostedRosters).where(and(
    eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "droppable"),
  ));
  assert.equal(dropAfter.length, 0);
});

test("processWaivers: outside FAAB the waiver number decides, FAAB left never counts, and claims carry no bid", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  // While the league is FAAB, fB spends 40, so fA has more FAAB left.
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "spent-marker", bid: 40, processAfterMs: NOW - 1000 });
  await processWaivers(db, league.id, [fA.id, fB.id], NOW - 500);
  assert.equal(await faabRemaining(db, league.id, fB.id), 60);
  // The league switches to a rolling priority list.
  await db.update(hostedLeagues).set({ settings: { ...(league.settings as any), waivers: { mode: "rolling" } } }).where(eq(hostedLeagues.id, league.id));

  const cA = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-contested", bid: 25, processAfterMs: NOW });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-contested", bid: 0, processAfterMs: NOW });
  assert.equal(Number(cA.bid), 0, "a priority league's claim carries no bid");

  // fB holds waiver #1: it wins though fA has more FAAB left, and nobody is charged.
  const r = await processWaivers(db, league.id, [fB.id, fA.id], NOW + 1000);
  assert.deepEqual(r.awarded, [{ playerId: "fa-contested", franchiseId: fB.id, bid: 0 }]);
  assert.equal(await faabRemaining(db, league.id, fA.id), 100);
  assert.equal(await faabRemaining(db, league.id, fB.id), 60);
});

test("trades: propose validates ownership; accept by all executes atomic multi-asset swap", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, {
    faab: { budget: 100 },
    cap: { enabled: true, total: 200 },
  });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "star-a", { salary: 30, season: SEASON });
  await addPlayer(db, league.id, fB.id, "star-b", { salary: 10, season: SEASON });
  const [pick] = await db.insert(hostedDraftPicks).values({
    leagueId: league.id, season: 2028, round: 1,
    originalFranchiseId: fB.id, currentFranchiseId: fB.id,
  }).returning();

  // A gives star-a; B gives star-b + 2028 1st + $20 FAAB.
  const trade = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: fA.id,
    assets: [
      { from: fA.id, to: fB.id, kind: "player", playerId: "star-a" },
      { from: fB.id, to: fA.id, kind: "player", playerId: "star-b" },
      { from: fB.id, to: fA.id, kind: "pick", pickId: pick.id },
      { from: fB.id, to: fA.id, kind: "faab", amount: 20 },
    ],
  });
  const res = await acceptTrade(db, trade.id, fB.id, NOW);
  // The trade waits for the day boundary, so nothing has moved yet.
  assert.equal(res.status, "accepted");
  assert.equal((res as any).heldFor, "day");
  assert.equal((await db.select().from(hostedRosters).where(eq(hostedRosters.playerId, "star-a")))[0].franchiseId, fA.id);
  assert.equal(await settleTrade(db, trade.id, NOW), "executed");

  const rosters = await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const byPlayer = Object.fromEntries(rosters.map((r: any) => [r.playerId, r.franchiseId]));
  assert.equal(byPlayer["star-a"], fB.id);
  assert.equal(byPlayer["star-b"], fA.id);
  const [movedPick] = await db.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, pick.id));
  assert.equal(movedPick.currentFranchiseId, fA.id);
  assert.equal((movedPick.provenance as any[]).length, 1);
  assert.equal(await faabRemaining(db, league.id, fA.id), 120);
  assert.equal(await faabRemaining(db, league.id, fB.id), 80);
  // Contracts moved with the players: cap salaries follow.
  const aCap = await capSummary(db, league.id, fA.id, SEASON);
  assert.equal(aCap.salaries, 10); // star-b's contract
});

test("trades: ownership re-validated at execution; stale trades fail cleanly", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "flip", { season: SEASON });
  const t1 = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: fA.id,
    assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "flip" }],
  });
  // Meanwhile the player moves to fC through another executed trade.
  const t2 = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: fA.id,
    assets: [{ from: fA.id, to: fC.id, kind: "player", playerId: "flip" }],
  });
  await acceptAndSettle(db, t2.id, fC.id, NOW);
  // Trade engine plan 1.5: the executed deal closed the stale offer, so accepting it is a bad state.
  const [stale] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, t1.id));
  assert.equal(stale.status, "closed");
  await assert.rejects(
    acceptTrade(db, t1.id, fB.id, NOW + 1000),
    (e: DraftEngineError) => e.code === "bad_state",
  );
});

test("trades: commissioner review model parks accepted trades; veto and approve both work; expiry enforced", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, trades: { review: "commissioner" } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-x", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-y", { season: SEASON });

  const trade = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: fA.id,
    assets: [
      { from: fA.id, to: fB.id, kind: "player", playerId: "p-x" },
      { from: fB.id, to: fA.id, kind: "player", playerId: "p-y" },
    ],
  });
  const res = await acceptTrade(db, trade.id, fB.id, NOW);
  assert.equal(res.status, "accepted"); // parked for review
  const veto = await commissionerResolveTrade(db, trade.id, "veto", "commish", NOW + 1000, undefined, "not even close");
  assert.equal(veto.status, "vetoed");

  // Second identical trade, approved this time.
  const trade2 = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: fA.id,
    assets: [
      { from: fA.id, to: fB.id, kind: "player", playerId: "p-x" },
      { from: fB.id, to: fA.id, kind: "player", playerId: "p-y" },
    ],
  });
  await acceptTrade(db, trade2.id, fB.id, NOW + 2000);
  const ok = await commissionerResolveTrade(db, trade2.id, "approve", "commish", NOW + 3000);
  assert.equal(ok.status, "accepted");
  assert.equal(await settleTrade(db, trade2.id, NOW + 3000), "executed");
});

test("trades: proposing an asset you do not own fails at propose time", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await assert.rejects(
    proposeTrade(db, {
      leagueId: league.id, proposerFranchiseId: fA.id,
      assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "ghost" }],
    }),
    (e: DraftEngineError) => e.code === "asset_not_owned",
  );
});

test("trades: resolve and vote refuse a trade from another league (hardening plan 0.3)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, trades: { review: "commissioner" } });
  const { league: other, franchises: otherFranchises } = await seed(db, { faab: { budget: 100 }, trades: { review: "vote" } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-x", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-y", { season: SEASON });
  const trade = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: fA.id,
    assets: [
      { from: fA.id, to: fB.id, kind: "player", playerId: "p-x" },
      { from: fB.id, to: fA.id, kind: "player", playerId: "p-y" },
    ],
  });
  await acceptTrade(db, trade.id, fB.id, NOW);
  await assert.rejects(
    commissionerResolveTrade(db, trade.id, "approve", "outsider", NOW + 1000, other.id),
    (e: DraftEngineError) => e.code === "not_found",
  );
  await assert.rejects(
    voteOnTrade(db, trade.id, otherFranchises[0].id, "veto", NOW + 1000, other.id),
    (e: DraftEngineError) => e.code === "not_found",
  );
  const ok = await commissionerResolveTrade(db, trade.id, "approve", "commish", NOW + 2000, league.id);
  assert.equal(ok.status, "accepted");
  assert.equal(await settleTrade(db, trade.id, NOW + 2000), "executed");
});

test("a bid that is not a number is refused (hardening plan 1.2)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  await assert.rejects(
    submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchises[0].id, playerId: "fa-9", bid: Number("x") }),
    (e: DraftEngineError) => e.code === "bad_bid",
  );
});

// ── Trade engine plan, phase 0 ──────────────────────────────────────────────

const ledgerRowsFor = async (db: any, tradeId: string) =>
  db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'tradeId' = ${tradeId}`);
const notesOf = async (db: any, type: string) =>
  db.select().from(hostedNotifications).where(eq(hostedNotifications.type, type));

test("phase 0: a trade writes exactly one ledger row and one transition per step", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, trades: { review: "commissioner" } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
  ] });
  await acceptTrade(db, trade.id, fB.id, NOW);
  await commissionerResolveTrade(db, trade.id, "approve", "commish", NOW + 1000);
  await settleTrade(db, trade.id, NOW + 1000);
  const rows = await ledgerRowsFor(db, trade.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "executed");
  // A vetoed trade also leaves one row.
  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, assets: [
    { from: fB.id, to: fA.id, kind: "player", playerId: "p-1" }, { from: fA.id, to: fB.id, kind: "player", playerId: "p-2" },
  ] });
  await acceptTrade(db, t2.id, fA.id, NOW + 2000);
  await commissionerResolveTrade(db, t2.id, "veto", "commish", NOW + 3000, undefined, "not even close");
  const rows2 = await ledgerRowsFor(db, t2.id);
  assert.equal(rows2.length, 1);
  assert.equal(rows2[0].status, "rejected");
});

test("phase 0: offers past their deadline expire on the sweep and can no longer be accepted", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, expiresAtMs: NOW + 1000, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
  ] });
  assert.deepEqual(await expireTrades(db, NOW), { expired: 0 });
  assert.deepEqual(await expireTrades(db, NOW + 2000), { expired: 1 });
  assert.deepEqual(await expireTrades(db, NOW + 3000), { expired: 0 });
  await assert.rejects(acceptTrade(db, trade.id, fB.id, NOW + 4000), (e: DraftEngineError) => e.code === "bad_state");
  const rows = await ledgerRowsFor(db, trade.id);
  assert.equal(rows[0].status, "expired");
  assert.equal((await notesOf(db, "trade_expired")).length, 2);
});

test("phase 0: only the proposer can withdraw an open offer; the other side hears", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
  ] });
  await assert.rejects(withdrawTrade(db, trade.id, fB.id, NOW), (e: DraftEngineError) => e.code === "not_allowed");
  assert.deepEqual(await withdrawTrade(db, trade.id, fA.id, NOW), { status: "withdrawn" });
  await assert.rejects(withdrawTrade(db, trade.id, fA.id, NOW), (e: DraftEngineError) => e.code === "bad_state");
  const rows = await ledgerRowsFor(db, trade.id);
  assert.equal(rows[0].status, "rejected");
  assert.equal((rows[0].review as any).reason, "withdrawn");
  const notes = await notesOf(db, "trade_withdrawn");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].userId, "u2");
});

test("phase 0: in a three-team deal the second acceptance tells the others who is still out", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-b", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "p-c", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-a" },
    { from: fB.id, to: fC.id, kind: "player", playerId: "p-b" },
    { from: fC.id, to: fA.id, kind: "player", playerId: "p-c" },
  ] });
  const r = await acceptTrade(db, trade.id, fB.id, NOW);
  assert.equal(r.status, "offered");
  assert.deepEqual((r as any).waitingOn, [fC.id]);
  const notes = await notesOf(db, "trade_accepted");
  assert.deepEqual(notes.map((n: any) => n.userId).sort(), ["u1", "u3"]);
  const done = await acceptAndSettle(db, trade.id, fC.id, NOW + 1000);
  assert.equal(done.status, "executed");
  const [row] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-b")));
  assert.equal(row.franchiseId, fC.id);
});

test("a team that already accepted and accepts again (a double tap) changes nothing and tells nobody twice", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "p-a2", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-b2", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "p-c2", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-a2" },
    { from: fB.id, to: fC.id, kind: "player", playerId: "p-b2" },
    { from: fC.id, to: fA.id, kind: "player", playerId: "p-c2" },
  ] });
  await acceptTrade(db, trade.id, fB.id, NOW);
  const [before] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id));
  const again = await acceptTrade(db, trade.id, fB.id, NOW + 60_000);
  assert.equal(again.status, "offered");
  assert.deepEqual((again as any).waitingOn, [fC.id]);
  assert.equal((await notesOf(db, "trade_accepted")).length, 2, "the first accept's two notices only");
  const [after] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id));
  assert.deepEqual((after.payload as any).acceptedAt, (before.payload as any).acceptedAt, "the first accept's time stands");
});

test("phase 0: the expiry reminder goes once to teams that have not answered, and to the proposer (TRADE-18)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, expiresAtMs: NOW + 6 * 3_600_000, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
  ] });
  assert.deepEqual(await remindExpiringTrades(db, NOW - 24 * 3_600_000), { reminded: 0 });
  assert.deepEqual(await remindExpiringTrades(db, NOW), { reminded: 1 });
  assert.deepEqual(await remindExpiringTrades(db, NOW + 1000), { reminded: 0 });
  const notes = await notesOf(db, "trade_expiring");
  assert.deepEqual(notes.map((n: any) => n.userId).sort(), ["u1", "u2"]);
  assert.equal((notes.find((n: any) => n.userId === "u1").payload as any).proposer, true);
});

// ── Trade engine plan, phase 1: FAAB by season, cap space by season, drops, holds, slot numbers ──

test("phase 1: next-season FAAB moves in its own season and this season is untouched", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" },
    { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
    { from: fA.id, to: fB.id, kind: "faab", amount: 30, season: SEASON + 1 },
    { from: fB.id, to: fA.id, kind: "faab", amount: 10 },
  ] });
  await acceptAndSettle(db, trade.id, fB.id, NOW);
  assert.equal(await faabRemaining(db, league.id, fA.id), 110);
  assert.equal(await faabRemaining(db, league.id, fB.id), 90);
  assert.equal(await faabRemaining(db, league.id, fA.id, SEASON + 1), 70);
  assert.equal(await faabRemaining(db, league.id, fB.id, SEASON + 1), 130);
  // Promising more than next season's budget is refused.
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "faab", amount: 80, season: SEASON + 1 }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-1" },
  ] }), (e: DraftEngineError) => e.code === "insufficient_faab");
  // Two seasons out is not a thing.
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "faab", amount: 5, season: SEASON + 2 }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-1" },
  ] }), (e: DraftEngineError) => e.code === "bad_trade");
  const byTeam = await faabByTeam(db, league.id);
  assert.equal(byTeam.teams.find((t) => t.franchiseId === fA.id)!.nextSeason, 70);
});

test("phase 1: cap space two seasons out lands in that season of the cap ledger only", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, cap: { enabled: true, total: 200 } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { salary: 10, season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { salary: 10, season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" },
    { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
    { from: fA.id, to: fB.id, kind: "cap_space", amount: 25, season: SEASON + 2 },
  ] });
  await acceptAndSettle(db, trade.id, fB.id, NOW);
  const rows = await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id));
  const capRows = rows.filter((r: any) => String(r.entryType).startsWith("cap_trade"));
  assert.equal(capRows.length, 2);
  assert.ok(capRows.every((r: any) => r.season === SEASON + 2));
  // Beyond the horizon is refused.
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [
    { from: fA.id, to: fB.id, kind: "cap_space", amount: 5, season: SEASON + 3 }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-1" },
  ] }), (e: DraftEngineError) => e.code === "bad_trade");
});

test("phase 1: a drop rides along only when the team would be over the ceiling, and executes inside the trade", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // Two active slots: a team at two players cannot take a 2-for-1 without a drop.
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, roster: { slots: { C: 1, BN: 1 } } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a-1", { season: SEASON });
  await addPlayer(db, league.id, fA.id, "a-2", { season: SEASON });
  await addPlayer(db, league.id, fA.id, "a-3", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-2", { season: SEASON });
  const two = [{ from: fA.id, to: fB.id, kind: "player", playerId: "a-1" }, { from: fA.id, to: fB.id, kind: "player", playerId: "a-2" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-1" }] as any[];
  // A drop nobody needs is refused.
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [...two, { from: fA.id, to: fA.id, kind: "drop", playerId: "a-3" }] }), (e: DraftEngineError) => e.code === "drop_not_needed");
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: two });
  const preview = await rosterPreview(db, league, two);
  assert.deepEqual(preview.find((r) => r.franchiseId === fB.id), { franchiseId: fB.id, active: 2, max: 2, after: 3, drops: 0 });
  // B accepts without a drop: refused as over the limit.
  await assert.rejects(acceptTrade(db, trade.id, fB.id, NOW), (e: DraftEngineError) => e.code === "full");
  // B accepts naming a drop: the drop happens inside the trade.
  const done = await acceptAndSettle(db, trade.id, fB.id, NOW, { drops: ["b-2"] });
  assert.equal(done.status, "executed");
  const rows = await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.deepEqual(rows.map((r: any) => [r.playerId, r.franchiseId === fA.id ? "A" : "B"]).sort(), [["a-1", "B"], ["a-2", "B"], ["a-3", "A"], ["b-1", "A"]]);
});

test("phase 1: holds list open offers per player, and an executed deal closes every other offer naming the player", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-b", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "p-c", { season: SEASON });
  const t1 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "p-a" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-b" }] });
  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [{ from: fA.id, to: fC.id, kind: "player", playerId: "p-a" }, { from: fC.id, to: fA.id, kind: "player", playerId: "p-c" }] });
  const holds = await tradeHolds(db, league.id);
  assert.equal(holds.players["p-a"].length, 2);
  assert.equal(holds.players["p-c"].length, 1);
  await acceptAndSettle(db, t1.id, fB.id, NOW);
  const [row] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, t2.id));
  assert.equal(row.status, "closed");
  assert.match(((row.payload as any).thread as any[]).at(-1).text, /Closed/);
  assert.equal((await notesOf(db, "trade_closed")).map((n: any) => n.userId).sort().join(","), "u1,u3");
  assert.deepEqual(Object.keys((await tradeHolds(db, league.id)).players), []);
});

test("phase 1: setting the draft order writes slot numbers and picks read 2027 1.03", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, { faab: { budget: 100 } }, 3);
  const ids = franchises.map((f: any) => f.id);
  await generatePicks(db, league.id, [SEASON], 2, "c");
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", mode: "slow", rounds: 2, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: ["r1", "r2", "r3"] } }).returning();
  await setDraftOrder(db, draft.id, [ids[2], ids[0], ids[1]], "c", NOW);
  const picks = await listPicks(db, league.id);
  const r1 = picks.filter((p) => p.round === 1).sort((a, b) => (a.slotNo ?? 0) - (b.slotNo ?? 0));
  assert.deepEqual(r1.map((p) => [p.originalFranchiseId === ids[2] ? "T3" : p.originalFranchiseId === ids[0] ? "T1" : "T2", p.label]), [["T3", `${SEASON} 1.01`], ["T1", `${SEASON} 1.02`], ["T2", `${SEASON} 1.03`]]);
  // Round two snakes: T2 picks first.
  const r2 = picks.filter((p) => p.round === 2 && p.slotNo === 1);
  assert.equal(r2[0].originalFranchiseId, ids[1]);
  assert.equal(r2[0].label, `${SEASON} 2.01`);
});

// ── Trade engine plan, phase 2: shop to many, commissioner trades, edits ──

test("phase 2: a shopped offer goes to every partner; the first acceptance wins and the rest close as taken", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-b", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "p-c", { season: SEASON });
  // The package: A sends p-a and $10 FAAB for whatever the partner sends back (here nothing: a throw-in shopped around).
  const g = await proposeTradeGroup(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "p-a" }, { from: fA.id, to: fB.id, kind: "faab", amount: 10 }], partners: [fC.id] });
  assert.equal(g.trades.length, 2);
  const toC = g.trades.find((t: any) => (t.payload.assets as any[]).some((a) => a.to === fC.id))!;
  const toB = g.trades.find((t: any) => t.id !== toC.id)!;
  const done = await acceptAndSettle(db, toC.id, fC.id, NOW);
  assert.equal(done.status, "executed");
  const [sib] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, toB.id));
  assert.equal(sib.status, "taken");
  assert.equal((await notesOf(db, "trade_taken")).map((n: any) => n.userId).join(","), "u2");
  const [row] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));
  assert.equal(row.franchiseId, fC.id);
  await assert.rejects(acceptTrade(db, toB.id, fB.id, NOW + 1), (e: DraftEngineError) => e.code === "bad_state");
});

test("phase 2: the commissioner proposes between two other teams; both must accept; the ledger names the commissioner", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fB.id, "p-b", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "p-c", { season: SEASON });
  const assets = [{ from: fB.id, to: fC.id, kind: "player", playerId: "p-b" }, { from: fC.id, to: fB.id, kind: "player", playerId: "p-c" }] as any[];
  // Without the commissioner flag a bystander cannot propose for others.
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets }), (e: DraftEngineError) => e.code === "bad_trade");
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets, byCommissioner: true, proposerUserId: "commish" });
  assert.deepEqual(t.acceptances, []);
  assert.equal((t.payload as any).byCommissioner, true);
  assert.equal((await notesOf(db, "trade_offered")).map((n: any) => n.userId).sort().join(","), "u2,u3");
  const first = await acceptTrade(db, t.id, fB.id, NOW);
  assert.equal(first.status, "offered");
  const second = await acceptAndSettle(db, t.id, fC.id, NOW + 1);
  assert.equal(second.status, "executed");
  const rows = await ledgerRowsFor(db, t.id);
  assert.equal(rows[0].actorUserId, "commish");
});

test("phase 2: a commissioner edit resets acceptances, bumps the version and sends the offer back out", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, trades: { review: "commissioner" } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fA.id, "p-3", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "p-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" }] });
  const parked = await acceptTrade(db, t.id, fB.id, NOW);
  assert.equal(parked.status, "accepted");
  const edited = await editTrade(db, t.id, "commish", { assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "p-3" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" }], note: "p-3 instead of p-1" }, NOW + 1000, league.id);
  assert.equal(edited.status, "offered");
  assert.deepEqual(edited.acceptances, []);
  const [v2row] = await db.select().from(hostedTradesV2).where(eq(hostedTradesV2.id, t.id));
  assert.equal(v2row.version, 2);
  const rows = await ledgerRowsFor(db, t.id);
  assert.equal(rows[0].status, "proposed");
  assert.equal((await notesOf(db, "trade_edited")).length, 2);
  // Both accept again: parked for the commissioner as before.
  await acceptTrade(db, t.id, fA.id, NOW + 2000);
  const again = await acceptTrade(db, t.id, fB.id, NOW + 3000);
  assert.equal(again.status, "accepted");
  await assert.rejects(editTrade(db, t.id, "commish", { assets: [] }, NOW + 4000), (e: DraftEngineError) => e.code === "bad_trade");
});

// ── One release path: waiver-award drops and queued drops book dead money and respect the floor ──

// Keeper-engine team caps. A ledger entry dated ahead of every add marks a player as kept, so dropping him books half his salary.
const KEPT_ENTRY = { via: "keeper", round: null, season: 2026, kept: 1, keptTotal: 1, lockedRound: null, at: "2099-01-01T00:00:00Z", source: "lock" };
const kept = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, KEPT_ENTRY]));
const LEGACY_CAP = { faab: { budget: 100 }, keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 100, dropPct: 50 }, salarySource: { pickup: "flat", pickupSalary: 5 } }, keeperLedger: kept("vet-1") };
const FLOOR_CAP = { faab: { budget: 100 }, keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 100, floor: 60, dropPct: 50 } }, keeperLedger: kept("big", "b-small") };

test("release path: a waiver award's drop books dead money like a manager's drop", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, LEGACY_CAP);
  const [fA] = franchises;
  // A kept $20 player dropped for a waiver award: half his salary this season.
  await addPlayer(db, league.id, fA.id, "vet-1", { salary: 20, season: SEASON, via: "draft" });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-9", dropPlayerId: "vet-1", bid: 3, processAfterMs: NOW });
  const r = await processWaivers(db, league.id, [fA.id], NOW + 1);
  assert.equal(r.awarded.length, 1);
  const dead = await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.entryType, "dead_cap")));
  assert.equal(dead.length, 1);
  assert.equal(Number(dead[0].amount), 10);
  assert.equal((dead[0].ref as any).playerId, "vet-1");
  const s = await capSummary(db, league.id, fA.id, SEASON);
  assert.equal(s.deadCap, 10);
  assert.equal(s.salaries, 5, "the award signed at the league's flat pickup salary");
});

test("release path: a queued drop books dead money, and one that would break the floor goes invalid with a note", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, FLOOR_CAP);
  const [fA, fB] = franchises;
  // A carries 70 (above the 60 floor); dropping the 40 leaves 30 + dead money 20 = 50, under the floor.
  await addPlayer(db, league.id, fA.id, "big", { salary: 40, season: SEASON, via: "draft" });
  await addPlayer(db, league.id, fA.id, "mid", { salary: 30, season: SEASON });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "big", dropPlayerId: "big", bid: 0, processAfterMs: NOW, note: DROP_NOTE });
  const refused = await processInstantAdds(db, league.id, NOW + 1);
  assert.deepEqual(refused, { processed: 1, awarded: 0, invalid: 1 });
  const [claim] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(claim.status, "invalid");
  assert.match(claim.note ?? "", /under the salary floor/);
  const still = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "big")));
  assert.equal(still.length, 1, "the player stays and nothing was booked");
  assert.equal((await capSummary(db, league.id, fA.id, SEASON)).deadCap, 0);
  // B carries 90: dropping a 20 leaves 70 with 10 dead this season, above the floor, so the queued drop runs and books it.
  await addPlayer(db, league.id, fB.id, "b-big", { salary: 70, season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-small", { salary: 20, season: SEASON, via: "draft" });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "b-small", dropPlayerId: "b-small", bid: 0, processAfterMs: NOW, note: DROP_NOTE });
  const ran = await processInstantAdds(db, league.id, NOW + 2);
  assert.deepEqual(ran, { processed: 1, awarded: 1, invalid: 0 });
  const sB = await capSummary(db, league.id, fB.id, SEASON);
  assert.equal(sB.salaries, 70);
  assert.equal(sB.deadCap, 10, "50% of this season's 20");
  const next = await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.franchiseId, fB.id), eq(hostedCapLedger.season, SEASON + 1)));
  assert.equal(next.length, 0, "nothing lands next season");
});

// Replay finding F7: the hard cap is decided before the drop runs, on the room the drop leaves.
const HARD_CAP = { faab: { budget: 100 }, keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 100, overCap: "blocked", dropPct: 50 }, salarySource: { pickup: "flat", pickupSalary: 20 } }, keeperLedger: kept("a-kept", "c-kept") };

test("hard cap: a claim the cap refuses leaves its drop, his contract and the cap ledger exactly as they were", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, HARD_CAP);
  const [fA, fB, fC] = franchises;
  const state = async (fid: string) => ({
    roster: (await db.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, fid))).map((r: any) => r.playerId).sort(),
    dead: (await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.franchiseId, fid))).length,
    summary: await capSummary(db, league.id, fid, SEASON),
  });
  // A: 80 + a kept 15 = 95. Dropping the kept 15 frees 15 but books 7.5 of dead money: 12.5 of room, short of the 20 pickup.
  await addPlayer(db, league.id, fA.id, "a-star", { salary: 80, season: SEASON });
  await addPlayer(db, league.id, fA.id, "a-kept", { salary: 15, season: SEASON, via: "draft" });
  const before = await state(fA.id);
  const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-1", dropPlayerId: "a-kept", bid: 3, processAfterMs: NOW });
  const r = await processWaivers(db, league.id, [fA.id], NOW + 1);
  assert.equal(r.invalid, 1);
  const [c] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, claim.id));
  assert.deepEqual([c.status, c.note], ["invalid", "over the cap"]);
  assert.deepEqual(await state(fA.id), before, "the drop stays, his contract stays, no dead money booked");
  const [row] = await db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'claimId' = ${claim.id}`);
  assert.equal(row.status, "rejected");
  assert.equal(await faabRemaining(db, league.id, fA.id), 100, "no FAAB spent");
  // B: 80 + an unkept 15. Dropping him frees all 15 (no dead money), leaving exactly 20: the next-day add goes through.
  await addPlayer(db, league.id, fB.id, "b-star", { salary: 80, season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-cheap", { salary: 15, season: SEASON });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-2", dropPlayerId: "b-cheap", bid: 0, processAfterMs: NOW, note: INSTANT_NOTE });
  assert.deepEqual(await processInstantAdds(db, league.id, NOW + 2), { processed: 1, awarded: 1, invalid: 0 });
  const b = await state(fB.id);
  assert.deepEqual(b.roster, ["b-star", "fa-2"]);
  assert.deepEqual([b.summary.salaries, b.summary.deadCap], [100, 0]);
  // C: the same refusal through the next-day add path (processInstantAdds shares the award).
  await addPlayer(db, league.id, fC.id, "c-star", { salary: 80, season: SEASON });
  await addPlayer(db, league.id, fC.id, "c-kept", { salary: 15, season: SEASON, via: "draft" });
  const cBefore = await state(fC.id);
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fC.id, playerId: "fa-3", dropPlayerId: "c-kept", bid: 0, processAfterMs: NOW, note: INSTANT_NOTE });
  assert.deepEqual(await processInstantAdds(db, league.id, NOW + 3), { processed: 1, awarded: 0, invalid: 1 });
  assert.deepEqual(await state(fC.id), cBefore);
});

test("trade floor: in season a team that trades salary away and lands under the floor is refused", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, FLOOR_CAP);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a-star", { salary: 50, season: SEASON });
  await addPlayer(db, league.id, fA.id, "a-depth", { salary: 20, season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-role", { salary: 30, season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-other", { salary: 40, season: SEASON });
  // A (70) sends 50 for 30: lands at 50, under the 60 floor.
  const shed = [{ from: fA.id, to: fB.id, kind: "player", playerId: "a-star" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-role" }] as any[];
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: shed }), (e: DraftEngineError) => e.code === "cap_over" && /under the \$60 floor/.test(e.message));
  // Salary for salary keeps both above the floor: A 70 -> 60, B 70 -> 80.
  const even = [{ from: fA.id, to: fB.id, kind: "player", playerId: "a-star" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-other" }] as any[];
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: even });
  assert.ok(t.id);
});

// ── Claims management: edit or cancel a pending claim until the run takes it ─────────────────

const actorFor = (f: any, isCommissioner = false) => ({ franchiseIds: [f.id], isCommissioner, userId: f.userId ?? "commish" });
const claimRow = async (db: any, id: string) => (await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, id)))[0];
const ledgerRow = async (db: any, claimId: string) => (await db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'claimId' = ${claimId}`))[0];

test("claims: the manager edits a pending claim's bid; the ledger and the audit log follow", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA] = franchises;
  const c = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-edit", bid: 10, processAfterMs: NOW });
  const next = await editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), bid: 25 });
  assert.equal(Number(next.bid), 25);
  assert.equal(Number((await claimRow(db, c.id)).bid), 25);
  const ledger = await ledgerRow(db, c.id);
  assert.equal(ledger.status, "proposed");
  assert.equal((ledger.payload as any).bid, 25);
  const audit = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "waiver_claim_edited")));
  assert.equal(audit.length, 1);
  assert.deepEqual((audit[0].payload as any).from, { bid: 10, dropPlayerId: null });
  // The edited claim still runs and wins at its new price.
  const r = await processWaivers(db, league.id, [fA.id], NOW + 1);
  assert.deepEqual(r.awarded, [{ playerId: "fa-edit", franchiseId: fA.id, bid: 25 }]);
  assert.equal(await faabRemaining(db, league.id, fA.id), 75);
});

test("claims: the manager changes or removes the drop; a drop on the can't-drop list is refused", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a-one", { season: SEASON });
  await addPlayer(db, league.id, fA.id, "a-two", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-one", { season: SEASON });
  const c = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-drop", dropPlayerId: "a-one", bid: 5, processAfterMs: NOW });
  const swapped = await editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), dropPlayerId: "a-two" });
  assert.equal(swapped.dropPlayerId, "a-two");
  assert.equal(Number(swapped.bid), 5, "a bid left out keeps its value");
  assert.equal(((await ledgerRow(db, c.id)).payload as any).dropPlayerId, "a-two");
  const cleared = await editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), dropPlayerId: null });
  assert.equal(cleared.dropPlayerId, null);
  // A protected player cannot ride along as the drop, the same as on a new claim.
  await db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, cantDrop: { players: [{ playerId: "a-one" }] } } }).where(eq(hostedLeagues.id, league.id));
  await assert.rejects(editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), dropPlayerId: "a-one" }), (e: DraftEngineError) => e.code === "cant_drop");
  assert.equal((await claimRow(db, c.id)).dropPlayerId, null, "a refused edit changes nothing");
});

test("claims: the manager cancels a pending claim; it leaves the run and stays private", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  const c = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-cancel", bid: 30, processAfterMs: NOW });
  const out = await cancelWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), nowMs: NOW });
  assert.equal(out.status, "cancelled");
  const ledger = await ledgerRow(db, c.id);
  assert.equal(ledger.status, "rejected");
  assert.equal((ledger.review as any).reason, "cancelled");
  assert.equal(visibleTransactions([ledger], [fB.id]).length, 0, "another team never sees a cancelled bid");
  assert.equal(visibleTransactions([ledger], [fA.id]).length, 1);
  const r = await processWaivers(db, league.id, [fA.id], NOW + 1);
  assert.equal(r.processed, 0);
  const audit = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "waiver_claim_cancelled")));
  assert.equal(audit.length, 1);
});

test("claims: another team's claim is refused; the commissioner may act for any team", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  const c = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-theirs", bid: 10, processAfterMs: NOW });
  await assert.rejects(editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fB), bid: 1 }), (e: DraftEngineError) => e.code === "not_allowed");
  await assert.rejects(cancelWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fB) }), (e: DraftEngineError) => e.code === "not_allowed");
  assert.equal((await claimRow(db, c.id)).status, "pending");
  const byCommish = await editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fB, true), bid: 12 });
  assert.equal(Number(byCommish.bid), 12);
});

test("claims: a claim the run has decided can no longer be edited or cancelled", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA] = franchises;
  const c = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-done", bid: 10, processAfterMs: NOW });
  await processWaivers(db, league.id, [fA.id], NOW + 1);
  assert.equal((await claimRow(db, c.id)).status, "won");
  await assert.rejects(editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), bid: 20 }), (e: DraftEngineError) => e.code === "bad_state");
  await assert.rejects(cancelWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA) }), (e: DraftEngineError) => e.code === "bad_state");
  // A cancelled claim is decided too.
  const c2 = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-gone", bid: 1, processAfterMs: NOW });
  await cancelWaiverClaim(db, { leagueId: league.id, claimId: c2.id, actor: actorFor(fA), nowMs: NOW });
  await assert.rejects(cancelWaiverClaim(db, { leagueId: league.id, claimId: c2.id, actor: actorFor(fA) }), (e: DraftEngineError) => e.code === "bad_state");
});

test("claims: an edited bid over the team's FAAB, or under the minimum, is refused like a new one", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA] = franchises;
  const c = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-rich", bid: 10, processAfterMs: NOW });
  await assert.rejects(editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), bid: 150 }), (e: DraftEngineError) => e.code === "insufficient_faab");
  await assert.rejects(editWaiverClaim(db, { leagueId: league.id, claimId: c.id, actor: actorFor(fA), bid: -1 }), (e: DraftEngineError) => e.code === "bad_bid");
  assert.equal(Number((await claimRow(db, c.id)).bid), 10);
});

// ── Trade hardening ───────────────────────────────────────────

const tradeById = async (db: any, id: string) => (await db.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0];
const lastNote = (t: any) => ((t.payload as any).thread as any[]).at(-1).text as string;
const pair = (x: any, px: string, y: any, py: string) => [{ from: x.id, to: y.id, kind: "player", playerId: px }, { from: y.id, to: x.id, kind: "player", playerId: py }] as any[];

test("hardening 1: an offer that puts the proposer over the roster limit is refused at send time, a counter too, unless its drops make it fit", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // Two active spots per team.
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, roster: { slots: { C: 1, BN: 1 } } });
  const [fA, fB] = franchises;
  for (const p of ["a-1", "a-2"]) await addPlayer(db, league.id, fA.id, p, { season: SEASON });
  for (const p of ["b-1", "b-2"]) await addPlayer(db, league.id, fB.id, p, { season: SEASON });
  const oneForTwo = [{ from: fA.id, to: fB.id, kind: "player", playerId: "a-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-2" }] as any[];
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: oneForTwo }), (e: DraftEngineError) =>
    e.code === "full" && e.message === "This deal puts T1 at 3 active players, 1 over the limit of 2. Add a drop from your roster to the offer, or drop a player first.");
  // The proposer's own drop makes it fit.
  const withDrop = [...oneForTwo, { from: fA.id, to: fA.id, kind: "drop", playerId: "a-2" }];
  assert.equal((await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: withDrop })).status, "offered");
  // A counter is held to the same rule, and a refused counter leaves the original open with no new offer written.
  const even = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, assets: pair(fB, "b-1", fA, "a-1") });
  const before = (await db.select().from(hostedTrades).where(eq(hostedTrades.leagueId, league.id))).length;
  await assert.rejects(counterTrade(db, even.id, fA.id, oneForTwo, null, NOW), (e: DraftEngineError) => e.code === "full");
  assert.equal((await tradeById(db, even.id)).status, "offered");
  assert.equal((await db.select().from(hostedTrades).where(eq(hostedTrades.leagueId, league.id))).length, before);
  // A counter that fits closes the original as countered and opens the new offer together.
  const next = await counterTrade(db, even.id, fA.id, withDrop, "with a drop", NOW);
  assert.equal((await tradeById(db, even.id)).status, "countered");
  assert.equal((await tradeById(db, next.id)).status, "offered");
  // The accepting side over the limit hears how many drops it needs, and can name them as it accepts.
  const twoForOne = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, assets: oneForTwo });
  assert.equal(await acceptDropsNeeded(db, league, (twoForOne.payload as any).assets, fA.id, NOW), 1);
  await assert.rejects(acceptTrade(db, twoForOne.id, fA.id, NOW), (e: DraftEngineError) =>
    e.code === "full" && e.message === "This deal puts T1 at 3 active players, 1 over the limit of 2. Choose a player to drop when you accept.");
  assert.equal((await acceptAndSettle(db, twoForOne.id, fA.id, NOW, { drops: ["a-2"] })).status, "executed");
  assert.equal(overLimitMessage("T2", 4, 2, "acceptor"), "This deal puts T2 at 4 active players, 2 over the limit of 2. Choose 2 players to drop when you accept.");
});

test("hardening 2: a drop, a claim's drop and the sweep close offers naming the player, and an accept on a moved offer closes it with names", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  await client.exec(`INSERT INTO players (id, name) VALUES ('p-a','Adam Alpha'),('p-b','Ben Bravo'),('p-c','Cal Charlie'),('p-d','Dan Delta')`);
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  for (const [f, p] of [[fA, "p-a"], [fB, "p-b"], [fC, "p-c"], [fB, "p-d"]] as const) await addPlayer(db, league.id, f.id, p, { season: SEASON });

  // A drop from the roster screen closes the offer in the same transaction.
  const t1 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-a", fB, "p-b") });
  await dropAndCloseOffers(db, league.id, fB.id, "p-b", SEASON, "u2", NOW);
  const c1 = await tradeById(db, t1.id);
  assert.equal(c1.status, "closed");
  assert.equal(lastNote(c1), "Closed: Ben Bravo is no longer on T2's roster.");
  assert.ok((await notesOf(db, "trade_closed")).some((n: any) => n.payload.tradeId === t1.id && n.payload.reason === "Ben Bravo is no longer on T2's roster."));

  // A player who leaves some other way (here a raw delete) is caught by the sweep the trades list runs.
  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-a", fC, "p-c") });
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-c")));
  assert.deepEqual(await closeMovedOffers(db, league.id, NOW), { closed: 1 });
  assert.equal(lastNote(await tradeById(db, t2.id)), "Closed: Cal Charlie is no longer on T3's roster.");

  // Accepting an offer whose player moved: refused with a sentence naming him, never an id, and the offer closes.
  await addPlayer(db, league.id, fC.id, "p-c", { season: SEASON });
  const t3 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-a", fC, "p-c") });
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));
  await assert.rejects(acceptTrade(db, t3.id, fC.id, NOW), (e: DraftEngineError) =>
    e.code === "asset_moved" && e.message === "Adam Alpha is no longer on T1's roster. This offer is closed now. Send a new one if you still want a deal.");
  assert.equal((await tradeById(db, t3.id)).status, "closed");

  // The drop half of a waiver claim closes offers too.
  await addPlayer(db, league.id, fA.id, "p-a", { season: SEASON });
  const t4 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-a", fB, "p-d") });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-new", dropPlayerId: "p-d", bid: 5, processAfterMs: NOW });
  await processWaivers(db, league.id, [fA.id, fB.id, fC.id], NOW + 1);
  assert.equal(lastNote(await tradeById(db, t4.id)), "Closed: Dan Delta is no longer on T2's roster.");
  assert.equal((await tradeById(db, t4.id)).status, "closed");
});

test("hardening 3: the final accept re-checks the deal before review, so a deal that no longer fits never waits out a window", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, roster: { slots: { C: 1, BN: 1 } }, trades: { review: "window", windowHours: 24 } });
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a-1", { season: SEASON });
  for (const p of ["b-1", "b-2"]) await addPlayer(db, league.id, fB.id, p, { season: SEASON });
  // A at 1 of 2 offers one for two (it fits), then fills its open spot before B answers.
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: [{ from: fA.id, to: fB.id, kind: "player", playerId: "a-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "b-2" }] });
  await addPlayer(db, league.id, fA.id, "a-2", { season: SEASON });
  await assert.rejects(acceptTrade(db, t.id, fB.id, NOW), (e: DraftEngineError) =>
    e.code === "full" && e.message === "This deal puts T1 at 3 active players, 1 over the limit of 2. T1 has to make room before the trade can go through.");
  assert.equal((await tradeById(db, t.id)).status, "offered", "nothing entered review");
});

test("hardening 4: an expired offer refuses accept, counter and decline before the sweep, and is marked expired", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  const assets = pair(fA, "p-1", fB, "p-2");
  const isExpired = (e: DraftEngineError) => e.code === "expired" && e.message === "This offer has expired. Send a new one if you still want the deal.";
  for (const act of ["decline", "counter", "accept"] as const) {
    const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets, expiresAtMs: NOW + 1000 });
    const run = act === "decline" ? declineTrade(db, t.id, fB.id, null, NOW + 2000) : act === "counter" ? counterTrade(db, t.id, fB.id, assets, null, NOW + 2000) : acceptTrade(db, t.id, fB.id, NOW + 2000);
    await assert.rejects(run, isExpired, act);
    assert.equal((await tradeById(db, t.id)).status, "expired", `${act} leaves it expired`);
  }
});

test("hardening 6: a league vote with fewer voters than Votes to Veto waits out the window, and every voter vetoing blocks it", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // Three teams: a deal between two leaves one voter, under the default of four vetoes.
  const { league, franchises } = await seed(db, { faab: { budget: 100 }, trades: { review: "vote", votesToVeto: 4, windowHours: 24 } });
  const [fA, fB, fC] = franchises;
  for (const [f, p] of [[fA, "p-1"], [fB, "p-2"], [fA, "p-3"], [fB, "p-4"]] as const) await addPlayer(db, league.id, f.id, p, { season: SEASON });
  const t1 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-1", fB, "p-2") });
  const r: any = await acceptTrade(db, t1.id, fB.id, NOW);
  assert.equal(r.status, "accepted");
  assert.equal(r.votesToVeto, 1, "capped at the one manager who may vote");
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 3_600_000), { executed: 0, vetoed: 0 }, "no instant approval");
  assert.equal((await tradeById(db, t1.id)).status, "accepted");
  assert.equal((await voteOnTrade(db, t1.id, fC.id, "veto", NOW + 2 * 3_600_000)).status, "vetoed");
  // With nobody voting it goes through once the window ends.
  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, assets: pair(fA, "p-3", fB, "p-4") });
  await acceptTrade(db, t2.id, fB.id, NOW);
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 23 * 3_600_000), { executed: 0, vetoed: 0 });
  // The window closed: the trade goes through at the next day boundary.
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 25 * 3_600_000), { executed: 0, vetoed: 0 });
  assert.deepEqual(await settleTrades(db, league.id, NOW + 25 * 3_600_000), { executed: 1, vetoed: 0 });
});

test("a sample league's trades stay out of the sweeps: an open offer does not expire, a parked trade does not execute", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await seed(db);
  const [fA, fB, fC] = franchises;
  await addPlayer(db, league.id, fA.id, "p-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "p-2", { season: SEASON });
  await addPlayer(db, league.id, fC.id, "p-3", { season: SEASON });
  const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, expiresAtMs: NOW + 1000, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "p-1" }, { from: fB.id, to: fA.id, kind: "player", playerId: "p-2" },
  ] });
  await d.update(hostedTrades).set({ status: "accepted", payload: { ...(offer as any).payload, effectiveOn: "2026-01-01", heldFor: "day" } }).where(sql`${hostedTrades.id} = ${offer.id}`);
  const open = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC.id, expiresAtMs: NOW + 1000, assets: [
    { from: fC.id, to: fA.id, kind: "player", playerId: "p-3" }, { from: fA.id, to: fC.id, kind: "player", playerId: "p-1" },
  ] });
  await d.update(hostedLeagues).set({ visibility: "sample" }).where(sql`${hostedLeagues.id} = ${league.id}`);
  const later = NOW + 30 * 86_400_000;
  assert.deepEqual(await expireTrades(db, later), { expired: 0 });
  assert.deepEqual(await processAllTradeWindows(db, later), { executed: 0, vetoed: 0 });
  const rows = await d.select({ id: hostedTrades.id, status: hostedTrades.status }).from(hostedTrades).where(sql`${hostedTrades.leagueId} = ${league.id}`);
  assert.equal(rows.find((r: any) => r.id === offer.id).status, "accepted", "the parked trade waits");
  assert.equal(rows.find((r: any) => r.id === open.id).status, "offered", "the open offer stays open");
});
