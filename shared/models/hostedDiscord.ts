/**
 * Discord integration tables. Every reader probes for the table first.
 */
import { pgTable, varchar, timestamp, uuid, index, text, jsonb, integer, boolean, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** One Discord account per FanRanked user (migration 0084). Tokens are encrypted at rest. */
export const userDiscordLinks = pgTable("user_discord_links", {
  userId: varchar("user_id", { length: 64 }).primaryKey(),
  discordUserId: varchar("discord_user_id", { length: 32 }).notNull().unique(),
  discordUsername: varchar("discord_username", { length: 64 }).notNull(),
  discordGlobalName: varchar("discord_global_name", { length: 64 }),
  avatarHash: varchar("avatar_hash", { length: 64 }),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  scopes: text("scopes").notNull().default(""),
  dmChannelId: varchar("dm_channel_id", { length: 32 }),
  dmClosedAt: timestamp("dm_closed_at", { withTimezone: true }),
  linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A league's connected server (migration 0085). `channels` maps league|trades|waivers|draft|chat to channel ids. */
export const hostedDiscordGuilds = pgTable("hosted_discord_guilds", {
  leagueId: uuid("league_id").primaryKey(),
  guildId: varchar("guild_id", { length: 32 }).notNull(),
  guildName: varchar("guild_name", { length: 120 }),
  channels: jsonb("channels").notNull().default(sql`'{}'::jsonb`),
  webhookId: varchar("webhook_id", { length: 32 }),
  webhookToken: text("webhook_token"),
  roleId: varchar("role_id", { length: 32 }),
  connectedBy: varchar("connected_by", { length: 64 }).notNull(),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  status: varchar("status", { length: 16 }).notNull().default("connected"),
  lastError: text("last_error"),
  lastPostAt: timestamp("last_post_at", { withTimezone: true }),
  posts: integer("posts").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_discord_guilds_guild_idx").on(t.guildId),
]);

/** Messages the bot posted, so a trade card can be edited in place and a button click can find its trade. */
export const hostedDiscordMessages = pgTable("hosted_discord_messages", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  kind: varchar("kind", { length: 24 }).notNull(),
  refId: varchar("ref_id", { length: 64 }),
  channelId: varchar("channel_id", { length: 32 }).notNull(),
  messageId: varchar("message_id", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_discord_messages_ref_idx").on(t.leagueId, t.kind, t.refId),
  index("hosted_discord_messages_msg_idx").on(t.messageId),
]);

/**
 * Who a Discord member is in a league (migration 0126, probed): the team the commissioner matched them to in the
 * Connect a Discord Server flow, or that they are not in the league. A linked FanRanked account wins over a row here.
 */
export const hostedDiscordMembers = pgTable("hosted_discord_members", {
  leagueId: uuid("league_id").notNull(),
  discordUserId: varchar("discord_user_id", { length: 32 }).notNull(),
  username: varchar("username", { length: 64 }),
  displayName: varchar("display_name", { length: 64 }),
  nickname: varchar("nickname", { length: 64 }),
  franchiseId: uuid("franchise_id"),
  notInLeague: boolean("not_in_league").notNull().default(false),
  matchedHow: varchar("matched_how", { length: 12 }).notNull().default("commissioner"),
  matchedByUser: varchar("matched_by_user", { length: 64 }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.leagueId, t.discordUserId] }),
  index("hosted_discord_members_team_idx").on(t.leagueId, t.franchiseId),
]);
