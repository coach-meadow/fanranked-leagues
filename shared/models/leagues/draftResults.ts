// Provider draft results (Mock Draft v2 item 7b; migration 0052). One row per
// real draft a connected league ran, fetched as an optional LeagueProvider
// secondary (Sleeper first). Read by the mock setup prefill (draft order) and,
// next, by 7c's leaguemate priors (per-team pick history).
//
// Distinct from the legacy per-pick `draft_results` table in activity.ts
// (Yahoo-era rows keyed by team_key). This one stores the whole draft as
// jsonb so a provider's payload lands in one upsert.
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, jsonb, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { leagueConnections } from "./connections";

/** One pick as stored in league_draft_results.picks (overall order). */
export interface LeagueDraftPick {
  overall: number;
  round: number;
  /** 1-based draft slot within the round. */
  slot: number;
  /** The provider team id league_rosters.team_id uses (Sleeper roster_id);
   *  null when the provider gave none (orphaned pick). */
  teamProviderId: string | null;
  playerProviderId: string;
  /** Internal players.id, resolved through the same provider→internal map
   *  the roster sync uses; null when unmatched. */
  playerId: string | null;
  position: string | null;
  keeper: boolean;
  /** The host's name for the player, where the draft read carries it (an NFBC draft room, server/nfc/draftRoom.ts). */
  name?: string;
  /** His MLB team as the host lists it, where the read carries it. */
  team?: string | null;
  /** When the pick was made (ISO), where the host times picks. */
  at?: string | null;
}

export const leagueDraftResults = pgTable("league_draft_results", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  connectionId: varchar("connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  providerDraftId: varchar("provider_draft_id").notNull(),
  /** "full" | "rookie" | "veteran" when the provider says which player pool
   *  was drafted; null otherwise. */
  draftType: varchar("draft_type"),
  rounds: integer("rounds"),
  teams: integer("teams"),
  /** "snake" | "linear" | "auction" (provider vocabulary), null when unknown. */
  orderType: varchar("order_type"),
  /** teamProviderId[] in slot order; null when the provider gave no usable order. */
  draftOrder: jsonb("draft_order").$type<string[] | null>(),
  picks: jsonb("picks").$type<LeagueDraftPick[]>().notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("league_draft_results_connection_draft_unique").on(table.connectionId, table.providerDraftId),
  index("league_draft_results_connection_season_idx").on(table.connectionId, table.season),
]);

export type DbLeagueDraftResult = typeof leagueDraftResults.$inferSelect;
export type InsertLeagueDraftResult = typeof leagueDraftResults.$inferInsert;
