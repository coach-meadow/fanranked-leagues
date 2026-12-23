import { sql } from "drizzle-orm";
import { pgTable, varchar, boolean, text, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "../auth";

// Provider credentials (OAuth tokens + encrypted user secrets). Server-only in
// practice; see server/crypto.ts for the AES-GCM helpers.

export const yahooOAuthTokens = pgTable("yahoo_oauth_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  tokenType: varchar("token_type", { length: 50 }).notNull().default("bearer"),
  expiresAt: timestamp("expires_at").notNull(),
  scope: text("scope"),
  isAdminToken: boolean("is_admin_token").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_yahoo_tokens_user").on(table.userId),
]);

export const fantraxUserSecrets = pgTable("fantrax_user_secrets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // text (not varchar) because stored values are AES-GCM ciphertext whose
  // length depends on the plaintext. See server/crypto.ts. Both credentials
  // are independent: the FXEA User Secret ID drives league discovery/import,
  // the session cookie authenticates the internal fxpa API (private-league
  // trade history). A row may hold either or both (migration 0045).
  userSecretId: text("user_secret_id"),
  sessionCookie: text("session_cookie"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_fantrax_secrets_user").on(table.userId),
]);

export const espnUserSecrets = pgTable("espn_user_secrets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Both values hold AES-GCM ciphertext when encryption is enabled; use text
  // so ciphertext length isn't capped.
  espnS2: text("espn_s2").notNull(),
  swid: text("swid").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_espn_secrets_user").on(table.userId),
]);

export const cbsUserSecrets = pgTable("cbs_user_secrets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_cbs_secrets_user").on(table.userId),
]);

// RealTime Fantasy Sports (rtsports.com) has no OAuth or public API; like the
// FantasyPros integration, we log in server-side with the user's site
// credentials, so we store the email + password (both AES-GCM encrypted at
// rest — text, so ciphertext length isn't capped).
export const rtsportsUserSecrets = pgTable("rtsports_user_secrets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(), // RTS login email, encrypted
  password: text("password").notNull(),    // RTS password, encrypted
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_rtsports_secrets_user").on(table.userId),
]);

export const insertYahooOAuthTokenSchema = createInsertSchema(yahooOAuthTokens).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertFantraxUserSecretSchema = createInsertSchema(fantraxUserSecrets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertEspnUserSecretSchema = createInsertSchema(espnUserSecrets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCbsUserSecretSchema = createInsertSchema(cbsUserSecrets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertYahooOAuthToken = z.infer<typeof insertYahooOAuthTokenSchema>;
export type InsertFantraxUserSecret = z.infer<typeof insertFantraxUserSecretSchema>;
export type InsertEspnUserSecret = z.infer<typeof insertEspnUserSecretSchema>;
export type InsertCbsUserSecret = z.infer<typeof insertCbsUserSecretSchema>;

export type DbYahooOAuthToken = typeof yahooOAuthTokens.$inferSelect;
export type DbFantraxUserSecret = typeof fantraxUserSecrets.$inferSelect;
export type DbEspnUserSecret = typeof espnUserSecrets.$inferSelect;
export type DbCbsUserSecret = typeof cbsUserSecrets.$inferSelect;
export type DbRtsportsUserSecret = typeof rtsportsUserSecrets.$inferSelect;
