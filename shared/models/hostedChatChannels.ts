/**
 * League chat channels.
 * The rules are shared/hosted/chatChannels.ts and the I/O server/hosted/chatChannels.ts. The chat line's own
 * channel_id, reply_to and edited_at columns are NOT in the hosted_league_chat model: they are read and written with
 * raw SQL behind columnExists until the migration is confirmed in production.
 */
import { pgTable, varchar, timestamp, uuid, index, text, integer, boolean } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedChatChannels = pgTable("hosted_chat_channels", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  /** The name shown, Discord style: lower case letters, digits and hyphens. */
  slug: varchar("slug", { length: 100 }).notNull(),
  /** 'talk' or 'feed'. */
  kind: varchar("kind", { length: 8 }).notNull().default("talk"),
  /** Which FanRanked updates land in a feed channel. */
  feedKey: varchar("feed_key", { length: 24 }),
  /** The channel every line with no channel belongs to. */
  isMain: boolean("is_main").notNull().default(false),
  /** Commissioners only. */
  isPrivate: boolean("is_private").notNull().default(false),
  readOnly: boolean("read_only").notNull().default(false),
  topic: varchar("topic", { length: 300 }),
  position: integer("position").notNull().default(0),
  // The league's Discord channel this one is paired with (shared/hosted/discordChannels.ts), the webhook its lines go
  // out through (token encrypted) and the newest Discord message read from it.
  discordChannelId: varchar("discord_channel_id", { length: 32 }),
  discordWebhookId: varchar("discord_webhook_id", { length: 32 }),
  discordWebhookToken: text("discord_webhook_token"),
  discordSeenId: varchar("discord_seen_id", { length: 32 }),
  createdBy: varchar("created_by", { length: 64 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
}, (t) => [
  index("hosted_chat_channels_league_idx").on(t.leagueId, t.position),
]);
