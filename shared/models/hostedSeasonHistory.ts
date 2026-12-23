/**
 * hosted_season_history (migration 0087, PREPARED NOT APPLIED): the detail
 * behind an archived season, one row per (league, season, kind). Written by
 * the Yahoo full-league import; read by the History panel and the all-time
 * record book. Used only after schemaProbe.tableExists says the table is
 * there.
 *
 * Imported kinds (shared/hosted/historyShapes.ts), from the Yahoo and Fantrax
 * imports: standings, matchups, draft, transactions, rosters, on the season
 * they describe. fx_bundle is what the Fantrax Helper relays for the Fantrax
 * import (hosted/fantraxFullImport.ts), on its season.
 *
 * Derived kinds FanRanked writes (source "fanranked"). Seasons 0 and 1 below
 * are not years, so every reader filters by kind:
 *  - trade_values   one season's trade prices, on that season (tradeHistoryPricing.ts)
 *  - trade_stints   the replayed holding stints, on the newest imported season (tradeHistoryStints.ts)
 *  - trade_ledger   the normalized imported trades, on the newest imported season (tradeHistoryLedger.ts)
 *  - trade_pickfix  the commissioner's pick answers, season 0 (tradeHistoryLedger.ts)
 *  - trade_teamlog  the Team Log: its progress on season 0, one row per season it read (teamLog.ts)
 *  - trade_summary  the stored League History summary: payload on season 0, meta on season 1 (tradeSummaryCache.ts)
 *  - host_sync_base what the old host had at the last sync, season 0: the sync's three-way base (rosterRefresh.ts)
 */
import { pgTable, integer, timestamp, jsonb, uuid, varchar, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedSeasonHistory = pgTable("hosted_season_history", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  season: integer("season").notNull(),
  /** standings | matchups | draft | transactions | rosters (shared/hosted/historyShapes.ts), or a kind listed in the header. */
  kind: varchar("kind", { length: 16 }).notNull(),
  source: varchar("source", { length: 20 }).notNull().default("yahoo"),
  data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_season_history_kind_idx").on(t.leagueId, t.season, t.kind),
]);

export const SEASON_HISTORY_TABLE = "hosted_season_history";
