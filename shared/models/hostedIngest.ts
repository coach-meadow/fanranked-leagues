/** FanRanked Leagues Phase A — stat-ingest log (migration 0035; source column + composite key from 0058). */
import { pgTable, date, integer, timestamp, varchar, primaryKey } from "drizzle-orm/pg-core";

export const hostedIngestLog = pgTable("hosted_ingest_log", {
  gameDate: date("game_date").notNull(),
  // Which feed this row schedules: statsapi (box scores) | statcast (HR distance etc.)
  source: varchar("source", { length: 16 }).notNull().default("statsapi"),
  firstSyncedAt: timestamp("first_synced_at", { withTimezone: true }).notNull().defaultNow(),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).notNull().defaultNow(),
  syncCount: integer("sync_count").notNull().default(1),
  eventsInserted: integer("events_inserted").notNull().default(0),
  corrections: integer("corrections").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.gameDate, t.source] }),
]);
