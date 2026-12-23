/**
 * Contract proposals for the MLB Free Agent Tracker (migration 0142). The research job
 * (server/mlbFreeAgency/research/) writes what reports say a deal's terms are; the admin approves, edits or rejects
 * each one (server/mlbFreeAgency/proposals.ts), and only an approved proposal reaches the tracker's deals.
 *
 * Not the tracker's deals themselves: those are the feed's rows (server/mlbFreeAgency/deals.ts).
 */
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, text, date, timestamp, jsonb, numeric, boolean, index } from "drizzle-orm/pg-core";

export const CONTRACT_PROPOSAL_KINDS = ["terms", "reported"] as const;
/** terms = terms for a deal the tracker already stores; reported = a deal the MLB feed has not posted yet. */
export type ContractProposalKind = (typeof CONTRACT_PROPOSAL_KINDS)[number];

export const CONTRACT_PROPOSAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type ContractProposalStatus = (typeof CONTRACT_PROPOSAL_STATUSES)[number];

/**
 * A contract's terms as a report states them, money in millions. The same shape as `DealTerms` in
 * server/mlbFreeAgency/deals.ts (shared/ cannot import server/);
 */
export interface ContractTerms {
  years: number | null;
  total: number | null;
  signingBonus: number | null;
  optOutAfter: number | null;
  options: string[];
  qualifyingOffer: "accepted" | "declined" | null;
  notes: string[];
  oldClubAbroad: { label: string; full: string } | null;
  sources: { url: string; title: string }[];
}

export const mlbFreeAgencyProposals = pgTable("mlb_free_agency_proposals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  kind: varchar("kind", { length: 10 }).notNull(),
  dealId: varchar("deal_id"),
  playerName: text("player_name").notNull(),
  mlbamId: integer("mlbam_id"),
  playerKey: varchar("player_key", { length: 120 }).notNull(),
  dealKind: varchar("deal_kind", { length: 10 }).notNull(),
  toClub: varchar("to_club", { length: 4 }).notNull(),
  fromClub: varchar("from_club", { length: 4 }),
  dealDate: date("deal_date").notNull(),
  terms: jsonb("terms").$type<ContractTerms>().notNull(),
  summary: text("summary").notNull(),
  conflict: text("conflict"),
  dropped: jsonb("dropped").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  model: varchar("model", { length: 60 }).notNull(),
  searches: integer("searches").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  status: varchar("status", { length: 10 }).notNull().default("pending"),
  edited: boolean("edited").notNull().default(false),
  decidedBy: varchar("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  approvedDealId: varchar("approved_deal_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("mlb_free_agency_proposals_status_idx").on(t.status, t.createdAt),
]);

export type DbContractProposal = typeof mlbFreeAgencyProposals.$inferSelect;
export type InsertContractProposal = typeof mlbFreeAgencyProposals.$inferInsert;

/** When each deal (deal:<id>) and each day's reported-deals sweep (sweep:<day>) was last researched. */
export const mlbFreeAgencyResearchAttempts = pgTable("mlb_free_agency_research_attempts", {
  subject: varchar("subject", { length: 160 }).primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastOutcome: varchar("last_outcome", { length: 20 }).notNull(),
  lastNote: text("last_note"),
});

export type DbResearchAttempt = typeof mlbFreeAgencyResearchAttempts.$inferSelect;

/** One proposal as the admin's Contract Proposals screen reads it. */
export interface AdminContractProposal {
  id: string;
  kind: ContractProposalKind;
  dealId: string | null;
  playerName: string;
  dealKind: "signing" | "extension";
  toClub: string;
  fromClub: string | null;
  dealDate: string;
  terms: ContractTerms;
  summary: string;
  conflict: string | null;
  dropped: string[];
  model: string;
  searches: number;
  costUsd: number;
  status: ContractProposalStatus;
  edited: boolean;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** Where a "Run Research Now" stands; the screen polls it while `running`. */
export interface ContractResearchStatus {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** "Researching deal 4 of 12: Kevin Gausman", "Looking for reported deals". */
  step: string | null;
  done: number;
  total: number;
  /** The finished run's one line, as the job log prints it. */
  summary: string | null;
  error: string | null;
}
