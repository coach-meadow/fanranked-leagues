import { db } from "../db";
import { sql } from "drizzle-orm";

/** One player's capture on one platform for one day, several captures that day averaged. */
export interface OwnershipDay { playerId: string; sourceName: string; day: string; percentOwned: number | null; percentStarted: number | null }

/**
 * The daily ownership archive for a set of players between two days, inclusive, bucketed by the stored capture day
 * as the Waiver Wire Radar buckets it: the Team tab's Ownership view (Team Page Views wave C, Oct 30 2026) folds it
 * with shared/ownershipTrend.ts. One query for a roster.
 */
export async function getOwnershipDaily(playerIds: string[], fromDay: string, toDay: string): Promise<OwnershipDay[]> {
  const ids = Array.from(new Set(playerIds));
  if (!ids.length) return [];
  const result: any = await db.execute(sql`
    select oh.player_id, rs.name as source_name, oh.scraped_at::date::text as day,
           avg(oh.percent_owned) as owned, avg(oh.percent_started) as started
    from ownership_history oh
    join ranking_sources rs on rs.id = oh.source_id
    where oh.player_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      and oh.scraped_at::date between ${fromDay}::date and ${toDay}::date
    group by 1, 2, 3`);
  const num = (v: unknown) => (v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  return (result.rows as any[]).map((r) => ({ playerId: String(r.player_id), sourceName: String(r.source_name), day: String(r.day), percentOwned: num(r.owned), percentStarted: num(r.started) }));
}
