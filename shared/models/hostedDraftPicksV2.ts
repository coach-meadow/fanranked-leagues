/**
 * hosted_draft_picks with slot numbers, conditions, swap rights and top-N
 * protection from migration 0078 (trade engine plan 1.3 and phase 6,
 * PREPARED NOT APPLIED). Same table as `hostedDraftPicks` in hostedLeagues.ts;
 * use this shape only after schemaProbe.columnExists("hosted_draft_picks",
 * "slot_no") says the columns are there.
 */
import { pgTable, integer, jsonb, uuid, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** A condition on a pick (phase 6): resolved at rollover or when the order is set. */
export interface PickCondition {
  kind: "finish" | "protect" | "usage";
  /** finish: becomes `toRound` if the original team finishes at or below `place` (1 = best). */
  place?: number;
  toRound?: number;
  /** protect: top-N protected; a protected slot converts to the next season's pick of the same round. */
  top?: number;
  /** usage: becomes `toRound` if `playerId` reaches `games` games (or `innings`) for `franchiseId`. */
  playerId?: string;
  games?: number;
  innings?: number;
  franchiseId?: string;
  /** Set once resolved. */
  resolved?: { at: string; outcome: string; by: string } | null;
  tradeId?: string;
}

export interface SwapRight { holderFranchiseId: string; otherPickId: string; tradeId?: string; resolved?: { at: string; kept: string } | null }

export const hostedDraftPicksV2 = pgTable("hosted_draft_picks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  season: integer("season").notNull(),
  round: integer("round").notNull(),
  originalFranchiseId: uuid("original_franchise_id").notNull(),
  currentFranchiseId: uuid("current_franchise_id").notNull(),
  provenance: jsonb("provenance").notNull().default(sql`'[]'::jsonb`),
  usedByDraftId: uuid("used_by_draft_id"),
  /** Position inside the round once the draft order or lottery sets it (0078). */
  slotNo: integer("slot_no"),
  conditions: jsonb("conditions").$type<PickCondition[]>().notNull().default(sql`'[]'::jsonb`),
  swapRights: jsonb("swap_rights").$type<SwapRight[]>().notNull().default(sql`'[]'::jsonb`),
  protectedTop: integer("protected_top"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_picks_league_idx").on(t.leagueId),
  uniqueIndex("hosted_picks_identity_idx").on(t.leagueId, t.season, t.round, t.originalFranchiseId),
]);
