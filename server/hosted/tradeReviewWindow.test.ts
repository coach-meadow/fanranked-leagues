/**
 * WP6 6.1 and 6.2: an accepted trade that cannot execute is recorded, announced once and expires after three
 * days; a commissioner review has a window, tells the commissioners it is waiting, reminds them a day before the
 * end, and goes through with no decision (D7). pglite, no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades, hostedTransactions } from "../../shared/models/hostedTransactions";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { proposeTrade, acceptTrade, commissionerResolveTrade, processTradeWindows, remindReviewClosing, BLOCKED_TRADE_EXPIRY_MS } from "./transactionEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { settleTrade, settleTrades } from "./testTrades";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const H = 3_600_000;
let uniq = 6100;

async function seed(db: any, trades: any, extra: any = {}) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Window League", commissionerUserId: "commish", teamCount: 4,
    seasonYear: 2027, inviteCode: `win-${uniq++}`, state: "in_season", settings: { faab: { budget: 100 }, trades, ...extra },
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 4; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `win-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: franchises[0].id, playerId: "p-a", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: franchises[1].id, playerId: "p-b", slot: "bench", acquiredVia: "draft" },
  ]);
  return { league, franchises };
}

const swap = (f: any[]) => [
  { kind: "player" as const, playerId: "p-a", from: f[0].id, to: f[1].id },
  { kind: "player" as const, playerId: "p-b", from: f[1].id, to: f[0].id },
];

const notices = (db: any, leagueId: string, type: string) =>
  db.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, type)));
const tradeRow = async (db: any, id: string) => (await db.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0];
const ledgerRow = async (db: any, id: string) => (await db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'tradeId' = ${id}`))[0];

test("6.1 blocked trade: the failure is recorded on the trade, everyone hears once, and it expires three days after the first failure", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { review: "window", windowHours: 1 }, { commissioners: { co: ["co1"] } });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: swap(franchises) });
  await acceptTrade(db, t.id, franchises[1].id, NOW);
  // p-a leaves T1 behind the engine's back (an import, a commissioner fix), so the execution cannot find it.
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));

  const first = NOW + 2 * H;
  assert.deepEqual(await processTradeWindows(db, league.id, first), { executed: 0, vetoed: 0 });
  let tr = await tradeRow(db, t.id);
  assert.equal(tr.status, "accepted", "the trade stays accepted for the commissioner to fix");
  assert.match(tr.payload.blocked.reason, /no longer on .*roster/);
  assert.equal(tr.payload.blocked.firstAt, new Date(first).toISOString());
  assert.equal(tr.payload.blocked.notified, true);
  let blocked = await notices(db, league.id, "trade_blocked");
  assert.deepEqual(blocked.map((n: any) => n.userId).sort(), ["co1", "commish", "u1", "u2"], "both teams, the commissioner and the co-commissioner");
  assert.ok(blocked.every((n: any) => /no longer on .*roster/.test(n.payload.reason) && n.payload.url.includes(t.id)));
  assert.ok(blocked.filter((n: any) => n.payload.forCommissioner).every((n: any) => ["commish", "co1"].includes(n.userId)));

  // The next two sweeps retry and fail again: the reason refreshes, nobody hears twice.
  await processTradeWindows(db, league.id, first + 15 * 60_000);
  await processTradeWindows(db, league.id, first + 2 * 86_400_000);
  tr = await tradeRow(db, t.id);
  assert.equal(tr.status, "accepted");
  assert.equal(tr.payload.blocked.at, new Date(first + 2 * 86_400_000).toISOString());
  assert.equal(tr.payload.blocked.firstAt, new Date(first).toISOString());
  assert.equal((await notices(db, league.id, "trade_blocked")).length, 4);

  // Three days after the first failure the trade expires with the usual expiry notice.
  await processTradeWindows(db, league.id, first + BLOCKED_TRADE_EXPIRY_MS);
  tr = await tradeRow(db, t.id);
  assert.equal(tr.status, "expired");
  assert.equal(tr.payload.closedBy, "blocked");
  assert.equal((await ledgerRow(db, t.id)).status, "expired");
  const expired = await notices(db, league.id, "trade_expired");
  assert.deepEqual(expired.map((n: any) => `${n.userId}:${n.payload.reason}`).sort(), ["u1:blocked", "u2:blocked"]);
  assert.deepEqual(await processTradeWindows(db, league.id, first + BLOCKED_TRADE_EXPIRY_MS + H), { executed: 0, vetoed: 0 });
});

test("6.1 blocked trade: the commissioner's Retry (resolve approve) goes through once the problem is fixed", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { review: "window", windowHours: 1 });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: swap(franchises) });
  await acceptTrade(db, t.id, franchises[1].id, NOW);
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));
  await processTradeWindows(db, league.id, NOW + 2 * H);
  assert.equal((await tradeRow(db, t.id)).status, "accepted");
  // Retry while it is still broken fails with the same reason and changes nothing.
  await assert.rejects(commissionerResolveTrade(db, t.id, "approve", "commish", NOW + 3 * H, league.id), (e: any) => e.code === "asset_not_owned");
  assert.equal((await tradeRow(db, t.id)).status, "accepted");
  // The player comes back; Retry executes.
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "p-a", slot: "bench", acquiredVia: "commissioner" });
  const r = await commissionerResolveTrade(db, t.id, "approve", "commish", NOW + 4 * H, league.id);
  // approved, it goes through at the next day boundary.
  assert.equal(r.status, "accepted");
  assert.equal(await settleTrade(db, t.id, NOW + 4 * H), "executed");
  const [pa] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));
  assert.equal(pa.franchiseId, franchises[1].id);
});

test("6.2 commissioner review: the commissioners hear it is waiting, get a reminder a day out, and the trade goes through at the window's end (D7)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { review: "commissioner" }, { commissioners: { co: ["co1"] } });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: swap(franchises) });
  const a = await acceptTrade(db, t.id, franchises[1].id, NOW);
  assert.deepEqual([a.status, a.review], ["accepted", "commissioner"]);

  // The notice names the two teams, links the trade and says when the window ends (72 hours by default).
  const needed = await notices(db, league.id, "trade_review_needed");
  assert.deepEqual(needed.map((n: any) => n.userId).sort(), ["co1", "commish"]);
  assert.equal(needed[0].payload.teams, "T1 and T2");
  assert.equal(needed[0].payload.closesAt, new Date(NOW + 72 * H).toISOString());
  assert.equal(needed[0].payload.url, `/leagues/fun/${league.id}?tab=league&trade=${t.id}`);
  const ledger = await ledgerRow(db, t.id);
  assert.deepEqual([ledger.status, ledger.review.mode, ledger.review.windowEndsAt], ["review", "commissioner", new Date(NOW + 72 * H).toISOString()]);

  // Nothing closes early; the reminder fires a day before the end, once, to both commissioners.
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 71 * H), { executed: 0, vetoed: 0 });
  assert.deepEqual(await remindReviewClosing(db, NOW + 47 * H), { reminded: 0 });
  assert.deepEqual(await remindReviewClosing(db, NOW + 48 * H + 60_000), { reminded: 1 });
  assert.deepEqual(await remindReviewClosing(db, NOW + 50 * H), { reminded: 0 });
  const closing = await notices(db, league.id, "trade_review_closing");
  assert.deepEqual(closing.map((n: any) => n.userId).sort(), ["co1", "commish"]);
  assert.ok(closing.every((n: any) => n.payload.noDecision === true));

  // The window ends with no decision: approved, executed, and the league hears why.
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 72 * H), { executed: 0, vetoed: 0 });
  assert.equal((await tradeRow(db, t.id)).payload.heldFor, "day", "approved; it waits for the day boundary");
  assert.deepEqual(await settleTrades(db, league.id, NOW + 72 * H), { executed: 1, vetoed: 0 });
  assert.equal((await tradeRow(db, t.id)).status, "executed");
  const [pa] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p-a")));
  assert.equal(pa.franchiseId, franchises[1].id);
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((c: any) => c.body === "Approved: the commissioner's review window ended with no decision."), JSON.stringify(chat.map((c: any) => c.body)));
  assert.equal((await notices(db, league.id, "trade_executed")).length, 2);
});

test("6.2 commissioner review: the commissioner can still veto or approve inside the window, and the league's reviewHours sets its length", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { review: "commissioner", reviewHours: 24 });
  const t1 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: swap(franchises) });
  await acceptTrade(db, t1.id, franchises[1].id, NOW);
  assert.equal((await ledgerRow(db, t1.id)).review.windowEndsAt, new Date(NOW + 24 * H).toISOString());
  const veto = await commissionerResolveTrade(db, t1.id, "veto", "commish", NOW + 20 * H, league.id, "not even close");
  assert.equal(veto.status, "vetoed");
  assert.deepEqual(await processTradeWindows(db, league.id, NOW + 25 * H), { executed: 0, vetoed: 0 });
  assert.equal((await tradeRow(db, t1.id)).status, "vetoed");

  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: swap(franchises), nowMs: NOW + 26 * H });
  await acceptTrade(db, t2.id, franchises[1].id, NOW + 26 * H);
  const ok = await commissionerResolveTrade(db, t2.id, "approve", "commish", NOW + 27 * H, league.id);
  assert.equal(ok.status, "accepted");
  assert.equal(await settleTrade(db, t2.id, NOW + 27 * H), "executed");
});
