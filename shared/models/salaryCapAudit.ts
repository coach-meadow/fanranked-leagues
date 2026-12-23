// league_cap_audit — the cap book's change log (shared league access Phase 2,
// migration 0055). One row per write to the Salary Cap / Keepers module: WHO
// (actor_user_id), WHAT (action + small jsonb payload), WHERE (provider team
// id for team-scoped changes, null for league-wide). Written best-effort by
// server/storage/capAudit.storage.ts; read by the cap tab's "Changes" panel.
import { sql } from "drizzle-orm";
import { pgTable, varchar, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { leagueConnections } from "./leagues/connections";

export const CAP_AUDIT_ACTIONS = [
  "settings_saved",
  "contract_created",
  "contract_updated",
  "contract_cut",
  "contract_deleted",
  "keepers_marked",
  "member_keepers_marked",
  "adjustment_added",
  "adjustment_removed",
  "season_advanced",
  "keepers_locked",
  "keepers_unlocked",
  /** Dedupe marker for the lock-reminder email job, not a user-visible change. */
  "keeper_reminder_sent",
] as const;
export type CapAuditAction = (typeof CAP_AUDIT_ACTIONS)[number];

export function isCapAuditAction(v: unknown): v is CapAuditAction {
  return typeof v === "string" && (CAP_AUDIT_ACTIONS as readonly string[]).includes(v);
}

export const leagueCapAudit = pgTable("league_cap_audit", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  actorUserId: varchar("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 40 }).$type<CapAuditAction>().notNull(),
  /** Provider team id the change touched; null for league-wide changes. */
  teamId: varchar("team_id", { length: 100 }),
  /** Action-specific detail (names, ids, deltas) — small, never a full config. */
  payload: jsonb("payload").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_cap_audit_connection_created").on(table.leagueConnectionId, table.createdAt),
]);

export type DbLeagueCapAudit = typeof leagueCapAudit.$inferSelect;
export type InsertLeagueCapAudit = typeof leagueCapAudit.$inferInsert;
