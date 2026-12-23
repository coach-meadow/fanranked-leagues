import { siteName } from "../../league-site/identity";
/**
 * A trade as the engine holds it: its row and payload, the teams in it, its thread, and the locks every trade write
 * takes in the same order.
 */
import { and, eq, sql } from "drizzle-orm";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedLeagueAudit, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { tradeWindowOpen, type TradeMessage } from "@shared/hosted/trades";
import { err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { assertChatClean } from "./chatSafetyError";
import { columnExists } from "./schemaProbe";

export type PickRow = typeof hostedDraftPicks.$inferSelect;

/** hosted_trades.payload as the engine reads and writes it: the deal, its thread and the marks a hold, a block or an accept leaves. Other keys ride along. */
export interface TradePayload {
  assets: TradeAsset[]; thread?: TradeMessage[]; effectiveOn?: string; heldFor?: string; byCommissioner?: boolean; acceptedOffseason?: boolean;
  acceptedAt?: Record<string, string>; blocked?: { reason?: string; at?: string; firstAt?: string; notified?: boolean } | null; reminded?: { expiry?: boolean; review?: boolean };
  [key: string]: unknown;
}

/** A hosted_trades row with its jsonb columns as the engine holds them. */
export type TradeRow = Omit<typeof hostedTrades.$inferSelect, "payload" | "acceptances"> & { payload: TradePayload; acceptances: string[] };

/** A share of a traded player's salary the giving team keeps (hosted_contracts.retained). */
export interface RetainedShare { franchiseId?: string; pct?: number; throughSeason?: number; tradeId?: string }

/** A team with the people who run it, as attachCoManagers returns it. */
export type TeamRow = { id: string; userId: string | null; coManagerUserIds?: readonly string[] | null };

/** The league row as the deadline sweep takes it from a caller that already read it. */
export type LoadedLeague = { id: string; settings: unknown; seasonYear: number; mode?: string | null };

/** A league's saved calendar and the settings the trade window reads, as tradeWindowOpen takes them. */
export type WindowSettings = Parameters<typeof tradeWindowOpen>[4];

export function involvedFranchises(assets: TradeAsset[]): string[] {
  return Array.from(new Set(assets.flatMap((a) => [a.from, a.to])));
}

/** Migration 0079 on: trades carry a group, a version and the proposing user. */
export const tradesV2On = (db: HostedDb) => columnExists(db, "hosted_trades", "group_id");

/**
 * A trade's note or comment reaches the other teams (the thread, the notice, the push), so the league chat's word filter
 * refuses it the same way: 422 chat_refused (chatSafetyError.ts, App Review Guideline 1.2). It runs before anything is read
 * or written. Swearing and trash talk still go through.
 */
export const assertTradeWordsClean = (text: unknown) => assertChatClean(String(text ?? ""));

export const TEST_OFFER_ACTION = "admin_test_offer";

/** An admin test offer is for looking at, never for moving players: it cannot be accepted or countered, only rejected. */
export async function assertNotTestOffer(q: HostedDb, leagueId: string, tradeId: string) {
  const [row] = await q.select({ id: hostedLeagueAudit.id }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, TEST_OFFER_ACTION), sql`${hostedLeagueAudit.payload}->>'tradeId' = ${tradeId}`)).limit(1);
  if (row) throw err("not_allowed", `This is a test offer on ${siteName()} and cannot be accepted or countered. Reject it to clear it.`);
}

/** The trade row, locked for the rest of the transaction so two accepts, votes or sweeps cannot both act on it. */
export async function lockTrade(tx: HostedDb, tradeId: string): Promise<TradeRow> {
  const [trade] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
  return trade;
}

/**
 * One league's trade acceptances and executions, one at a time (respec Must Fix 2): two teams accepting two offers that
 * send the same player at the same moment cannot both see the other still open. Taken before any trade row is locked,
 * so it never waits inside a row lock another holder of it needs.
 */
export async function lockLeagueTrades(tx: HostedDb, leagueId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hosted_trades'), hashtext(${String(leagueId)}))`);
}

/** The league a trade is in, read without a lock (to take lockLeagueTrades first). */
export async function tradeLeagueId(tx: HostedDb, tradeId: string): Promise<string | null> {
  const [t] = await tx.select({ leagueId: hostedTrades.leagueId }).from(hostedTrades).where(eq(hostedTrades.id, tradeId));
  return t?.leagueId ?? null;
}

export async function appendThread(tx: HostedDb, trade: TradeRow, msg: TradeMessage) {
  const payload = { ...trade.payload, thread: [...(trade.payload.thread ?? []), msg] };
  await tx.update(hostedTrades).set({ payload, updatedAt: new Date(Date.parse(msg.at)) }).where(eq(hostedTrades.id, trade.id));
  return payload;
}
