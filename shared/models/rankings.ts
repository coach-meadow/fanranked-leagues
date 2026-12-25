import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, real, index, uniqueIndex, jsonb, customType } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { players } from "./players";
import { users } from "./auth";

export const rankingSources = pgTable("ranking_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name", { length: 255 }).notNull(),
  url: varchar("url", { length: 500 }).notNull(),
  author: varchar("author", { length: 255 }),
  modesSupported: text("modes_supported").array().notNull(),
  formatTags: text("format_tags").array().notNull().default([]),
  updateFrequency: varchar("update_frequency", { length: 50 }).notNull().default("weekly"),
  lastUpdated: timestamp("last_updated").defaultNow(),
  lastScrapedAt: timestamp("last_scraped_at"),
  // When the source's *content* last actually changed, as opposed to when the
  // scraper last ran. Many sources publish a Top-300/400 article once and then
  // sit at the same URL for months while the scraper still pulls it daily —
  // lastScrapedAt would show "today" but the data is stale. Updated in
  // BaseScraper.processRankings only when the scraped content hash differs
  // from the prior successful scrape's hash. Used to flag staleness in the
  // admin UI and to exclude sources beyond SOURCE_STALENESS_DAYS from the
  // ranked-source consensus computation.
  lastChangedAt: timestamp("last_changed_at"),
  isActive: boolean("is_active").notNull().default(true),
  isArchived: boolean("is_archived").notNull().default(false),
  // Self-authored sources (scraperType="manual") start as drafts so unfinished
  // edits don't appear on the public live view. Flipped via the admin editor.
  isDraft: boolean("is_draft").notNull().default(false),
  publishedAt: timestamp("published_at"),
  // Optional publish cutoff for self-authored sources: only ranks 1..N are
  // served on the public page, even though the editor holds the full list.
  // Lets the author keep editing (and tiering) a deep list while showing
  // readers just the top slice. NULL = publish every entry. Chosen in the
  // publish dialog each time the list goes live.
  publishedRankLimit: integer("published_rank_limit"),
  // When true, this source's entries are excluded from the consensus
  // computation and from the source-comparison view on player detail pages.
  // Used by self-authored / spotlight rankings that should live at their own
  // URL but shouldn't pollute the multi-source consensus average.
  excludeFromConsensus: boolean("exclude_from_consensus").notNull().default(false),
  // Markdown intro shown at the top of the public page and the top of every
  // auto-generated blog post on publish. Author-level commentary on the list
  // itself ("here's how I think about dynasty in 2026, here are my caveats").
  // Distinct from per-entry blurbs; rendered separately.
  introBlurb: text("intro_blurb"),
  // Weekly-post accumulation markers (self-authored sources only). Rankings
  // blog posts are composed on demand from the editor — NOT on every publish —
  // and each post rolls up everything since the previous one: rank deltas are
  // measured against the latest publish snapshot taken at or before
  // `lastPostAt` (derived, never stored), and the candidate commentary is
  // every blurb whose blurbPublishedAt is after it.
  //   lastPostAt = when the most recent post was (last) composed.
  //   prevPostAt = when the post before that was composed — a same-day
  //                recompose measures from here so regenerating today's post
  //                doesn't drop the notes it already contained.
  lastPostAt: timestamp("last_post_at"),
  prevPostAt: timestamp("prev_post_at"),
  cronSchedule: varchar("cron_schedule", { length: 100 }),
  logoUrl: varchar("logo_url", { length: 500 }),
  scraperType: varchar("scraper_type", { length: 50 }),
  scraperConfig: text("scraper_config"),
  // Health tracking — populated by the scheduler after each scrape run.
  // Surfaces into the PRD §13 source-health dashboard.
  lastSuccessAt: timestamp("last_success_at"),
  lastFailureAt: timestamp("last_failure_at"),
  lastError: text("last_error"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
  // ── User Boards ──
  // Owning user for a self-authored board created from a member's account,
  // as opposed to a staff/scraped source. NULL for every source that predates
  // this feature (staff manual sources, scrapers) — that's the "is this a
  // user board at all" test used throughout server/routes/userBoards.routes.ts.
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  // Who can read this board: 'private' (owner only), 'unlisted' (link-only,
  // no directory listing), 'public' (indexable, shows on /u/:username).
  // Meaningless for userId=null rows (staff/scraped sources use isDraft
  // instead). Public sharing is free per the Jul 12 2026 decision — this
  // column is NOT Pro-gated.
  visibility: varchar("visibility", { length: 10 }).notNull().default("private"),
  // Per-user URL slug for /api/u/:username/boards/:slug. Unique per owner
  // (not globally) via the partial index below — two different users can
  // both have a "dynasty" board. NULL for non-user sources.
  slug: varchar("slug", { length: 60 }),
}, (table) => [
  index("idx_ranking_sources_user").on(table.userId),
  // Partial unique index: only enforced for actual user boards (userId not
  // null). Staff/scraped sources have userId=null and slug=null, which would
  // otherwise collide under a normal unique constraint (NULL <> NULL in SQL
  // makes that safe anyway, but the WHERE clause makes the intent explicit
  // and keeps the index small).
  uniqueIndex("idx_ranking_sources_user_slug").on(table.userId, table.slug).where(sql`${table.userId} is not null`),
]);

// Append-only log of scrape failures that exhausted all retries. Used by the
// admin health dashboard to review recent failures without scraping container
// logs. Rows are small (truncated error text) and safe to let accumulate, but
// a periodic cleanup keeping ~30 days would be reasonable.
export const scrapeFailures = pgTable("scrape_failures", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  mode: varchar("mode", { length: 20 }),
  attempts: integer("attempts").notNull(),
  error: text("error").notNull(),
  failedAt: timestamp("failed_at").defaultNow(),
}, (table) => [
  index("idx_scrape_failures_source").on(table.sourceId),
  index("idx_scrape_failures_failed_at").on(table.failedAt),
]);

export const rankingEntries = pgTable("ranking_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  mode: varchar("mode", { length: 20 }).notNull(),
  rank: integer("rank").notNull(),
  tier: integer("tier"),
  notes: text("notes"),
  // Reader-facing markdown commentary for self-authored sources (scraperType
  // "manual"). Distinct from `notes` so internal scout-style annotations and
  // public-facing blurbs don't collide. Always null for scraped sources.
  //
  // `blurb` is the LIVE / published copy — what the public dedicated-URL page
  // and the auto-generated blog post read. `draftBlurb` is the editor's
  // work-in-progress copy: every save in the admin editor writes here, never
  // touching the live column. On Publish, draftBlurb is copied into blurb for
  // every entry where the two differ, snapshotted to blurb_history, and the
  // source flips out of draft mode. This gives a true "stage everything,
  // publish all at once" workflow without each save going live.
  blurb: text("blurb"),
  draftBlurb: text("draft_blurb"),
  // The moment the CURRENT live blurb was published. Unlike `updatedAt` (which
  // is bumped on every reorder/rank change), this only moves when the blurb
  // text itself is published — so a blurb keeps its original date across list
  // reorders and no-op republishes. Null when there is no live blurb. The
  // public player page dates each take off this. See the publish handler in
  // myRankings.routes.ts.
  blurbPublishedAt: timestamp("blurb_published_at"),
  scrapedPlayerName: varchar("scraped_player_name", { length: 255 }),
  scrapeJobId: varchar("scrape_job_id"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_ranking_entries_source").on(table.sourceId),
  index("idx_ranking_entries_player").on(table.playerId),
  index("idx_ranking_entries_mode").on(table.mode),
  index("idx_ranking_entries_scrape_job").on(table.scrapeJobId),
  // One entry per source/player/mode — the writer already guarantees this
  // within a batch (seenPlayerIds), but overlapping delete-then-insert scrapes
  // of the same source doubled whole lists twice. With the constraint, the second
  // concurrent insert fails its transaction instead of silently duplicating.
  // Created on prod by server/scripts/dedupeRankingEntries.ts.
  uniqueIndex("idx_ranking_entries_source_player_mode").on(table.sourceId, table.playerId, table.mode),
]);

// Every
// PATCH to a ranking_entry's blurb writes a new row here so the editor can
// surface prior versions (a "what did I say last week?" timeline) and the
// public page can show "updated DATE" without losing the prior commentary.
// Scoped to the entry; deletes cascade when the entry is removed.
export const rankingEntryBlurbHistory = pgTable("ranking_entry_blurb_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  entryId: varchar("entry_id").notNull().references(() => rankingEntries.id, { onDelete: "cascade" }),
  blurb: text("blurb"),
  editedBy: varchar("edited_by", { length: 255 }),
  editedByEmail: varchar("edited_by_email", { length: 255 }),
  editedAt: timestamp("edited_at").notNull().defaultNow(),
}, (table) => [
  index("idx_blurb_history_entry").on(table.entryId),
  index("idx_blurb_history_edited_at").on(table.editedAt),
]);

export type DbRankingEntryBlurbHistory = typeof rankingEntryBlurbHistory.$inferSelect;

// bytea isn't built into drizzle's pg-core; declared here for image blobs (also bug_report_images).
export const bytea = customType<{ data: Buffer }>({
  dataType() {
    return "bytea";
  },
});

// Images embedded in staff commentary blurbs — pasted or dropped into the
// admin blurb editor, which uploads here and inserts `![](/api/images/:id)`
// markdown. Stored in Postgres (not on disk) because Railway's filesystem is
// wiped on every deploy. Occasional small screenshots only; if volume ever
// grows, migrate to object storage (R2) and keep the same URL shape.
export const blurbImages = pgTable("blurb_images", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  contentType: varchar("content_type", { length: 100 }).notNull(),
  byteSize: integer("byte_size").notNull(),
  data: bytea("data").notNull(),
  createdBy: varchar("created_by", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow(),
});

// Snapshot of a source's full ordered list taken every time the source is
// published. The publish endpoint reads the most-recent prior snapshot to
// compute riser/faller deltas for the auto-generated blog post. Stored as
// JSONB rather than a child table because the entire list is read together
// and we never query individual players across snapshots.
export const rankingPublishSnapshots = pgTable("ranking_publish_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  publishedAt: timestamp("published_at").notNull().defaultNow(),
  // Array of { playerId, playerName, rank } for each entry at publish time.
  // playerName is denormalised so the blog post still shows the correct name
  // if a player is renamed (or deleted) before the next publish.
  ranks: jsonb("ranks").notNull(),
  totalEntries: integer("total_entries").notNull(),
  // Computed recap of what THIS publish changed vs. the prior snapshot:
  // rank movers, notes that went live, biggest riser/faller. Stored as a
  // PublishSummary blob so the public "Update history" changelog can render
  // each publish without recomputing deltas. Null for the first-ever publish
  // (no prior to diff) and for any snapshot written before this column existed.
  summary: jsonb("summary").$type<PublishSummary>(),
}, (table) => [
  index("idx_publish_snapshots_source").on(table.sourceId),
  index("idx_publish_snapshots_published_at").on(table.publishedAt),
]);

export type DbRankingPublishSnapshot = typeof rankingPublishSnapshots.$inferSelect;

/** One player's rank movement between two consecutive publishes.
 *  delta > 0 = moved UP the list (rank number decreased). */
export interface PublishRankDelta {
  playerId: string;
  playerName: string;
  oldRank: number | null; // null = newly added this publish
  newRank: number | null; // null = dropped this publish
  delta: number | null;   // null for pure adds/drops
}

/** Recap of a single publish, persisted on the snapshot and surfaced both in
 *  the admin post-publish dialog and the public "Update history" changelog. */
export interface PublishSummary {
  hasPrior: boolean;
  priorPublishedAt: string | null;
  totalRankChanges: number;
  bigMovers: PublishRankDelta[];
  biggestRiser: PublishRankDelta | null;
  biggestFaller: PublishRankDelta | null;
  newlyAdded: number;
  dropped: number;
  notesPublished: number;
  notes: { playerName: string; rank: number; blurb: string }[];
}

export const scrapeJobs = pgTable("scrape_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  entriesScraped: integer("entries_scraped").default(0),
  entriesMatched: integer("entries_matched").default(0),
  errorMessage: text("error_message"),
  unmatchedNames: text("unmatched_names").array().default([]),
  // md5 of the sorted "scrapedName:rank" tuples this scrape produced. Pure to
  // the source's own output (not player_id) so name-mapping changes in our DB
  // don't masquerade as upstream content changes. Compared against the prior
  // completed scrape's hash to decide whether to bump rankingSources.lastChangedAt.
  contentHash: varchar("content_hash", { length: 32 }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  // 0096: a source's latest completed job (revert guard, admin Today).
  index("idx_scrape_jobs_source_status_created").on(table.sourceId, table.status, table.createdAt.desc()),
]);

export const rankingHistory = pgTable("ranking_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  mode: varchar("mode", { length: 20 }).notNull(),
  rank: integer("rank").notNull(),
  scrapedAt: timestamp("scraped_at").notNull().defaultNow(),
}, (table) => [
  index("idx_ranking_history_player").on(table.playerId),
  index("idx_ranking_history_source").on(table.sourceId),
  index("idx_ranking_history_date").on(table.scrapedAt),
  // 0096
  index("idx_ranking_history_source_scraped").on(table.sourceId, table.scrapedAt.desc()),
  index("idx_ranking_history_player_mode_scraped").on(table.playerId, table.mode, table.scrapedAt),
  // 0162 adds idx_ranking_history_player_covering, the same three columns INCLUDE (source_id, rank), which Drizzle
  // cannot write here. One player's reads take their columns from it alone; selecting another column undoes that.
]);

export const consensusSnapshots = pgTable("consensus_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  mode: varchar("mode", { length: 20 }).notNull(),
  averageRank: real("average_rank").notNull(),
  snapshotDate: timestamp("snapshot_date").notNull(),
}, (table) => [
  index("idx_consensus_snapshots_player").on(table.playerId),
  index("idx_consensus_snapshots_mode").on(table.mode),
  index("idx_consensus_snapshots_date").on(table.snapshotDate),
  index("idx_consensus_snapshots_player_mode_date").on(table.playerId, table.mode, table.snapshotDate),
  // 0096
  index("idx_consensus_snapshots_mode_date").on(table.mode, table.snapshotDate.desc()),
]);

export const playerNameMappings = pgTable("player_name_mappings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  scrapedName: varchar("scraped_name", { length: 255 }).notNull(),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  sourceId: varchar("source_id").references(() => rankingSources.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_player_name_mappings_scraped_unique").on(table.scrapedName),
  index("idx_player_name_mappings_player").on(table.playerId),
]);

export const insertRankingSourceSchema = createInsertSchema(rankingSources).omit({
  id: true,
  createdAt: true,
  lastUpdated: true,
  lastScrapedAt: true,
});

export const insertRankingEntrySchema = createInsertSchema(rankingEntries).omit({
  id: true,
  updatedAt: true,
});

export const insertScrapeJobSchema = createInsertSchema(scrapeJobs).omit({
  id: true,
  createdAt: true,
});

export const insertRankingHistorySchema = createInsertSchema(rankingHistory).omit({
  id: true,
});

export const insertPlayerNameMappingSchema = createInsertSchema(playerNameMappings).omit({
  id: true,
  createdAt: true,
});

export type InsertRankingSource = z.infer<typeof insertRankingSourceSchema>;
export type InsertRankingEntry = z.infer<typeof insertRankingEntrySchema>;
export type InsertScrapeJob = z.infer<typeof insertScrapeJobSchema>;
export type InsertRankingHistory = z.infer<typeof insertRankingHistorySchema>;
export type InsertPlayerNameMapping = z.infer<typeof insertPlayerNameMappingSchema>;
export type DbRankingSource = typeof rankingSources.$inferSelect;
export type DbRankingEntry = typeof rankingEntries.$inferSelect;
export type DbScrapeJob = typeof scrapeJobs.$inferSelect;
export type DbRankingHistory = typeof rankingHistory.$inferSelect;
export type DbPlayerNameMapping = typeof playerNameMappings.$inferSelect;
