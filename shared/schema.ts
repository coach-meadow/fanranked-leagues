import { z } from "zod";
import { BASEBALL_POSITION_CODES, type LeagueProvider } from "./constants/sports";
import { RANKING_MODES, isRankingMode, type RankingMode } from "./constants/rankingModes";
import type { DbPlayer } from "./models/players";
import type { DbRankingSource, DbRankingEntry } from "./models/rankings";
import type { DbLeagueConnection, LeagueType } from "./models/leagues";

export * from "./models/auth";
export * from "./models/userRankings";
export * from "./models/voting";
export * from "./models/players";
export * from "./models/rankings";
export * from "./models/contributors";
export * from "./models/pageSeo";
export * from "./models/leagues";
export * from "./models/stats";
export * from "./models/projections";
export * from "./models/projectionsV3";
export * from "./models/mlModels";
export * from "./models/trades";
export * from "./models/blog";
export * from "./models/externalProjections";
export * from "./models/ownership";
export * from "./models/experiments";
// user_prefs — created by migrations/0056_user_prefs.sql.
export * from "./models/userPrefs";
// user_activity_daily — created by migrations/0034_user_activity_daily.sql.
export * from "./models/activity";
// email_clicks — created by migrations/0035_email_clicks.sql.
export * from "./models/emailClicks";
export * from "./constants/staleness";
// player_transactions / depth_chart_shares / prospect_outcomes — created by
// migrations/0021_projection_r1_r3_foundation.sql (applied 2026-07-11).
export * from "./models/projectionsR1R3";
// statcast_events — created by migrations/0022_statcast_events.sql (applied 2026-07-11).
export * from "./models/statcastEvents";
// team_rosters — migrations/0023_team_rosters.sql (applied; verified in prod 2026-08-15).
export * from "./models/teamRosters";
// ranking_wizard_ratings — created by migrations/0025_ranking_wizard.sql (applied 2026-07-13).
export * from "./models/rankingWizard";
export * from "./models/rankingWizardTypes";
// hosted_* tables — FanRanked Leagues platform.
// Created by migrations/0029_hosted_leagues_p1.sql (PREPARED, NOT YET APPLIED
// to prod; engine tests run against pglite).
export * from "./models/hostedLeagues";
// hosted_scoring_events — migration 0030 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedScoring";
// hosted_rosters/contracts/lineups/cap_ledger — migration 0031 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedRosters";
// hosted_waiver_claims/faab_ledger/trades — migration 0032 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedTransactions";
// hosted_matchups — migration 0033 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedMatchups";
// hosted_dues_ledger — migration 0034 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedDues";
// hosted_ingest_log — migration 0035 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedIngest";
// hosted_league_chat — migration 0036 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedLeagueChat";
// hosted_push_tokens — migration 0038 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedPush";
export * from "./models/hostedDiscord";
export * from "./models/hostedChatChannels";
// notion_connections, notion_board_exports — migration 0112 (PREPARED, NOT YET APPLIED).
export * from "./models/notion";
// hosted_day_schedule/daily_picks/box_entries/bracket_picks — migration 0058 (PREPARED, NOT YET APPLIED).
export * from "./models/hostedFun";
// draft_prospects — created by migrations/0024_draft_prospects.sql (docs/
// draft-room-plan.md, Phase B). Seeded by server/scripts/seedDraftProspects.ts.
export * from "./models/draftProspects";
// draft_content_overrides — created by migrations/0026_draft_content_overrides.sql;
// admin edits to the content/draft-2026 markdown package (repo files are the
// fallback; Railway's disk is ephemeral).
export * from "./models/draftContentOverrides";
// market_values — created by migrations/0037_market_values.sql (football
// crowd/market values: FantasyCalc + KeepTradeCut).
export * from "./models/marketValues";
// mock_drafts — migrations/0041_mock_drafts.sql (applied; verified in prod 2026-08-15;
// the 42P01 guards at the call sites are now purely defensive).
export * from "./models/mockDrafts";
// signup_attributions — migrations/0042_signup_attributions.sql (applied; verified
// in prod 2026-08-15) — see server/routes/attribution.routes.ts.
export * from "./models/signupAttribution";
// Football's own tables are not here: football code imports them from models/footballStats.ts, footballTrending.ts and
// hostedFootball.ts, so the baseball league code runs without them.
// league_cap_settings / league_player_contracts / league_cap_adjustments —
// migrations/0043_salary_cap.sql (applied; verified in prod 2026-08-15) — see
// server/routes/salaryCap.routes.ts.
export * from "./models/salaryCap";
// league_cap_audit — migrations/0055_league_cap_audit.sql (cap change log, 42P01-guarded until applied).
export * from "./models/salaryCapAudit";
// email_sends / email_unsubscribes / newsletter_subscribers / platform_waitlist —
// existed in prod without models (raw SQL only); modeled 2026-08-15 (cleanup X1).
export * from "./models/emailOps";
// player_news: created by migrations/0076_player_news.sql (PREPARED, NOT YET APPLIED).
export * from "./models/playerNews";
export * from "./models/playerNotes";
// historical_ranking_lists / historical_ranking_entries / historical_projections —
// migrations/0100 + 0101 (applied in prod Oct 2026). Read by the player page archive.
export * from "./models/historicalArchive";
// player_position_games / player_position_eligibility / position_overrides —
// migrations/0106. New tables only; writers stay 42P01-guarded.
export * from "./models/positionEligibility";
// The Open's tables (models/grandPrize.ts) and Pro for the Whole League's (models/leaguePro.ts) are not here either:
// their own code imports them from those files, so the league code runs without them.

// mlb_fa_deals / mlb_fa_pool / mlb_fa_trades, the MLB Free Agent Tracker: migration 0141.
// New tables only; every reader and writer in server/mlbFreeAgency/* checks tableExists first.
export * from "./models/mlbFreeAgency";
// MLB Free Agent Tracker contract proposals + research attempts: migration 0142
// (PREPARED, NOT YET APPLIED). New tables only; every reader and writer is 42P01-guarded.
export * from "./models/mlbFreeAgencyProposals";
// prospect_org_ranks, each prospect's rank inside his organization: migration 0153
// (PREPARED, NOT YET APPLIED). New table only; server/prospects/orgRanks.ts checks tableExists first.
export * from "./models/prospectOrgRanks";

// The one list of ranking modes lives in shared/constants/rankingModes.ts;
// re-exported here so `import type { RankingMode } from "@shared/schema"`
// keeps working everywhere.
export { RANKING_MODES, isRankingMode };
export type { RankingMode };

// ─── DTO helpers ────────────────────────────────────────────────────────────
// The API/DTO types below used to be hand-written twins of the Db* row types
// inferred from the Drizzle tables. They are now derived from those rows so a
// renamed or dropped column fails to compile here instead of drifting
// silently. Two conventions exist for how a row reaches the client:

/** A Drizzle row after `res.json()`: Date columns arrive as ISO strings,
 *  everything else (including null) is unchanged. */
export type Serialized<T> = {
  [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K];
};

/** A Drizzle row as the storage layer maps it (server/storage/*.storage.ts):
 *  nullable columns become optional (`?? undefined`) and Date columns become
 *  ISO strings. */
export type RowDto<T> = {
  [K in keyof T as null extends T[K] ? never : K]: T[K] extends Date ? string : T[K];
} & {
  [K in keyof T as null extends T[K] ? K : never]?: NonNullable<T[K]> extends Date ? string : NonNullable<T[K]>;
};

/** Baseball position codes — derived from the sport registry (E1); the
 *  members are still exactly C | 1B | 2B | 3B | SS | OF | SP | RP | DH | UTIL. */
export type Position = (typeof BASEBALL_POSITION_CODES)[number];

/** API shape of a players row (see server/storage/playerRanks.storage.ts getPlayer):
 *  every DbPlayer column except the timestamps, with nullable columns optional. */
export type Player = Omit<RowDto<DbPlayer>, "sport" | "positions" | "retired" | "createdAt" | "updatedAt"> & {
  /** "baseball" (default) or "football" — see shared/constants/sports.ts. */
  sport?: string;
  /** Stored as text[]; narrowed to the baseball position codes here. */
  positions: Position[];
  retired?: boolean;
  /** Where a player no MLB club holds plays (his school, overseas club or level), printed in place of his team; absent for everyone else.
   *  getPlayer sets it (clubLabel, shared/baseball/playerLevels.ts); pool rows carry `level` and `affiliation` and their readers call clubLabel. */
  club?: string;
};

/** API shape of a ranking_sources row (server/storage/rankings.storage.ts):
 *  the public subset of DbRankingSource. */
export type RankingSource = Pick<
  RowDto<DbRankingSource>,
  "id" | "name" | "url" | "author" | "formatTags" | "updateFrequency" | "lastChangedAt" | "isActive" | "publishedAt" | "logoUrl" | "scraperType"
> & {
  /** Stored as text[]; narrowed to RankingMode here. */
  modesSupported: RankingMode[];
  /** ISO string; the storage mapper substitutes now() when the row has none. */
  lastUpdated: string;
  isDraft?: boolean;
  excludeFromConsensus?: boolean;
  /** How many players the source ranks in each mode it has entries for. Only the public list (/api/sources) fills it. */
  playerCounts?: Partial<Record<RankingMode, number>>;
  /** The redraft position boards this overall list votes on by a cut of its list (consensusMath.ts
   *  positionBoardLists). Only the public list (/api/sources) fills it, and only where there are any. */
  cutForModes?: RankingMode[];
};

/** API shape of a ranking_entries row (server/storage/rankings.storage.ts). */
export type RankingEntry = Pick<RowDto<DbRankingEntry>, "id" | "sourceId" | "playerId" | "rank" | "tier" | "notes" | "blurb"> & {
  mode: RankingMode;
  /** ISO string; the storage mapper substitutes now() when the row has none. */
  updatedAt: string;
  /** Computed: the source listed the player as unranked (scraped_player_name = "unranked"). */
  isUnranked?: boolean;
};

export interface PlayerWithRankings extends Player {
  seasonLongRank?: number;
  dynastyRank?: number;
  prospectsRank?: number;
  sourceCount: number;
  /** Distinct sources ranking the player in the REQUESTED mode only (sourceCount spans all modes). */
  modeSourceCount?: number;
  consensusRank?: number;
  sourceAverageRank?: number;
  frvRating?: number;
  dynastyFrv?: number;
  seasonLongFrv?: number;
  rankRange?: { min: number; max: number };
}

/** The sparse per-player ranking view the league war room passes around as
 *  `rankingsMap` (client/src/pages/LeagueDetail.tsx builds it from
 *  /api/players and merges the staff board; players the staff rank but no
 *  consensus source does carry only id/name/staffRank). Derived from
 *  PlayerWithRankings so a renamed field fails to compile here. */
export type PlayerRankingSummary = Pick<PlayerWithRankings, "id" | "name"> &
  Partial<Pick<PlayerWithRankings, "isProspect" | "consensusRank" | "seasonLongRank" | "dynastyRank" | "prospectsRank" | "frvRating" | "dynastyFrv" | "rankRange">> & {
    /** Hand-curated staff dynasty board rank, merged client-side. */
    staffRank?: number;
  };

/**
 * Keys the `/api/players` list endpoints (`/api/players`,
 * `/api/players/custom-consensus`) strip from each row before serializing.
 * The server-side `getPlayersWithRankings()` result keeps every key (SEO,
 * OG cards, trade grades and the rest read it directly); only the HTTP list
 * payload is slimmed. Every key here had zero client readers on the list
 * payload as of 2026-08-15:
 * the identity ids, birthDate and prospectEta are read only from `/api/players/:id/comparison`
 * (`PlayerComparison.player`), `seasonLongFrv`/`sourceAverageRank` from nothing
 * on the client, and the four *Median keys were untyped intermediates that leaked
 * through a spread.
 */
export const PLAYER_LIST_OMITTED_KEYS = [
  "birthDate",
  "prospectEta",
  "mlbamId",
  "fangraphsId",
  "fangraphsSlug",
  "savantId",
  "imageUrl",
  "level",
  "rosterSource",
  "affiliation",
  "sourceAverageRank",
  "seasonLongFrv",
  "seasonLongMedian",
  "dynastyMedian",
  "prospectsMedian",
  "medianRank",
] as const;

/** One row of the `/api/players` list payload: `PlayerWithRankings` minus `PLAYER_LIST_OMITTED_KEYS`. */
export type PlayerListItem = Omit<PlayerWithRankings, (typeof PLAYER_LIST_OMITTED_KEYS)[number]>;

/** JSON shape of a league_connections row as GET /api/leagues returns it
 *  (Date columns as ISO strings) plus the standings fields the route merges in. */
export type LeagueConnection = Omit<Serialized<DbLeagueConnection>, "provider" | "leagueType"> & {
  provider: LeagueProvider;
  leagueType: LeagueType;
  standingRank?: number | null;
  wins?: number | null;
  losses?: number | null;
  ties?: number | null;
  /** The FanRanked-hosted league made from this one (hostedLeagues.sourceConnectionId), when there is one. */
  hostedTwin?: { leagueId: string; name: string; path: string } | null;
};

export interface SourceRanking {
  source: RankingSource;
  rank: number;
  tier?: number;
  updatedAt: string;
  isUnranked?: boolean;
}

export interface PlayerComparison {
  player: Player;
  seasonLongRankings: SourceRanking[];
  dynastyRankings: SourceRanking[];
  prospectsRankings: SourceRanking[];
  consensusSeasonLong?: number;
  consensusDynasty?: number;
  consensusProspects?: number;
  ordinalSeasonLong?: number;
  ordinalDynasty?: number;
  ordinalProspects?: number;
  disagreementSeasonLong?: number;
  disagreementDynasty?: number;
  disagreementProspects?: number;
}

export const playerSchema = z.object({
  id: z.string(),
  name: z.string(),
  team: z.string(),
  positions: z.array(z.enum(["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP", "DH", "UTIL", "QB", "RB", "WR", "TE", "K", "DST"])),
  age: z.number(),
  isProspect: z.boolean(),
  prospectEta: z.string().optional(),
  mlbamId: z.string().optional(),
  fangraphsId: z.string().optional(),
  savantId: z.string().optional(),
  imageUrl: z.string().optional(),
});

export const rankingSourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  author: z.string().optional(),
  modesSupported: z.array(z.enum(RANKING_MODES)),
  formatTags: z.array(z.string()),
  updateFrequency: z.string(),
  lastUpdated: z.string(),
  isActive: z.boolean(),
  logoUrl: z.string().optional(),
});

export type InsertPlayer = z.infer<typeof playerSchema>;
export type InsertRankingSource = z.infer<typeof rankingSourceSchema>;

export interface VoteWithPlayers {
  id: string;
  mode: string;
  createdAt: string;
  isWinner: boolean;
  opponentId: string;
  opponentName: string;
  opponentTeam: string;
  playerRatingBefore: number | null;
  opponentRatingBefore: number | null;
}
