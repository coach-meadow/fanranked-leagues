/**
 * Co-managers. Two new tables, so the models are
 * safe to carry before the migration lands: nothing else inserts here, and server/hosted/coManagers.ts reads and writes
 * them only behind tableExists. Rules: shared/hosted/coManagers.ts.
 */
import { sql } from "drizzle-orm";
import { pgTable, varchar, timestamp, uuid, uniqueIndex, index } from "drizzle-orm/pg-core";

/** One row per co-manager of a team. The owner is hosted_franchises.user_id, never a row here. */
export const hostedTeamManagers = pgTable("hosted_team_managers", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  userId: varchar("user_id").notNull(),
  role: varchar("role", { length: 16 }).notNull().default("co_manager"),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  addedBy: varchar("added_by"),
}, (t) => [
  uniqueIndex("hosted_team_managers_team_user_idx").on(t.franchiseId, t.userId),
  index("hosted_team_managers_league_idx").on(t.leagueId),
  index("hosted_team_managers_user_idx").on(t.userId),
]);

/** A team's co-manager invite link: one live per team (revoked_at null). */
export const hostedTeamManagerInvites = pgTable("hosted_team_manager_invites", {
  code: varchar("code", { length: 24 }).primaryKey(),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export type HostedTeamManager = typeof hostedTeamManagers.$inferSelect;
