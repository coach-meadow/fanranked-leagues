import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedTradeFlags } from "../../shared/models/hostedTradeFlags";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { addPlayer } from "./rosterEngine";
import { proposeTrade, acceptTrade, commissionerResolveTrade, reverseTrade } from "./transactionEngine";
import { acceptAndSettle, settleTrade } from "./testTrades";
import { flagTrade, tradeSignals, listFlags, reversalProblem } from "./tradeGovernance";
import { resolveTradeLimits, validateReviewPolicy, TRADE_DEFAULTS } from "@shared/hosted/transactions";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { eq, sql } from "drizzle-orm";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
const DAY = 86_400_000;
let uniq = 700;

async function seed(db: any, settings: any, teams = 4) {
  const [league] = await db.insert(hostedLeagues).values({ name: "Gov League", commissionerUserId: "commish", teamCount: teams, seasonYear: SEASON, inviteCode: `gov-${uniq++}`, state: "in_season", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `gov-${uniq}-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  return { league, ids };
}
const ranks = { staff: new Map<string, number>([["star", 5], ["scrub", 300]]), dynasty: new Map<string, number>() };

test("disputes: one per team, the third extends a review window by a day once, the commissioner hears", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, ids } = await seed(db, { faab: { budget: 100 }, trades: { review: "window", windowHours: 48 } }, 5);
  const [fA, fB, fC, fD, fE] = ids;
  await addPlayer(db, league.id, fA, "p-a", { season: SEASON });
  await addPlayer(db, league.id, fB, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "player", playerId: "p-a" }, { from: fB, to: fA, kind: "player", playerId: "p-b" }], nowMs: NOW });
  await assert.rejects(flagTrade(db, t.id, fC, "no", NOW), (e: DraftEngineError) => e.code === "bad_request");
  await acceptAndSettle(db, t.id, fB, NOW);
  const [row0] = await db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'tradeId' = ${t.id}`);
  const endsBefore = (row0.review as any).windowEndsAt;
  assert.deepEqual(await flagTrade(db, t.id, fC, "Way too lopsided for a contender", NOW + 1000), { count: 1, extended: false });
  await assert.rejects(flagTrade(db, t.id, fC, "again", NOW + 2000), (e: DraftEngineError) => e.code === "already_flagged");
  await flagTrade(db, t.id, fD, "Same here", NOW + 3000);
  const third = await flagTrade(db, t.id, fE, "Three of us now", NOW + 4000);
  assert.deepEqual(third, { count: 3, extended: true });
  const [row1] = await db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'tradeId' = ${t.id}`);
  assert.equal(Date.parse((row1.review as any).windowEndsAt) - Date.parse(endsBefore), DAY);
  const notes = await db.select().from(hostedNotifications).where(eq(hostedNotifications.type, "trade_flagged"));
  assert.equal(notes.length, 3);
  assert.equal(notes[0].userId, "commish");
  const flags = await listFlags(db, league.id, [t.id]);
  assert.equal(flags[t.id].filter((f) => f.kind === "dispute").length, 3);
});

test("signals: a lopsided deal and a repeat pair are noted beside the trade when it goes to review; a veto needs a reason", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, ids } = await seed(db, { faab: { budget: 100 }, trades: { review: "commissioner" } }, 3);
  const [fA, fB] = ids;
  const T = Date.now();
  await addPlayer(db, league.id, fA, "star", { season: SEASON });
  await addPlayer(db, league.id, fB, "scrub", { season: SEASON });
  // Two earlier deals between the same pair inside 30 days (FAAB only, so nothing needs a roster).
  for (let i = 0; i < 2; i++) {
    const prior = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "faab", amount: 1 }, { from: fB, to: fA, kind: "faab", amount: 1 }], nowMs: T - (10 - i) * DAY });
    await acceptTrade(db, prior.id, fB, T - (10 - i) * DAY);
    await commissionerResolveTrade(db, prior.id, "approve", "commish", T - (10 - i) * DAY + 1000, league.id);
    await settleTrade(db, prior.id, T - (10 - i) * DAY + 1000);
  }
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "player", playerId: "star" }, { from: fB, to: fA, kind: "player", playerId: "scrub" }], nowMs: T });
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const live = await tradeSignals(db, row, t, { ranks, nowMs: T });
  assert.deepEqual(live.map((s) => s.rule).sort(), ["lopsided", "repeat_pair"]);
  await acceptTrade(db, t.id, fB, T);
  const stored = await db.select().from(hostedTradeFlags).where(eq(hostedTradeFlags.tradeId, t.id));
  assert.ok(stored.some((f: any) => f.kind === "signal" && f.rule === "repeat_pair"), JSON.stringify(stored));
  await assert.rejects(commissionerResolveTrade(db, t.id, "veto", "commish", T + 1000, league.id), (e: DraftEngineError) => e.code === "reason_required");
  const veto = await commissionerResolveTrade(db, t.id, "veto", "commish", T + 1000, league.id, "Star for a scrub is not a real deal");
  assert.equal(veto.status, "vetoed");
  const [after] = await db.select().from(hostedTransactions).where(sql`${hostedTransactions.ref}->>'tradeId' = ${t.id}`);
  assert.match((after.review as any).reason, /Star for a scrub/);
});

test("limits: a per-pair limit refuses the next deal; a reversal after the window needs a dispute", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, ids } = await seed(db, { faab: { budget: 100 }, trades: { perPairLimit: 1, reversalDays: 14 } }, 3);
  const [fA, fB] = ids;
  assert.deepEqual(resolveTradeLimits(league.settings), { perSeasonLimit: 0, perPairLimit: 1, reversalDays: 14 });
  await addPlayer(db, league.id, fA, "p-a", { season: SEASON });
  await addPlayer(db, league.id, fB, "p-b", { season: SEASON });
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "player", playerId: "p-a" }, { from: fB, to: fA, kind: "player", playerId: "p-b" }], nowMs: NOW });
  await acceptAndSettle(db, t.id, fB, NOW);
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "faab", amount: 5 }, { from: fB, to: fA, kind: "faab", amount: 5 }], nowMs: NOW + 1000 }), (e: DraftEngineError) => e.code === "trade_limit");
  // Fifteen days later the reversal is closed; a dispute (raised while it was open) reopens it.
  await assert.rejects(reverseTrade(db, t.id, "commish", NOW + 15 * DAY, "collusion dispute"), (e: DraftEngineError) => e.code === "reversal_closed");
  await db.insert(hostedTradeFlags).values({ leagueId: league.id, tradeId: t.id, franchiseId: ids[2], kind: "dispute", reason: "Looked fishy" });
  const back = await reverseTrade(db, t.id, "commish", NOW + 15 * DAY, "collusion dispute");
  assert.equal(back.status, "reversed");
});

test("trade limits live in shared/hosted/transactions.ts: the caps, the defaults and the validator's words (W118)", () => {
  assert.equal(validateReviewPolicy({ perSeasonLimit: 201 }), "Trades per Team per Season must be a whole number from 0 to 200.");
  assert.equal(resolveTradeLimits({ trades: { reversalDays: 400 } }).reversalDays, 365);
  assert.deepEqual(resolveTradeLimits({}), TRADE_DEFAULTS);
});

test("a one-day reversal window says one day, not one days", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league } = await seed(db, { trades: { reversalDays: 1 } }, 2);
  const late = await reversalProblem(db, league, { id: "00000000-0000-4000-8000-000000000001", executedAt: new Date(NOW) }, NOW + 2 * DAY);
  assert.equal(late, "This trade took effect more than 1 day ago. A reversal that late needs a flag on the trade.");
});
