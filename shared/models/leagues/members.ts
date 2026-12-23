// Shared league access.
// A synced league stays owned by ONE user (league_connections.user_id, the
// commissioner, whose provider credentials feed the sync). Other users JOIN it
// through an invite and get a league_members row with a role and, once
// claimed, the PROVIDER team id of their team (the same id leagueRosters.teamId
// and league_player_contracts.team_id use, so it survives re-syncs).
// The owner needs no row: server/middleware/requireLeagueAccess.ts treats
// connection.user_id === req.user.id as commissioner. Rows are never deleted on
// removal.
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { users } from "../auth";
import { leagueConnections } from "./connections";

export const LEAGUE_ROLES = ["commissioner", "co_commissioner", "member"] as const;
export type LeagueRole = (typeof LEAGUE_ROLES)[number];

/** Roles an invite may hand out (nobody becomes commissioner through a link). */
export const INVITE_ROLES = ["co_commissioner", "member"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const LEAGUE_MEMBER_STATUSES = ["active", "removed"] as const;
export type LeagueMemberStatus = (typeof LEAGUE_MEMBER_STATUSES)[number];

/** Higher = more access. `roleAtLeast(role, min)` is the one comparison. */
const ROLE_RANK: Record<LeagueRole, number> = { member: 1, co_commissioner: 2, commissioner: 3 };

export function isLeagueRole(v: unknown): v is LeagueRole {
  return typeof v === "string" && (LEAGUE_ROLES as readonly string[]).includes(v);
}

export function isInviteRole(v: unknown): v is InviteRole {
  return typeof v === "string" && (INVITE_ROLES as readonly string[]).includes(v);
}

export function roleAtLeast(role: LeagueRole, min: LeagueRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

export const leagueMembers = pgTable("league_members", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 20 }).$type<LeagueRole>().notNull().default("member"),
  /** Provider team id the member claimed; null until claimed. */
  teamId: varchar("team_id", { length: 100 }),
  status: varchar("status", { length: 20 }).$type<LeagueMemberStatus>().notNull().default("active"),
  invitedBy: varchar("invited_by").references(() => users.id, { onDelete: "set null" }),
  inviteId: varchar("invite_id"),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("uq_league_members_connection_user").on(table.leagueConnectionId, table.userId),
  index("idx_league_members_user").on(table.userId),
]);

export const leagueInvites = pgTable("league_invites", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 64 }).notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  defaultRole: varchar("default_role", { length: 20 }).$type<InviteRole>().notNull().default("member"),
  /** Pin the invite to one provider team: the joiner lands already claimed. */
  teamId: varchar("team_id", { length: 100 }),
  /** Who it was sent to (informational; the token is the credential). */
  email: varchar("email", { length: 255 }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  /** null = unlimited. */
  maxUses: integer("max_uses"),
  uses: integer("uses").notNull().default(0),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("uq_league_invites_token").on(table.token),
  index("idx_league_invites_connection").on(table.leagueConnectionId),
]);

export type DbLeagueMember = typeof leagueMembers.$inferSelect;
export type InsertLeagueMember = typeof leagueMembers.$inferInsert;
export type DbLeagueInvite = typeof leagueInvites.$inferSelect;
export type InsertLeagueInvite = typeof leagueInvites.$inferInsert;

/** What every league response tells the client about the signed-in viewer. */
export interface LeagueViewer {
  role: LeagueRole;
  /** The viewer's team (provider team id): the claimed team for a member, the
   *  connection's provider_team_id for the owner. Null until claimed. */
  teamId: string | null;
  /** True when the viewer is the connection owner (whose credentials sync it). */
  isOwner: boolean;
}

/** An invite as the join page previews it: nothing a stranger with the link
 *  should not learn beyond the league's name and shape. */
export interface InvitePreview {
  token: string;
  leagueId: string;
  leagueName: string;
  sport: string;
  provider: string;
  seasonYear: number;
  teamCount: number;
  defaultRole: InviteRole;
  pinnedTeamId: string | null;
  pinnedTeamName: string | null;
  /** Dead link reasons; null = joinable. */
  unavailable: "expired" | "revoked" | "used_up" | "not_found" | null;
}

/** Whether an invite row can still be joined right now. */
export function inviteAvailability(inv: Pick<DbLeagueInvite, "expiresAt" | "revokedAt" | "maxUses" | "uses"> | null | undefined, now = new Date()): InvitePreview["unavailable"] {
  if (!inv) return "not_found";
  if (inv.revokedAt) return "revoked";
  if (inv.expiresAt && inv.expiresAt.getTime() <= now.getTime()) return "expired";
  if (inv.maxUses != null && inv.uses >= inv.maxUses) return "used_up";
  return null;
}
