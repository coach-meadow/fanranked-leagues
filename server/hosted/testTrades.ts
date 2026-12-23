/**
 * Test helper. A final trade parks as `accepted` until
 * five minutes past the next Eastern midnight; settleTrades runs the trade sweep then, as the 15-minute worker does.
 * Test code only.
 */
import { eq } from "drizzle-orm";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { dayBoundaryRunAt } from "../../shared/hosted/waivers";
import { etDate } from "../../shared/hosted/etTime";
import { processTradeWindows, acceptTrade } from "./transactionEngine";
import type { HostedDb } from "./core/db";

/** When a trade final at `nowMs` goes through: five past the next Eastern midnight. */
export const nextTradeRunAt = (nowMs: number) => dayBoundaryRunAt(etDate(nowMs, 1));

/** Run the trade sweep at the day boundary after `nowMs`. */
export function settleTrades(db: HostedDb, leagueId: string, nowMs: number) {
  return processTradeWindows(db, leagueId, nextTradeRunAt(nowMs));
}

/** Let the day boundary after `nowMs` pass for this trade's league; returns the trade's status afterwards. */
export async function settleTrade(db: HostedDb, tradeId: string, nowMs: number): Promise<string> {
  const [t] = await (db as any).select({ leagueId: hostedTrades.leagueId }).from(hostedTrades).where(eq(hostedTrades.id, tradeId));
  await settleTrades(db, t.leagueId, nowMs);
  const [after] = await (db as any).select({ status: hostedTrades.status }).from(hostedTrades).where(eq(hostedTrades.id, tradeId));
  return after.status;
}

/** Accept, then, when that made the trade final, let the day boundary pass. Returns the trade's status afterwards. */
export async function acceptAndSettle(db: HostedDb, tradeId: string, franchiseId: string, nowMs: number, opts: { drops?: string[] } = {}): Promise<any> {
  const r: any = await acceptTrade(db, tradeId, franchiseId, nowMs, opts);
  if (r?.status !== "accepted" || r?.heldFor !== "day") return r;
  return { ...r, status: await settleTrade(db, tradeId, nowMs) };
}
