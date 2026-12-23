/**
 * hosted_app_devices and hosted_live_activities (migration 0119, PREPARED NOT APPLIED): the iPhone app's installs and
 * the drafts each one follows on the Lock Screen. Read and written only by server/hosted/liveActivity.ts and
 * liveActivityPush.ts, after their tableExists probe says both are there.
 */
import { pgTable, varchar, timestamp, uuid, integer, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const APP_DEVICES_TABLE = "hosted_app_devices";
export const LIVE_ACTIVITIES_TABLE = "hosted_live_activities";

export const hostedAppDevices = pgTable(APP_DEVICES_TABLE, {
  /** The app's own install id, so a repeat POST lands on the same row. */
  id: uuid("id").primaryKey(),
  userId: varchar("user_id", { length: 64 }).notNull(),
  platform: varchar("platform", { length: 10 }).notNull().default("ios"),
  /** Apple's push-to-start token. Never logged, never sent back. */
  pushToStartToken: varchar("push_to_start_token", { length: 512 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_app_devices_user_idx").on(t.userId),
  uniqueIndex("hosted_app_devices_start_token_idx").on(t.pushToStartToken).where(sql`push_to_start_token is not null`),
]);

export const hostedLiveActivities = pgTable(LIVE_ACTIVITIES_TABLE, {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id", { length: 64 }).notNull(),
  deviceId: uuid("device_id").notNull(),
  draftId: uuid("draft_id").notNull(),
  /** One running activity's token; null until iOS hands one over. Never logged, never sent back. */
  updateToken: varchar("update_token", { length: 512 }),
  /** When the push-to-start went out, so it goes once. */
  startedAt: timestamp("started_at", { withTimezone: true }),
  /** How far through hosted_draft_events this row has been told. */
  lastSeq: integer("last_seq").notNull().default(0),
  lastPushedAt: timestamp("last_pushed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_live_activities_device_draft_idx").on(t.deviceId, t.draftId),
  uniqueIndex("hosted_live_activities_token_idx").on(t.updateToken).where(sql`update_token is not null`),
  index("hosted_live_activities_draft_idx").on(t.draftId),
  index("hosted_live_activities_user_idx").on(t.userId),
]);
