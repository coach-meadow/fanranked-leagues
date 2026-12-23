/** What executed trades did to a team's adds (shared/hosted/tradedAdds.ts has the rule). */
import { and, eq, sql } from "drizzle-orm";
import { hostedTrades, type TradeAsset } from "@shared/models/hostedTransactions";
import { netTradedAdds } from "@shared/hosted/tradedAdds";
import type { HostedDb } from "./core/db";

/** Adds a team got in trades for a season, less the adds it sent. A reversed trade no longer counts. */
export async function tradedAddsFor(db: HostedDb, leagueId: string, franchiseId: string, season: number): Promise<number> {
  const rows: { payload: unknown }[] = await db.select({ payload: hostedTrades.payload }).from(hostedTrades).where(and(
    eq(hostedTrades.leagueId, leagueId), eq(hostedTrades.status, "executed"),
    sql`${hostedTrades.payload} @> '{"assets":[{"kind":"adds"}]}'::jsonb`,
  ));
  return netTradedAdds(rows.flatMap((r) => (r.payload as { assets?: TradeAsset[] }).assets ?? []), franchiseId, season);
}
