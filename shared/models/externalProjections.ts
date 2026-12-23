import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { players } from "./players";

// ─── External Projections (Steamer, ZiPS, Depth Charts, etc.) ───────────────
export const externalProjections = pgTable("external_projections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  projectionSystem: varchar("projection_system", { length: 30 }).notNull(), // steamer, zips, depthcharts
  playerType: varchar("player_type", { length: 10 }).notNull(), // hitter, pitcher

  // Raw projected stats from the source system (all available fields preserved)
  projectedStats: jsonb("projected_stats").notNull(),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_ext_proj_player_season_system").on(
    table.playerId, table.season, table.projectionSystem
  ),
  index("idx_ext_proj_season").on(table.season),
  index("idx_ext_proj_system").on(table.projectionSystem),
]);

export type DbExternalProjection = typeof externalProjections.$inferSelect;
export type InsertExternalProjection = typeof externalProjections.$inferInsert;
