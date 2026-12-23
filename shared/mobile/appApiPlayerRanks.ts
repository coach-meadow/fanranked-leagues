/**
 * The player card's rankings (added Dec 12 2026): what the website's league player card shows on its Rankings tab
 * (client/src/pages/hosted/fun/cardTabs/RankingsTab.tsx, every word and figure from shared/baseball/playerRankings.ts).
 * The card carries the summary (`AppPlayerCard.rankings`: the staff board, every board's rank, the consensus); the tab's
 * heavier parts (What Moved and Rank Over Time) come from GET /api/app/v1/leagues/:id/players/:playerId/rankings.
 *
 * Every source's own rank comes with its name and a link to its own page (AGENTS.md, Sources). A source held off the
 * league player card (shownOnLeagueCard, shared/rankings/sourceCredit.ts) is left out here too, as on the website's card.
 *
 * Kept in a file of its own, with nothing but zod, so appApi.ts can hold it without an import cycle. Part of the public
 * contract: additive changes only, pinned in appApiPlayerRanks.test.ts.
 */
import { z } from "zod";

const timestamp = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const url = z.string().url();
const count = z.number().int().nonnegative();

/** His published staff dynasty rank (the Staff Board tile and the Staff Take). Null when he is not on the staff board. */
export const AppPlayerStaffRankSchema = z.object({
  rank: z.number().nullable(),
  /** His primary position and his rank there on the staff board ("SS", 3). */
  position: z.string().nullable(),
  positionRank: z.number().nullable(),
  /** The staff board's tier for him, as written ("3"). */
  tier: z.string().nullable(),
  /** The staff note in full, never cut, in markdown as the website renders it. Null when there is none. */
  note: z.string().nullable(),
  /** When the note went live (the website's date beside the note). */
  notePublishedAt: timestamp.nullable(),
  author: z.string().nullable(),
  /** When his staff entry last changed. */
  updatedAt: timestamp.nullable(),
  /** The day the staff board last moved him (the Staff Board tile's date). */
  rankSet: day.nullable(),
  /** "4 spots above consensus", "even with consensus": the tile's words; null without a consensus rank. */
  vsConsensus: z.string().nullable(),
  /** The staff board's own page. */
  url: url.nullable(),
});
export type AppPlayerStaffRank = z.infer<typeof AppPlayerStaffRankSchema>;

/**
 * One source's rank for him: a board on the Dynasty or Redraft view of the website card's Every Board table, or one
 * site's ADP (ADP by Site). Boards come in the website's order (ranked best first, then the boards that leave him off,
 * by name), dynasty, then redraft, then ADP. `rank` null means the board leaves him off (the website's "NR").
 */
export const AppPlayerSourceRankSchema = z.object({
  /** Stable per source: the board's id, or "adp:<site>". */
  key: z.string(),
  name: z.string(),
  /** The source's own page (sourcePageUrl); FanRanked's own boards link their page on fanranked.com. */
  url,
  /** "staff" is a FanRanked staff board. Can grow. */
  kind: z.enum(["staff", "expert", "consensus", "adp"]),
  set: z.enum(["dynasty", "redraft", "adp"]),
  /** The board's rank, or the site's ADP (14.32). */
  rank: z.number().nullable(),
  /** Filled where the website shows one (the staff board's rank at his position); null otherwise. */
  position: z.string().nullable(),
  positionRank: z.number().nullable(),
  /** When the board last changed its list (what staleness is judged on); for ADP, the site's latest reading. */
  updatedAt: timestamp.nullable(),
  /** The website's Rank Set column: the day the board last changed his rank, else the day it last changed its list. */
  rankSet: day.nullable(),
  /** Out of the consensus for not updating inside the window the consensus allows (the website grays it). */
  stale: z.boolean(),
  /** Why, in the website's words ("Not updated in 30 days", "Still a 2025 list"); null for a live board. */
  staleLine: z.string().nullable(),
  /** The 30-day move (since the IL date while he is on the IL), positive = moved up; null for a stale board, an ADP or no row. */
  move30: z.number().nullable(),
  /** The website's 30-Day Move cell, ready to print ("▲30", "▼5", "even", "NR to #4", "-"). */
  moveLine: z.string(),
});
export type AppPlayerSourceRank = z.infer<typeof AppPlayerSourceRankSchema>;

/**
 * The consensus tiles, by the website's own rules: Dynasty Consensus is his place on the dynasty consensus board
 * (stale boards out, as the board counts them), with the average board rank, the boards that rank him and their range;
 * Redraft Consensus is the median of the live redraft boards that rank him; ADP is the draft room's blend.
 */
export const AppPlayerConsensusSchema = z.object({
  dynasty: z.object({
    rank: z.number().nullable(),
    averageRank: z.number().nullable(),
    boards: count,
    low: z.number().nullable(),
    high: z.number().nullable(),
  }).nullable(),
  redraft: z.object({ rank: z.number().nullable(), boards: count }).nullable(),
  adp: z.number().nullable(),
});
export type AppPlayerConsensus = z.infer<typeof AppPlayerConsensusSchema>;

/**
 * The card's rankings summary (AppPlayerCard.rankings). `boardUrl` is the Rankings section of his Full Player Page on
 * the website.
 */
export const AppPlayerCardRankingsSchema = z.object({
  staff: AppPlayerStaffRankSchema.nullable(),
  sources: z.array(AppPlayerSourceRankSchema),
  consensus: AppPlayerConsensusSchema.optional(),
  boardUrl: url.nullable(),
});
export type AppPlayerCardRankings = z.infer<typeof AppPlayerCardRankingsSchema>;

// ── GET /leagues/:id/players/:playerId/rankings (added Dec 12 2026) ──────────────────────────────────────────────

/**
 * One line of the website card's What Moved: a board that moved him (biggest move first on the website; here newest
 * first), or the average board rank's line (`source` "average"). The website prints `sourceName` in bold, then `line`:
 * "Average Board Rank" "11.0 to 8.0 since Nov 11", "FanGraphs" "#12 to #8 since Nov 11".
 */
export const AppPlayerRankMoveSchema = z.object({
  date: day,
  set: z.enum(["dynasty", "redraft"]),
  source: z.string(),
  sourceName: z.string(),
  /** The source's own page; the Full Player Page's rankings for the average line. */
  url,
  from: z.number().nullable(),
  to: z.number().nullable(),
  line: z.string(),
});

/**
 * One line of Rank Over Time this season: the website card's weekly line (`source` "average" on a dynasty view, the
 * average board rank; "median" on a redraft view, the median live board rank) or one board's own line (the Full Player
 * Page's Every Board Over Time). Points oldest first; a board's days that repeat the rank on both sides are left out,
 * so a straight line between points draws the same picture. A day the board left him off has no point.
 */
export const AppPlayerRankHistorySchema = z.object({
  set: z.enum(["dynasty", "redraft"]),
  source: z.string(),
  sourceName: z.string(),
  url,
  points: z.array(z.object({ date: day, rank: z.number() })),
});

export const AppPlayerRankingsSchema = z.object({
  playerId: z.string(),
  staff: AppPlayerStaffRankSchema.nullable(),
  sources: z.array(AppPlayerSourceRankSchema),
  consensus: AppPlayerConsensusSchema,
  boardUrl: url.nullable(),
  /** Newest first. */
  moves: z.array(AppPlayerRankMoveSchema),
  /** The line under an empty What Moved, per view ("No live board moved him since Nov 11."). */
  movesEmpty: z.object({ dynasty: z.string(), redraft: z.string() }),
  history: z.array(AppPlayerRankHistorySchema),
  serverNow: timestamp,
});
export type AppPlayerRankings = z.infer<typeof AppPlayerRankingsSchema>;
