import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { players } from "./players";

/**
 * The 2026 MLB Draft class as a Pro product.
 * One row per tracked fantasy-relevant draft prospect (~500/year), seeded once
 * from the research artifacts by server/scripts/seedDraftProspects.ts and
 * served by server/routes/draftRoom.routes.ts. This is a SEPARATE universe
 * from `players` — prospects live here until they're signed and get a real
 * players row (see `playerId` below), same guardrail as user boards keeping
 * out of consensus/FRV.
 *
 * Metrics are stored as varchars, not numerics: the source data is genuinely
 * "n/a" for most pitchers and many prep hitters (no aggregated season
 * BB%/K%), and several fields carry qualifier text ("112.3 mph (showcase
 * read)") that a numeric column would have to truncate. The board API strips
 * these fields entirely for non-Pro callers — see draftRoom.routes.ts.
 */
export const draftProspects = pgTable("draft_prospects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),

  // ── identity ──
  year: integer("year").notNull().default(2026),
  slug: varchar("slug", { length: 160 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  position: varchar("position", { length: 60 }),
  school: varchar("school", { length: 255 }),
  level: varchar("level", { length: 20 }), // "College" | "HS" | ...

  // ── ranks ──
  // frRank/tier only populated for the FanRanked fantasy top 100 (the
  // hand-ranked `ranking.ranking` artifact); null below that — those
  // prospects have a consensus rank only, no FR re-rank.
  frRank: integer("fr_rank"),
  consensusRank: integer("consensus_rank"),
  tier: varchar("tier", { length: 100 }), // FR tier name, e.g. "Build-Around Anchors"
  fantasyScore: integer("fantasy_score"),
  eta: varchar("eta", { length: 60 }),
  riskTier: varchar("risk_tier", { length: 30 }),

  // ── metrics (n/a-tolerant strings; see comment above) ──
  bbPct: varchar("bb_pct", { length: 20 }),
  kPct: varchar("k_pct", { length: 20 }),
  bbk: varchar("bbk", { length: 20 }),
  maxEv: varchar("max_ev", { length: 20 }),
  avgEv: varchar("avg_ev", { length: 20 }),
  metricsNote: text("metrics_note"),

  // ── draft outcome ──
  pick: integer("pick"),
  round: varchar("round", { length: 10 }),
  team: varchar("team", { length: 255 }),
  grade: varchar("grade", { length: 5 }),
  verdict: varchar("verdict", { length: 20 }), // steal | value | fair | reach | ...
  // pending = drafted (or undrafted-but-eligible) and outcome not yet final;
  // signed / unsigned resolve post-deadline (Phase E); withdrew = pulled out
  // of the draft entirely (e.g. Lucas Nawrocki -> LSU) and was never picked.
  signedStatus: varchar("signed_status", { length: 20 }).notNull().default("pending"),
  signingBonus: integer("signing_bonus"), // dollars; populated post-deadline only

  // ── content ──
  blurb: text("blurb"),
  // Relative path under content/draft-2026/ — either an individual profile
  // (players/NNN-slug.md) or a shared capsule range file (capsules/ranks-
  // XXX-YYY.md) covering ~10 prospects. Read via the same containment
  // discipline as the admin draft-2026 file route (server/routes/admin.routes.ts).
  profilePath: varchar("profile_path", { length: 255 }),
  isFreeSample: boolean("is_free_sample").notNull().default(false),
  watchlistTier: varchar("watchlist_tier", { length: 100 }),

  // ── future ──
  // Linked once a signed prospect gets a real players row; the draft profile
  // page can then redirect to the main player page. Null for the entire
  // pre-signing universe.
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_draft_prospects_year_slug").on(table.year, table.slug),
  index("idx_draft_prospects_year_consensus_rank").on(table.year, table.consensusRank),
  index("idx_draft_prospects_year_fr_rank").on(table.year, table.frRank),
  index("idx_draft_prospects_player").on(table.playerId),
]);

export const insertDraftProspectSchema = createInsertSchema(draftProspects).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertDraftProspect = z.infer<typeof insertDraftProspectSchema>;
export type DbDraftProspect = typeof draftProspects.$inferSelect;

// ── API response shapes (server/routes/draftRoom.routes.ts) ─────────────────
// Shared between server and client so the Phase C frontend can import these
// directly instead of re-declaring the wire shape.

/** One board/profile row as sent over the wire. The metrics + watchlistTier
 *  fields are OMITTED (not merely null) for non-Pro callers — see the Pro
 *  gating comment at the top of draftRoom.routes.ts. `optional` (`?`) here
 *  models that omission; `| null` models "field exists, no data". */
export interface DraftProspectRow {
  id: string;
  slug: string;
  year: number;
  /** Sequential position on the drafted-only board (1..N), assigned after
   *  the drafted filter + sort. This is THE display rank; frRank/consensusRank
   *  are the underlying research ranks and carry gaps post-filter. Present on
   *  board responses; absent on profile-teaser payloads. */
  boardRank?: number;
  frRank: number | null;
  consensusRank: number | null;
  name: string;
  position: string | null;
  school: string | null;
  level: string | null;
  tier: string | null;
  fantasyScore: number | null;
  eta: string | null;
  riskTier: string | null;
  drafted: { pick: number; round: string | null; team: string | null } | null;
  signedStatus: string;
  // Pick grade + verdict are part of the free-tier story (the plan's grades
  // split gives rounds 1-2 away free, and every free board row is a top-50
  // prospect whose pick landed in those rounds) — exposed for ALL tiers.
  grade: string | null;
  verdict: string | null;
  // Pro-only depth — undefined (key absent) for non-Pro callers.
  bbPct?: string | null;
  kPct?: string | null;
  bbk?: string | null;
  maxEv?: string | null;
  avgEv?: string | null;
  metricsNote?: string | null;
  watchlistTier?: string | null;
  // Staff one-liner. Present on EVERY board row (free rows included — parity
  // with the public staff-rankings blurbs); still absent on the non-Pro
  // profile-teaser payload, hence optional.
  blurb?: string | null;
}

export interface DraftBoardResponse {
  rows: DraftProspectRow[];
  meta: { total: number; lockedBelow: number; proRequired: boolean; pro: boolean };
}

export interface DraftProfileFullResponse {
  teaser: false;
  pro: boolean;
  prospect: DraftProspectRow;
  markdown: string;
}

export interface DraftProfileTeaserResponse {
  teaser: true;
  snapshotLine: string;
  firstSentences: string;
  prospect: DraftProspectRow;
}

export type DraftProfileResponse = DraftProfileFullResponse | DraftProfileTeaserResponse;

export interface DraftDeepDiveSection {
  title: string;
  category: string;
  markdown: string;
}

export interface DraftDeepDivesLockedResponse {
  proRequired: true;
  titles: string[];
  /** The FIRST report ships free as the sample (per the plan's "first report
   *  free" line) — served fully here so the client never needs a second
   *  fetch or a separate flag dance. Null only if the source file is gone. */
  freeSection: DraftDeepDiveSection | null;
}

export interface DraftDeepDivesFullResponse {
  proRequired: false;
  sections: DraftDeepDiveSection[];
}

export type DraftDeepDivesResponse = DraftDeepDivesLockedResponse | DraftDeepDivesFullResponse;
