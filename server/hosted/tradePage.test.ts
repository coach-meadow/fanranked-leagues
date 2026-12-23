import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedTradeSnapshots } from "../../shared/models/hostedTradeSnapshots";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { addPlayer } from "./rosterEngine";
import { proposeTrade, acceptTrade, commissionerResolveTrade, withdrawTrade } from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { tradePage, applyMoves } from "./tradePage";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
const ranks = { staff: new Map<string, number>([["a-1", 10], ["a-2", 80], ["b-1", 30], ["b-2", 200]]), dynasty: new Map<string, number>() };

test("the trade page carries the deal in league dollars, fit and lineup blocks with no verdict, caches them, and reads the timeline", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('a-1','Star A','NYY',ARRAY['SS']),('a-2','Depth A','NYY',ARRAY['OF']),('b-1','Star B','LAD',ARRAY['SS','2B']),('b-2','Depth B','LAD',ARRAY['C'])`);
  const [league] = await db.insert(hostedLeagues).values({ name: "Page League", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "page-1", state: "in_season", settings: { faab: { budget: 100 }, roster: { slots: { C: 1, SS: 1, OF: 1, BN: 1 } }, leagueNumber: 2600099 } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `pg-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  const [fA, fB] = ids;
  await addPlayer(db, league.id, fA, "a-1", { season: SEASON });
  await addPlayer(db, league.id, fA, "a-2", { season: SEASON });
  await addPlayer(db, league.id, fB, "b-1", { season: SEASON });
  await addPlayer(db, league.id, fB, "b-2", { season: SEASON });
  const assets = [{ from: fA, to: fB, kind: "player", playerId: "a-2" }, { from: fB, to: fA, kind: "player", playerId: "b-2" }] as any[];
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets, note: "depth for a catcher", nowMs: NOW });
  assert.deepEqual(applyMoves([{ franchiseId: fA, playerId: "a-2", slot: "bench" }], assets as any).map((r) => r.franchiseId), [fB]);

  const page = await tradePage(db, league, trade.id, { franchiseId: fB, isCommissioner: false }, { ranks, nowMs: NOW });
  assert.ok(page);
  assert.equal(page!.trade.status, "offered");
  assert.deepEqual(page!.teams.map((t) => [t.name, t.accepted]), [["T1", true], ["T2", false]]);
  assert.equal(page!.can.accept, true);
  assert.equal(page!.can.withdraw, false);
  assert.equal(page!.url, "/leagues/fun/2600099?tab=league&trade=" + trade.id);
  const deal = page!.blocks.deal.teams;
  assert.equal(deal.length, 2);
  assert.equal(deal[0].sends[0].label, "Depth A");
  assert.deepEqual(deal[0].sends[0].positions, ["OF"]);
  assert.equal(deal[1].gets[0].label, "Depth A");
  // No verdict and no rank-based window on the page.
  assert.equal((page!.blocks as any).verdict, undefined);
  assert.equal((page!.blocks as any).window, undefined);
  // Fit: T2 has no OF before, and gets one after; T1 loses its OF.
  const fit = page!.blocks.fit!;
  assert.ok(fit.find((f) => f.franchiseId === fB)!.before.needs.includes("OF"));
  assert.ok(!fit.find((f) => f.franchiseId === fB)!.after.needs.includes("OF"));
  // Lineup: Depth A starts at OF for T2 after the deal.
  const lineup = page!.blocks.lineup!;
  assert.ok(lineup.find((l) => l.franchiseId === fB)!.enters.some((p) => p.playerId === "a-2" && p.slot === "OF"));
  assert.equal(page!.blocks.cap?.on, false);
  assert.equal(page!.blocks.keeper, null, "keepers cost nothing in this league, so the deal has no keeper side");
  // Cached: a second read returns the same computedAt.
  const [snap] = await db.select().from(hostedTradeSnapshots).where(eq(hostedTradeSnapshots.tradeId, trade.id));
  assert.equal(snap.status, "offered");
  const again = await tradePage(db, league, trade.id, { franchiseId: fB, isCommissioner: false }, { ranks, nowMs: NOW + 1000 });
  assert.equal(again!.blocks.computedAt, page!.blocks.computedAt);
  // Timeline grows with the acceptance and the execution; the cache refreshes on the new status.
  await acceptAndSettle(db, trade.id, fB, NOW + 5000);
  const done = await tradePage(db, league, trade.id, { franchiseId: fB, isCommissioner: true }, { ranks, nowMs: NOW + 6000 });
  assert.equal(done!.trade.status, "executed");
  assert.notEqual(done!.blocks.computedAt, page!.blocks.computedAt);
  const texts = done!.timeline.map((e) => e.text);
  assert.ok(texts.some((x) => x.startsWith("T1 made the offer")));
  assert.ok(texts.includes("T2 accepted"));
  assert.ok(texts.includes("Trade went through"));
  assert.equal(done!.can.reverse, true);
});

test("an offer the commissioner sent for other teams: any commissioner may withdraw it, and is not offered Flag for the Commissioner", async () => {
  // Live test, Dec 12 2026 (#2600131): the page showed only Edit and Flag, so the offer waited out its two days.
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Page League Others", commissionerUserId: "commish", teamCount: 3, seasonYear: SEASON, inviteCode: "page-o", state: "in_season", settings: { faab: { budget: 100 }, roster: { slots: { C: 1, SS: 1, OF: 1, BN: 1 } } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i === 2 ? "commish" : null, claimToken: `pgo-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  const [fA, fB, fC] = ids;
  await addPlayer(db, league.id, fA, "a-2", { season: SEASON });
  await addPlayer(db, league.id, fB, "b-2", { season: SEASON });
  const assets = [{ from: fA, to: fB, kind: "player", playerId: "a-2" }, { from: fB, to: fA, kind: "player", playerId: "b-2" }] as any[];
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC, assets, byCommissioner: true, nowMs: NOW });
  const commish = await tradePage(db, league, trade.id, { franchiseId: fC, isCommissioner: true }, { ranks, nowMs: NOW });
  assert.equal(commish!.trade.byCommissioner, true);
  assert.equal(commish!.can.withdraw, true);
  assert.equal(commish!.can.flag, false, "a commissioner outside the deal has Edit, Withdraw and Veto, not a flag to himself");
  assert.equal(commish!.can.edit, true);
  // A team in the deal answers it; it does not withdraw it, and keeps its flag.
  const party = await tradePage(db, league, trade.id, { franchiseId: fA, isCommissioner: false }, { ranks, nowMs: NOW });
  assert.equal(party!.can.withdraw, false);
  assert.equal(party!.can.flag, true);
  // The engine: the commissioner's withdraw closes it and says so in the timeline.
  assert.deepEqual(await withdrawTrade(db, trade.id, "commissioner", NOW + 2000, "Wrong players", { byCommissioner: true }), { status: "withdrawn" });
  const [row] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id));
  assert.equal(row.status, "withdrawn");
  const after = await tradePage(db, league, trade.id, { franchiseId: fC, isCommissioner: true }, { ranks, nowMs: NOW + 3000 });
  assert.ok(after!.timeline.some((e) => e.text === "The commissioner withdrew the offer: Wrong players"));
  // A manager's own offer stays the manager's to pull.
  const own = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets, nowMs: NOW + 4000 });
  await assert.rejects(withdrawTrade(db, own.id, "commissioner", NOW + 5000, null, { byCommissioner: true }), /Only the team that made the offer/);
});

test("the trade page reports an offer past its deadline as expired with no buttons, a weekly hold's day, and the drops an accept needs", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // Two active spots per team.
  const [league] = await db.insert(hostedLeagues).values({ name: "Page League 2", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "page-2", state: "in_season", settings: { faab: { budget: 100 }, roster: { slots: { C: 1, BN: 1 } } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `pg2-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  const [fA, fB] = ids;
  for (const p of ["a-1", "a-2"]) await addPlayer(db, league.id, fA, p, { season: SEASON });
  for (const p of ["b-1", "b-2"]) await addPlayer(db, league.id, fB, p, { season: SEASON });
  // B offers two for one: A would be one over, so A needs one drop to accept.
  const assets = [{ from: fA, to: fB, kind: "player", playerId: "a-1" }, { from: fB, to: fA, kind: "player", playerId: "b-1" }, { from: fB, to: fA, kind: "player", playerId: "b-2" }] as any[];
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB, assets, expiresAtMs: NOW + 60_000, nowMs: NOW });
  const open = await tradePage(db, league, trade.id, { franchiseId: fA, isCommissioner: false }, { ranks, nowMs: NOW });
  assert.equal(open!.trade.expired, false);
  assert.equal(open!.can.accept, true);
  assert.equal(open!.dropsNeeded, 1);
  // Past the deadline, before the sweep: expired, and no Accept, Counter or Reject.
  const late = await tradePage(db, league, trade.id, { franchiseId: fA, isCommissioner: false }, { ranks, nowMs: NOW + 120_000 });
  assert.equal(late!.trade.status, "offered");
  assert.equal(late!.trade.expired, true);
  assert.deepEqual([late!.can.accept, late!.can.counter, late!.can.decline], [false, false, false]);
  assert.equal(late!.dropsNeeded, 0);
  // A trade held for a weekly lineup lock says the day it goes through.
  await db.update(hostedTrades).set({ status: "accepted", payload: { ...(trade.payload as any), effectiveOn: "2027-05-17" } }).where(eq(hostedTrades.id, trade.id));
  const held = await tradePage(db, league, trade.id, { franchiseId: fA, isCommissioner: false }, { ranks, nowMs: NOW });
  assert.equal(held!.trade.effectiveOn, "2027-05-17");
  assert.equal(held!.trade.expired, false);
});

test("held trade: the commissioner can still veto it before midnight, but Approve is not offered; a party to it gets neither", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Held League", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "page-held", state: "in_season", settings: { faab: { budget: 100 } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `H${i + 1}`, userId: `hu${i + 1}`, claimToken: `pg-held-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  const [fA, fB] = ids;
  await addPlayer(db, league.id, fA, "h-a", { season: SEASON });
  await addPlayer(db, league.id, fB, "h-b", { season: SEASON });
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, nowMs: NOW, assets: [{ from: fA, to: fB, kind: "player", playerId: "h-a" }, { from: fB, to: fA, kind: "player", playerId: "h-b" }] as any });
  const r = await acceptTrade(db, trade.id, fB, NOW + 1000);
  assert.equal(r.status, "accepted");
  assert.equal((r as any).heldFor, "day", "no review: held for the day boundary");
  const commish = await tradePage(db, league, trade.id, { franchiseId: null, isCommissioner: true }, { ranks, nowMs: NOW + 2000 });
  assert.equal(commish!.can.resolve, false, "Approve on a held trade only parked it again");
  assert.equal(commish!.can.veto, true, "the commissioner can still stop it before it goes through");
  // A commissioner who runs a team in the deal decides nothing about it (TRADE-6).
  const party = await tradePage(db, league, trade.id, { franchiseId: fA, isCommissioner: true }, { ranks, nowMs: NOW + 2000 });
  assert.deepEqual([party!.can.resolve, party!.can.veto], [false, false]);
  const vetoed = await commissionerResolveTrade(db, trade.id, "veto", "commish", NOW + 3000, league.id, "collusion");
  assert.equal(vetoed.status, "vetoed");
  const [row] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id));
  assert.equal(row.status, "vetoed");
});

test("Hide Rosters Until the Deadline: each party reads its own lineup block and the commissioner reads both, off one cached snapshot", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('h-1','Depth A','NYY',ARRAY['OF']),('h-2','Depth B','LAD',ARRAY['C'])`);
  const [league] = await db.insert(hostedLeagues).values({ name: "Hidden Page", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "page-hide", state: "in_season", settings: { faab: { budget: 100 }, roster: { slots: { C: 1, OF: 1, BN: 2 } }, rules: { roster: { lineupVisibility: "own" } } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `hide-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  const [fA, fB] = ids;
  await addPlayer(db, league.id, fA, "h-1", { season: SEASON });
  await addPlayer(db, league.id, fB, "h-2", { season: SEASON });
  const assets = [{ from: fA, to: fB, kind: "player", playerId: "h-1" }, { from: fB, to: fA, kind: "player", playerId: "h-2" }] as any[];
  const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets, nowMs: NOW });
  const sides = async (viewer: { franchiseId: string | null; isCommissioner: boolean }) => (await tradePage(db, league, trade.id, viewer, { ranks, nowMs: NOW }))!.blocks.lineup!.map((l) => l.franchiseId);
  assert.deepEqual(await sides({ franchiseId: fB, isCommissioner: false }), [fB]);
  assert.deepEqual(await sides({ franchiseId: fA, isCommissioner: false }), [fA]);
  assert.deepEqual((await sides({ franchiseId: null, isCommissioner: true })).sort(), [fA, fB].sort());
});
