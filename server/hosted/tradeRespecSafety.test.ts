/**
 * Trade flow respec, slice 1 (server safety), Dec 14 2026: each test fails on the code before its fix. pglite, no network.
 * Must Fix 1 comment lock, 2 a player in two accepted trades, 4 the proposer only withdraws, 5 the commissioner's offer
 * for a team, 6 blockers before the tap, 8 (app) re-accept after an edit, 10 the blocked retry at the nightly run,
 * 11 commissioner comments; Should Fix 10 plain money errors, 12/13 the flow status.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { proposeTrade, acceptTrade, declineTrade, counterTrade, commentTrade, processTradeWindows, tradeBlockers } from "./transactionEngine";
import { addPlayer } from "./rosterEngine";
import { tradePage } from "./tradePage";
import { tradePreview } from "./tradePreview";
import { settleTrade, nextTradeRunAt } from "./testTrades";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { tradeFlowStatus, tradeActions, sharedDealAsset, proposedByOf, mayCommentOnTrade, tradeMoneyShort, commissionerGatesOff, tradeThreadFor } from "@shared/hosted/trades";
import { blockedRetryDue, tradeUnderReview } from "@shared/hosted/transactions";

const NOW = Date.UTC(2027, 4, 10, 16, 0, 0);
const SEASON = 2027;
const H = 3_600_000;
let uniq = 7700;
const ranks = { staff: new Map<string, number>(), dynasty: new Map<string, number>() };

async function seed(db: any, settings: any = { faab: { budget: 100 } }, teams = 3) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Respec League", commissionerUserId: "commish", teamCount: teams, seasonYear: SEASON, inviteCode: `rsp-${uniq++}`, state: "in_season", settings }).returning();
  const f: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [row] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i === teams - 1 ? "commish" : `u${i + 1}`, claimToken: `rsp-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    f.push(row);
  }
  return { league, f };
}
const tradeRow = async (db: any, id: string) => (await db.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0];
const swap = (a: any, pa: string, b: any, pb: string) => [{ from: a.id, to: b.id, kind: "player", playerId: pa }, { from: b.id, to: a.id, kind: "player", playerId: pb }] as any[];
const code = (c: string, msg?: RegExp) => (e: DraftEngineError) => e.code === c && (!msg || msg.test(e.message));

test("Must Fix 1: a comment on an accepted trade keeps its status and acceptances (the comment locks the row)", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  await acceptTrade(db, t.id, B.id, NOW + 1000);
  await commentTrade(db, t.id, A.id, "Pleasure doing business", NOW + 2000);
  const row = await tradeRow(db, t.id);
  assert.equal(row.status, "accepted");
  assert.deepEqual([...row.acceptances].sort(), [A.id, B.id].sort());
  assert.equal(row.payload.thread.at(-1).text, "Pleasure doing business");
  assert.ok(row.payload.acceptedAt, "the accept's fields survive the comment");
});

test("Must Fix 2: a player already in an accepted trade cannot be accepted in a second one, and the refusal names him and the trade", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B, C] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  await addPlayer(db, league.id, C.id, "p-c", { season: SEASON });
  const first = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  const second = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", C, "p-c"), nowMs: NOW });
  assert.equal(((await acceptTrade(db, first.id, B.id, NOW + 1000)) as any).status, "accepted");
  await assert.rejects(acceptTrade(db, second.id, C.id, NOW + 2000), code("in_another_trade", /already in an accepted trade between T1 and T2\. That trade goes through first/));
  assert.equal((await tradeRow(db, second.id)).status, "offered", "nothing changed");
  // The trade page shows the same reason before C taps Accept.
  const page = await tradePage(db, league, second.id, { franchiseId: C.id, isCommissioner: false }, { ranks, nowMs: NOW + 3000 });
  assert.ok(page!.blockers.some((b) => b.kind === "inAnotherTrade" && /T1 and T2/.test(b.message)));
});

test("Must Fix 2: an accepted trade whose player went to another team closes at the midnight run instead of erroring", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B, C] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  await acceptTrade(db, t.id, B.id, NOW + 1000);
  // The commissioner moves p-a to C by hand before the run.
  await db.update(hostedRosters).set({ franchiseId: C.id }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));
  await processTradeWindows(db, league.id, nextTradeRunAt(NOW));
  const row = await tradeRow(db, t.id);
  assert.equal(row.status, "closed");
  assert.equal(row.payload.blocked, undefined, "closed, not parked as blocked");
  assert.equal(tradeFlowStatus(row, { mine: A.id, teams: [A.id, B.id], expired: false, underReview: false, reviewMode: null }), "closedPlayerMoved");
});

test("Must Fix 4: the proposer cannot counter or decline its own offer; the other team and a commissioner's offer still can", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B, C] = f;
  for (const [fr, p] of [[A, "p-a"], [A, "p-a2"], [B, "p-b"], [B, "p-b2"]] as const) await addPlayer(db, league.id, fr.id, p, { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  await assert.rejects(declineTrade(db, t.id, A.id, null, NOW + 1000), code("own_offer"));
  await assert.rejects(counterTrade(db, t.id, A.id, swap(A, "p-a2", B, "p-b"), null, NOW + 1000), code("own_offer"));
  assert.equal((await tradeRow(db, t.id)).status, "offered");
  const mine = tradeActions(await tradeRow(db, t.id), { mine: A.id, teams: [A.id, B.id], expired: false, underReview: false, reviewMode: null });
  assert.deepEqual([mine.counter, mine.decline, mine.withdraw], [false, false, true]);
  await declineTrade(db, t.id, B.id, null, NOW + 2000);
  assert.equal((await tradeRow(db, t.id)).status, "declined");
  // The commissioner's offer between A and B (made from C's seat): both teams answer it.
  const c = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: C.id, assets: swap(A, "p-a2", B, "p-b2"), byCommissioner: true, nowMs: NOW + 3000 });
  await declineTrade(db, c.id, A.id, null, NOW + 4000);
  assert.equal((await tradeRow(db, c.id)).status, "declined");
});

test("Must Fix 5: a commissioner's offer made for a team is that team's offer everywhere, marked made by the commissioner", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B, C] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, C.id, "p-c", { season: SEASON });
  // The commissioner sits in C's seat and builds A for C "For Other Teams", naming A (the builder's left side).
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: C.id, assets: swap(A, "p-a", C, "p-c"), byCommissioner: true, forFranchiseId: A.id, nowMs: NOW });
  const row = await tradeRow(db, t.id);
  assert.equal(row.proposerFranchiseId, A.id, "A's offer, not the commissioner's seat");
  assert.deepEqual(row.acceptances, [], "nobody accepted it for them");
  assert.deepEqual([row.payload.byCommissioner, row.payload.madeFor], [true, A.id]);
  assert.deepEqual([row.payload.thread[0].by, row.payload.thread[0].byCommissioner], [A.id, true]);
  assert.equal(proposedByOf(row), A.id);
  const page = await tradePage(db, league, t.id, { franchiseId: C.id, isCommissioner: true }, { ranks, nowMs: NOW });
  assert.deepEqual(page!.trade.proposedBy, { franchiseId: A.id, name: "T1" });
  assert.equal(page!.trade.madeByCommissioner, true);
  assert.ok(page!.timeline.some((e) => e.text.startsWith("The commissioner made the offer for T1")));
  // C's own seat answers it like any team: Accept is there, and it is not C's own offer.
  assert.equal(page!.can.accept, true);
  // Without a named team, the commissioner's own seat in a two-team deal makes it the other team's offer.
  await addPlayer(db, league.id, A.id, "p-a2", { season: SEASON });
  const u = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: C.id, assets: [{ from: A.id, to: C.id, kind: "player", playerId: "p-a2" }, { from: C.id, to: A.id, kind: "faab", amount: 1 }], byCommissioner: true, nowMs: NOW + 1000 });
  assert.equal((await tradeRow(db, u.id)).proposerFranchiseId, A.id);
  void B;
});

test("Must Fix 5 / TRADE-2: an offer sent as the commissioner with the commissioner's own team in it is still held to the trade limit", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db, { faab: { budget: 100 }, trades: { perSeasonLimit: 1 } });
  const [A, B, C] = f;
  const deal = (x: any, n: number) => [{ from: x.id, to: C.id, kind: "faab", amount: n }, { from: C.id, to: x.id, kind: "faab", amount: n + 1 }] as any[];
  // Both sent before either is accepted, so each passes the limit at send time.
  const one = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: C.id, assets: deal(A, 1), byCommissioner: true, nowMs: NOW });
  const two = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: C.id, assets: deal(B, 2), byCommissioner: true, nowMs: NOW });
  assert.deepEqual([(await tradeRow(db, one.id)).payload.byCommissioner, (await tradeRow(db, one.id)).payload.ownTeamInDeal], [true, true]);
  await acceptTrade(db, one.id, A.id, NOW + 1000);
  assert.equal(((await acceptTrade(db, one.id, C.id, NOW + 2000)) as any).status, "accepted");
  await acceptTrade(db, two.id, B.id, NOW + 3000);
  await assert.rejects(acceptTrade(db, two.id, C.id, NOW + 4000), code("trade_limit"));
  // An offer between other teams keeps the commissioner's override.
  assert.equal(commissionerGatesOff({ byCommissioner: true }), true);
  assert.equal(commissionerGatesOff({ byCommissioner: true, ownTeamInDeal: true }), false);
});

test("Must Fix 6: blockers name what stops Send or Accept, with the fix, before the tap", async () => {
  const { db } = await createTestDb();
  const settings = { faab: { budget: 50 }, roster: { slots: { C: 1, BN: 6 } }, keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 100, dropPct: 50 }, salarySource: { pickup: "flat", pickupSalary: 5 } } };
  const { league, f } = await seed(db, settings);
  const [A, B] = f;
  await addPlayer(db, league.id, A.id, "a-big", { salary: 95, season: SEASON });
  await addPlayer(db, league.id, B.id, "b-role", { salary: 20, season: SEASON });
  // Over the hard cap: A would be at 115.
  const over = [{ from: B.id, to: A.id, kind: "player", playerId: "b-role" }, { from: A.id, to: B.id, kind: "faab", amount: 1 }] as any[];
  const preview: any = await tradePreview(db, league, over, { actor: A.id });
  const cap = preview.blockers.find((b: any) => b.kind === "cap");
  assert.ok(cap, JSON.stringify(preview.blockers));
  assert.equal(cap.franchiseId, A.id);
  assert.match(cap.fix, /less salary to T1, or more salary back from it\./);
  // FAAB the giver does not have, in a plain sentence naming the team.
  const broke = [{ from: A.id, to: B.id, kind: "faab", amount: 60 }, { from: B.id, to: A.id, kind: "faab", amount: 1 }] as any[];
  const faab = await tradeBlockers(db, league, broke, { stage: "propose", actor: A.id, nowMs: NOW });
  assert.deepEqual(faab.filter((b) => b.kind === "faab").map((b) => b.message), ["T1 has $50 FAAB left, not the $60 FAAB this trade sends."]);
  // A locked team: Accept and Counter are refused with the reason on the page before the tap.
  const ok = [{ from: A.id, to: B.id, kind: "faab", amount: 1 }, { from: B.id, to: A.id, kind: "faab", amount: 2 }] as any[];
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: ok, nowMs: NOW });
  await db.update(hostedLeagues).set({ settings: { ...settings, teamLocks: { [B.id]: { at: new Date(NOW).toISOString(), by: "commish", note: "Left the league" } } } }).where(eq(hostedLeagues.id, league.id));
  const [locked] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const page = await tradePage(db, locked, t.id, { franchiseId: B.id, isCommissioner: false }, { ranks, nowMs: NOW + 1000 });
  assert.ok(page!.blockers.some((b) => b.kind === "locked" && b.franchiseId === B.id), JSON.stringify(page!.blockers));
  // Nothing stops a clean deal.
  await db.update(hostedLeagues).set({ settings }).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(await tradeBlockers(db, league, ok, { stage: "propose", actor: A.id, nowMs: NOW }), []);
});

test("Must Fix 10: a blocked held trade waits for the nightly 12:05 AM ET run, not the next 15-minute sweep", () => {
  const at = new Date(Date.UTC(2027, 4, 10, 4, 5)).toISOString(); // 12:05 AM ET, May 10
  assert.equal(blockedRetryDue({ at }, Date.parse(at) + 15 * 60_000), false);
  assert.equal(blockedRetryDue({ at }, Date.UTC(2027, 4, 11, 4, 0)), false, "12:00 AM ET May 11 is still early");
  assert.equal(blockedRetryDue({ at }, Date.UTC(2027, 4, 11, 4, 5)), true, "12:05 AM ET May 11");
  assert.equal(blockedRetryDue(undefined, 0), true);
});

test("Must Fix 11: a commissioner comments on any trade in the league as the commissioner, and the teams hear it", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B, C] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  await assert.rejects(commentTrade(db, t.id, C.id, "hi", NOW), code("not_involved"));
  const r = await commentTrade(db, t.id, "commissioner", "Looks fair to me", NOW + 1000, { byCommissioner: true });
  assert.deepEqual([r.thread.at(-1)!.by, r.thread.at(-1)!.text], ["commissioner", "Looks fair to me"]);
  const page = await tradePage(db, league, t.id, { franchiseId: C.id, isCommissioner: true }, { ranks, nowMs: NOW + 2000 });
  assert.equal(page!.can.comment, true);
  assert.ok(page!.timeline.some((e) => e.text === "The commissioner: Looks fair to me"));
  const plain = await tradePage(db, league, t.id, { franchiseId: C.id, isCommissioner: false }, { ranks, nowMs: NOW + 2000 });
  assert.equal(plain?.can.comment ?? false, false);
  assert.equal(mayCommentOnTrade({ status: "executed", payload: t.payload }, { franchiseIds: [A.id], isCommissioner: true }), false);
});

test("comments on a closed trade are refused, as the page's can.comment says (declined, then by the commissioner too)", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db);
  const [A, B] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  await declineTrade(db, t.id, B.id, null, NOW + 1000);
  await assert.rejects(commentTrade(db, t.id, A.id, "Come on", NOW + 2000), code("bad_state"));
  await assert.rejects(commentTrade(db, t.id, "commissioner", "Noted", NOW + 2000, { byCommissioner: true }), code("bad_state"));
});

test("a trade's comments stay with its teams and the commissioner once it is public; offers, counters and Fantasy Baseball Leagues's notes show to all", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db, { faab: { budget: 100 }, trades: { review: "window", windowHours: 24 } });
  const [A, B, C] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), note: "Fair deal", nowMs: NOW });
  await commentTrade(db, t.id, B.id, "My closer is hurt, between us", NOW + 1000);
  await acceptTrade(db, t.id, B.id, NOW + 2000);
  const outsider = await tradePage(db, league, t.id, { franchiseId: C.id, isCommissioner: false }, { ranks, nowMs: NOW + 3000 });
  assert.ok(outsider, "an accepted trade is league business");
  assert.ok(!outsider!.thread.some((x: any) => x.kind === "note"), "no comment in the thread");
  assert.ok(!outsider!.timeline.some((e) => /closer is hurt/.test(e.text)), "nor in the timeline");
  assert.ok(outsider!.thread.some((x: any) => x.kind === "offer" && x.text === "Fair deal"), "the offer's own note stays");
  for (const viewer of [{ franchiseId: A.id, isCommissioner: false }, { franchiseId: C.id, isCommissioner: true }]) {
    const page = await tradePage(db, league, t.id, viewer, { ranks, nowMs: NOW + 3000 });
    assert.ok(page!.thread.some((x: any) => x.kind === "note" && /closer is hurt/.test(x.text)), "the teams and the commissioner still read it");
  }
  assert.deepEqual(tradeThreadFor([{ by: "system", kind: "note", text: "Closed" }, { by: A.id, kind: "note", text: "hi" }, { by: "commissioner", kind: "note", text: "ok" }, { by: A.id, kind: "counter", text: "how about" }], t, { franchiseIds: [C.id], isCommissioner: false }).map((x) => x.text), ["Closed", "how about"]);
});

test("Should Fix 10: money a trade sends that the team no longer has reads as a sentence naming the team", () => {
  assert.equal(tradeMoneyShort({ team: "Harbor Hawks", what: "FAAB", unit: "$", have: 0, sending: 5, settled: true }), "Harbor Hawks no longer has the $5 FAAB this trade sends.");
  assert.equal(tradeMoneyShort({ team: "Harbor Hawks", what: "FAAB", unit: "$", have: 3, sending: 5 }), "Harbor Hawks has $3 FAAB left, not the $5 FAAB this trade sends.");
});

test("Should Fix 12/13: an approved trade is not under review, a weekly hold reads heldForWeek, and each state maps once", async () => {
  const { db } = await createTestDb();
  const { league, f } = await seed(db, { faab: { budget: 100 }, trades: { review: "window", windowHours: 24 } });
  const [A, B] = f;
  await addPlayer(db, league.id, A.id, "p-a", { season: SEASON });
  await addPlayer(db, league.id, B.id, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: A.id, assets: swap(A, "p-a", B, "p-b"), nowMs: NOW });
  const open = await tradePage(db, league, t.id, { franchiseId: B.id, isCommissioner: false }, { ranks, nowMs: NOW });
  assert.equal(open!.trade.flowStatus, "waitingOnYou");
  const theirs = await tradePage(db, league, t.id, { franchiseId: A.id, isCommissioner: false }, { ranks, nowMs: NOW });
  assert.equal(theirs!.trade.flowStatus, "waitingOnThem");
  await acceptTrade(db, t.id, B.id, NOW + 1000);
  const review = await tradePage(db, league, t.id, { franchiseId: B.id, isCommissioner: false }, { ranks, nowMs: NOW + 2000 });
  assert.equal(review!.trade.flowStatus, "commissionerReview");
  await processTradeWindows(db, league.id, NOW + 25 * H);
  const held = await tradePage(db, league, t.id, { franchiseId: B.id, isCommissioner: false }, { ranks, nowMs: NOW + 25 * H });
  assert.equal(held!.review, null, "approved: no longer under review");
  assert.equal(held!.trade.flowStatus, "goesThroughTonight");
  assert.equal(await settleTrade(db, t.id, NOW + 25 * H), "executed");
  // Pure: the weekly hold, the review rule and the rest.
  const s = (status: string, payload: any = {}, o: any = {}) => tradeFlowStatus({ status, acceptances: [], payload }, { mine: A.id, teams: [A.id, B.id], expired: false, underReview: false, reviewMode: null, ...o });
  assert.equal(s("accepted", { effectiveOn: "2027-05-17", heldFor: "week" }), "heldForWeek");
  assert.equal(s("accepted", {}, { underReview: true, reviewMode: "vote" }), "leagueVote");
  assert.equal(s("offered", {}, { expired: true }), "expired");
  assert.deepEqual(["executed", "declined", "withdrawn", "expired", "vetoed", "reversed", "countered", "taken"].map((x) => s(x)), ["done", "declined", "withdrawn", "expired", "vetoed", "reversed", "countered", "closedPlayerMoved"]);
  assert.equal(tradeUnderReview("accepted", { mode: "window", votes: {}, windowEndsAt: null } as any, { effectiveOn: "2027-05-11" }), false);
  assert.equal(tradeUnderReview("accepted", { mode: "window", votes: {}, windowEndsAt: null } as any), true);
});

test("sharedDealAsset finds the same player from the same team, or a shared pick, in two deals", () => {
  assert.deepEqual(sharedDealAsset([{ kind: "player", playerId: "p1", from: "a", to: "b" }] as any, [{ kind: "player", playerId: "p1", from: "a", to: "c" }] as any), { playerId: "p1", from: "a" });
  assert.equal(sharedDealAsset([{ kind: "player", playerId: "p1", from: "a", to: "b" }] as any, [{ kind: "player", playerId: "p1", from: "c", to: "a" }] as any), null);
  assert.deepEqual(sharedDealAsset([{ kind: "pick", pickId: "k1", from: "a", to: "b" }] as any, [{ kind: "swap", pickId: "k9", otherPickId: "k1", from: "c", to: "b" }] as any), { pickId: "k1" });
});
