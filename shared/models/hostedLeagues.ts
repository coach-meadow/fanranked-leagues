/**
 * FanRanked Leagues (hosted platform) — P1 schema.
 * Created by migrations/0029_hosted_leagues_p1.sql (NOT applied to prod
 * without explicit approval; tests run against pglite).
 *
 * Design notes:
 * - `hosted_` prefix keeps the namespace clear of the read-only sync tables
 *   (league_connections et al), which continue unchanged.
 * - Draft picks are FIRST-CLASS ASSETS (FR-DFT-5): rows exist independent of
 *   any draft, carry provenance, and survive trades across seasons.
 * - Selections are idempotent via unique (draft_id, pick_no) (FR-DFT-7).
 * - League settings live in typed jsonb (scoring/roster/cap config) so P2
 *   engines extend the shape without migrations for every knob.
 */
import { sql } from "drizzle-orm";
import {
  pgTable,
  varchar,
  text,
  integer,
  boolean,
  numeric,
  timestamp,
  jsonb,
  uuid,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

// ── Leagues ──────────────────────────────────────────────────────────────────

export const hostedLeagues = pgTable("hosted_leagues", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name", { length: 80 }).notNull(),
  leagueType: varchar("league_type", { length: 16 }).notNull().default("dynasty"), // dynasty | keeper | redraft
  // Phase 4 (migration 0058): format + season/postseason mode + discoverability.
  kind: varchar("kind", { length: 24 }).notNull().default("dynasty"), // dynasty | long_ball | one_and_done | october_box
  mode: varchar("mode", { length: 12 }).notNull().default("season"), // season | postseason
  visibility: varchar("visibility", { length: 12 }).notNull().default("private"), // private | public | sample (read-only showcase, server/hosted/sample.ts)
  commissionerUserId: varchar("commissioner_user_id").notNull(),
  teamCount: integer("team_count").notNull(),
  seasonYear: integer("season_year").notNull(),
  // setup -> predraft -> drafting -> in_season -> offseason (P2 expands)
  state: varchar("state", { length: 16 }).notNull().default("setup"),
  inviteCode: varchar("invite_code", { length: 24 }).notNull(),
  // Scoring/roster/cap configuration — typed in shared/hosted/leagueSettings.ts
  settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
  // Pre-fill provenance (FR-IMP-1/2): the synced league this was created from.
  sourceConnectionId: varchar("source_connection_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_leagues_invite_idx").on(t.inviteCode),
  // 0096: /leagues/fun/<number> lookups (server/hosted/fun/leagueNumber.ts).
  index("hosted_leagues_league_number_idx").on(sql`(settings->>'leagueNumber')`),
]);

// ── Franchises (persistent team identities) ─────────────────────────────────

export const hostedFranchises = pgTable("hosted_franchises", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  abbrev: varchar("abbrev", { length: 6 }),
  // Null until a manager claims the team (FR-ONB-3); commissioner-managed meanwhile.
  userId: varchar("user_id"),
  claimToken: varchar("claim_token", { length: 24 }).notNull(),
  // 1-based draft slot for the startup draft; rookie drafts derive their own order.
  draftPosition: integer("draft_position"),
  // Phase 4: cached season points for pick-based formats (ledger stays the truth).
  pointsCache: numeric("points_cache", { precision: 10, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // Team color (migration 0115, Oct 29 2026): "#RRGGBB" a manager picks in Team Settings, null for none. The rule
  // (palette, format, the block's text colors) is shared/hosted/teamColor.ts.
  color: text("color"),
}, (t) => [
  index("hosted_franchises_league_idx").on(t.leagueId),
  uniqueIndex("hosted_franchises_claim_idx").on(t.claimToken),
]);

// ── Draft picks as assets (FR-DFT-5) ─────────────────────────────────────────

export const hostedDraftPicks = pgTable("hosted_draft_picks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  season: integer("season").notNull(),
  round: integer("round").notNull(),
  originalFranchiseId: uuid("original_franchise_id").notNull(),
  currentFranchiseId: uuid("current_franchise_id").notNull(),
  // Chain of custody: [{fromFranchiseId, toFranchiseId, tradeId?, at}]
  provenance: jsonb("provenance").notNull().default(sql`'[]'::jsonb`),
  // Set once the pick is consumed by a draft selection.
  usedByDraftId: uuid("used_by_draft_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_picks_league_idx").on(t.leagueId),
  uniqueIndex("hosted_picks_identity_idx").on(t.leagueId, t.season, t.round, t.originalFranchiseId),
]);

// ── Drafts ───────────────────────────────────────────────────────────────────

export const hostedDrafts = pgTable("hosted_drafts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  type: varchar("type", { length: 12 }).notNull().default("startup"), // startup | rookie
  mode: varchar("mode", { length: 8 }).notNull().default("slow"), // slow | live (D5) | offline
  status: varchar("status", { length: 12 }).notNull().default("scheduled"), // scheduled | active | paused | complete
  rounds: integer("rounds").notNull(),
  // Snake by default; third-round reversal is a common dynasty startup wrinkle.
  thirdRoundReversal: boolean("third_round_reversal").notNull().default(false),
  pickClockSeconds: integer("pick_clock_seconds").notNull(), // hours-scale slow, minutes-scale live
  // Overnight pause window in league-local minutes-of-day; null = no pause (FR-DFT-1).
  pauseStartMinutes: integer("pause_start_minutes"),
  pauseEndMinutes: integer("pause_end_minutes"),
  timezone: varchar("timezone", { length: 40 }).notNull().default("America/New_York"),
  // Franchise ids in round-1 order.
  draftOrder: jsonb("draft_order").notNull(),
  // Pool definition (FR-DFT-6): {kind: "universe"} | {kind: "fypd", classYear} | {kind: "custom", ...}
  poolFilter: jsonb("pool_filter").notNull().default(sql`'{"kind":"universe"}'::jsonb`),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  currentPickNo: integer("current_pick_no"),
  currentPickDeadline: timestamp("current_pick_deadline", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_drafts_league_idx").on(t.leagueId),
]);

// ── Selections (made picks; idempotent) ──────────────────────────────────────

export const hostedDraftSelections = pgTable("hosted_draft_selections", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: uuid("draft_id").notNull(),
  pickNo: integer("pick_no").notNull(), // 1-based overall
  round: integer("round").notNull(),
  slotInRound: integer("slot_in_round").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(), // FK into existing players entity system (FR-PLR-2)
  // user | autopick | commissioner
  madeBy: varchar("made_by", { length: 16 }).notNull().default("user"),
  madeByUserId: varchar("made_by_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_selections_pickno_idx").on(t.draftId, t.pickNo), // FR-DFT-7 idempotency
  // Copies of each player (migration 0090, PREPARED NOT APPLIED): a team drafts a player once; replaces hosted_selections_player_idx.
  uniqueIndex("hosted_selections_franchise_player_idx").on(t.draftId, t.franchiseId, t.playerId),
  index("hosted_selections_draft_player_idx").on(t.draftId, t.playerId),
  index("hosted_selections_franchise_idx").on(t.franchiseId),
]);

// ── Queues + watchlists (per franchise per draft) ────────────────────────────

export const hostedDraftQueues = pgTable("hosted_draft_queues", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: uuid("draft_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  // Ordered player ids; autopick consumes from the top (FR-DFT-3).
  queue: jsonb("queue").notNull().default(sql`'[]'::jsonb`),
  watchlist: jsonb("watchlist").notNull().default(sql`'[]'::jsonb`),
  autopickEnabled: boolean("autopick_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_queues_identity_idx").on(t.draftId, t.franchiseId),
]);

// ── Draft chat (FR-SOC-1) ────────────────────────────────────────────────────

export const hostedDraftChat = pgTable("hosted_draft_chat", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: uuid("draft_id").notNull(),
  userId: varchar("user_id").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_chat_draft_idx").on(t.draftId, t.createdAt),
]);

// ── Draft event log (realtime fan-out source; sequence-numbered, FR-DFT-7) ──

export const hostedDraftEvents = pgTable("hosted_draft_events", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: uuid("draft_id").notNull(),
  seq: integer("seq").notNull(),
  type: varchar("type", { length: 24 }).notNull(), // pick_made | clock_started | paused | resumed | undo | seat_reassigned | draft_completed | chat
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_events_seq_idx").on(t.draftId, t.seq),
]);


export const hostedLeagueAudit = pgTable("hosted_league_audit", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  actorUserId: varchar("actor_user_id").notNull(),
  action: varchar("action", { length: 40 }).notNull(),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_audit_league_idx").on(t.leagueId, t.createdAt),
]);

// ── Constitution versions (migration 0144, applied Dec 4 2026) ────────────────
// A league constitution's earlier versions, one row each. The current version, its read marks and its signatures stay
// in hosted_leagues.settings.constitution; server/hosted/constitution.ts moves a version here when a newer one replaces it.
export const hostedConstitutionVersions = pgTable("hosted_constitution_versions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull().references(() => hostedLeagues.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  body: text("body").notNull(),
  summary: text("summary"),
  articles: jsonb("articles"),
  byUserId: varchar("by_user_id"),
  byName: text("by_name"),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_constitution_versions_league_id_version_key").on(t.leagueId, t.version),
  index("hosted_constitution_versions_league_idx").on(t.leagueId, t.version),
]);

// ── Notifications outbox (FR-NTF; email-first) ───────────────────────────────

export const hostedNotifications = pgTable("hosted_notifications", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  leagueId: uuid("league_id"),
  draftId: uuid("draft_id"),
  type: varchar("type", { length: 32 }).notNull(), // on_the_clock | clock_warning | pick_made | draft_paused | draft_resumed | draft_complete
  channel: varchar("channel", { length: 12 }).notNull().default("email"), // email | push
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending | sent | failed | superseded
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  error: text("error"),
}, (t) => [
  index("hosted_notif_status_idx").on(t.status, t.scheduledAt),
  // 0096: dedupe reads by league + type, and the member inbox by user + league.
  index("hosted_notif_league_type_idx").on(t.leagueId, t.type, t.scheduledAt.desc()),
  index("hosted_notif_user_league_idx").on(t.userId, t.leagueId, t.scheduledAt.desc()),
]);

export type HostedLeague = typeof hostedLeagues.$inferSelect;
export type HostedFranchise = typeof hostedFranchises.$inferSelect;
export type HostedDraft = typeof hostedDrafts.$inferSelect;
export type HostedDraftPick = typeof hostedDraftPicks.$inferSelect;
export type HostedDraftSelection = typeof hostedDraftSelections.$inferSelect;
