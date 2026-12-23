// Leaguemate priors (Mock Draft v2 item 7c; migration 0053). One row per
// (connection, provider team): the CPU profile fitted from that team's picks
// in the league's stored real drafts (league_draft_results, item 7b). The
// profile JSON is `LeaguemateProfile`; the mock
// setup lays it over the room's bots via `applyLeaguePriors`.
import { pgTable, varchar, jsonb, timestamp, index, primaryKey } from "drizzle-orm/pg-core";
import { leagueConnections } from "./connections";

/** What a leaguemate's past drafts say about him (shared/mockDraft/priors.ts works it out). */
export interface LeaguemateProfile {
  teamProviderId: string;
  /** League team name when known. */
  name: string | null;
  wAdp: number;
  wConsensus: number;
  wMarket: number;
  temperament: number;
  /** Mean gap, in board spots, between the player taken and the best one
   *  still available at that position (0 = always the top name there). */
  reach: number;
  /** Position -> mean round of the first pick at that position. */
  positionTiming: Record<string, number>;
  /** Club -> excess picks over an even spread (only favorites, > 0). */
  clubBias: Record<string, number>;
  strategy?: string;
  /** Short board label ("Zero RB", "Reachy", "Follows ADP"). */
  label: string;
  /** One plain sentence for the setup toggle / tooltip. */
  tendency: string;
  sample: {
    drafts: number;
    /** The team's non-keeper picks across those drafts. */
    picks: number;
    /** Picks that carried (or resolved to) a board signal; what the weights
     *  and temperament were fitted on. */
    matched: number;
    seasons: number[];
  };
  fitQuality: "stored" | "current-pool";
  fittedAt: string;
}

export const leagueDraftProfiles = pgTable("league_draft_profiles", {
  connectionId: varchar("connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  teamProviderId: varchar("team_provider_id").notNull(),
  profile: jsonb("profile").$type<LeaguemateProfile>().notNull(),
  fittedAt: timestamp("fitted_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.connectionId, table.teamProviderId] }),
  index("league_draft_profiles_fitted_at_idx").on(table.connectionId, table.fittedAt),
]);

export type DbLeagueDraftProfile = typeof leagueDraftProfiles.$inferSelect;
export type InsertLeagueDraftProfile = typeof leagueDraftProfiles.$inferInsert;
