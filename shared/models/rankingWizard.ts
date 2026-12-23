import { sql } from "drizzle-orm";
import { pgTable, varchar, real, integer, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/**
 * Per-user, per-board player rating for the Ranking Wizard — created by
 * migrations/0025_ranking_wizard.sql (applied 2026-07-13. * exported from shared/schema.ts until the migration runs — see the
 * commented export line there (same pattern 0021/0022/0023 used).
 *
 * Scoped by sourceId (a ranking_sources row — a user's board), not by a
 * separate userId column: ownership already flows through
 * ranking_sources.user_id, and every route that touches this table loads
 * the source through userBoards.routes.ts's loadOwnedSource first.
 *
 * `rating` uses the SAME Elo-style formula as the public FRV vote system
 * (server/storage/ratingMath.ts calculateNewRatings — K_FACTOR 2, base 50,
 * SCALING_DIVISOR 12), reused rather than forked so the two systems stay
 * behaviorally consistent. It does NOT drive board order directly — see
 * server/lib/rankingWizardMath.ts for why ordering is spliced from each
 * round's pairwise verdicts instead, with this rating used only for batch
 * selection (who needs more comparisons) and the session convergence hint.
 */
export const rankingWizardRatings = pgTable(
  "ranking_wizard_ratings",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    sourceId: varchar("source_id").notNull(),
    playerId: varchar("player_id").notNull(),
    rating: real("rating").notNull().default(50),
    comparisons: integer("comparisons").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_ranking_wizard_ratings_source_player").on(table.sourceId, table.playerId),
    index("idx_ranking_wizard_ratings_source").on(table.sourceId),
  ],
);

export const insertRankingWizardRatingSchema = createInsertSchema(rankingWizardRatings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertRankingWizardRating = z.infer<typeof insertRankingWizardRatingSchema>;
export type DbRankingWizardRating = typeof rankingWizardRatings.$inferSelect;
