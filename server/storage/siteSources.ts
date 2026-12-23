import { rankingSources as rankingSourcesTable } from "@shared/schema";
import { isNull, type AnyColumn, type SQL } from "drizzle-orm";

/** The one test for a public source: FanRanked's own (no user_id). A member's board never passes, whatever it is
 *  named, so a read that picks sources by name (the ADP feeds) uses this too. Pass the alias when a query names
 *  ranking_sources under one (`alias(rankingSources, "rs")` renders as rs.user_id). */
export function siteSourceOnly(table: { userId: AnyColumn } = rankingSourcesTable): SQL {
  return isNull(table.userId);
}
