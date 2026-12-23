import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, text, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "../auth";
import { leagueGroups, leagueConnections, type DbLeagueGroup, type DbLeagueConnection } from "./connections";

export interface LeagueGroupWithConnections extends DbLeagueGroup {
  connections: DbLeagueConnection[];
}

// Managers table - stores manager profiles for team ownership tracking
export const managers = pgTable("managers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueGroupId: varchar("league_group_id").notNull().references(() => leagueGroups.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  providerManagerId: varchar("provider_manager_id", { length: 100 }),
  yahooGuid: varchar("yahoo_guid", { length: 100 }),
  fantraxManagerId: varchar("fantrax_manager_id", { length: 100 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_managers_group").on(table.leagueGroupId),
  index("idx_managers_provider").on(table.providerManagerId),
  index("idx_managers_yahoo_guid").on(table.yahooGuid),
]);

// League Group Teams - persistent team identity across seasons (franchises)
export const leagueGroupTeams = pgTable("league_group_teams", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueGroupId: varchar("league_group_id").notNull().references(() => leagueGroups.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_group_teams_group").on(table.leagueGroupId),
]);

// Team Season Links - maps each season's team to a persistent team identity
export const teamSeasonLinks = pgTable("team_season_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueGroupTeamId: varchar("league_group_team_id").notNull().references(() => leagueGroupTeams.id, { onDelete: "cascade" }),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  providerTeamKey: varchar("provider_team_key", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  seasonYear: integer("season_year").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_season_links_group_team").on(table.leagueGroupTeamId),
  index("idx_season_links_connection").on(table.leagueConnectionId),
]);

// Team Manager History - tracks which manager owned which team in each year
export const teamManagerHistory = pgTable("team_manager_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueGroupTeamId: varchar("league_group_team_id").notNull().references(() => leagueGroupTeams.id, { onDelete: "cascade" }),
  managerId: varchar("manager_id").notNull().references(() => managers.id, { onDelete: "cascade" }),
  seasonYear: integer("season_year").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_manager_history_team").on(table.leagueGroupTeamId),
  index("idx_manager_history_manager").on(table.managerId),
]);

// Insert schemas for new tables
export const insertManagerSchema = createInsertSchema(managers).omit({
  id: true,
  createdAt: true,
});

export const insertLeagueGroupTeamSchema = createInsertSchema(leagueGroupTeams).omit({
  id: true,
  createdAt: true,
});

export const insertTeamSeasonLinkSchema = createInsertSchema(teamSeasonLinks).omit({
  id: true,
  createdAt: true,
});

export const insertTeamManagerHistorySchema = createInsertSchema(teamManagerHistory).omit({
  id: true,
  createdAt: true,
});

// Types for new tables
export type InsertManager = z.infer<typeof insertManagerSchema>;
export type InsertLeagueGroupTeam = z.infer<typeof insertLeagueGroupTeamSchema>;
export type InsertTeamSeasonLink = z.infer<typeof insertTeamSeasonLinkSchema>;
export type InsertTeamManagerHistory = z.infer<typeof insertTeamManagerHistorySchema>;

export type DbManager = typeof managers.$inferSelect;
export type DbLeagueGroupTeam = typeof leagueGroupTeams.$inferSelect;
export type DbTeamSeasonLink = typeof teamSeasonLinks.$inferSelect;
export type DbTeamManagerHistory = typeof teamManagerHistory.$inferSelect;
