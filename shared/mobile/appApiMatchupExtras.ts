/**
 * The strip under a matchup's score (AppMatchupDetail.extras, appApi.ts), the website's MatchupExtras and its head's
 * "Final, Adjusted": each side's game against the league median, the bench note, the innings and games minimums with
 * where each side stands, the 0-0 note, the tie-break line and a commissioner's adjustment. Kept in a file of its own,
 * with nothing but zod, so appApi.ts can hold it without an import cycle. Part of the public contract: additive changes
 * only, pinned in appApiMatchup.test.ts. Every a/b reads the way round the detail's `game` does.
 */
import { z } from "zod";

const count = z.number().int().nonnegative();

/** One side's game against the league median for the week. */
export const AppMedianSideSchema = z.object({
  outcome: z.enum(["win", "loss", "tie"]),
  /** False for a 0-0 game against the median in a league that does not count those: it adds nothing to the record. */
  counted: z.boolean(),
  /** Ready to print: "Win, 84.5 to 71.0" (points) or "Win, categories 6-3-1" (categories). */
  line: z.string(),
  /** Points league: the side's points and the league median. Null in a category league. */
  points: z.number().nullable(),
  median: z.number().nullable(),
  /** Category league: categories won, lost and tied against the median. Null in a points league. */
  wins: count.nullable(),
  losses: count.nullable(),
  ties: count.nullable(),
});
export type AppMedianSide = z.infer<typeof AppMedianSideSchema>;

/** Where one side's staff stands against the innings and starts minimums. */
export const AppInningsStandingSchema = z.object({
  /** Innings pitched the baseball way ("14.1" is 14 and a third). */
  innings: z.string(),
  /** Thirds of an inning, the same innings as a whole number. */
  outs: count,
  starts: count,
  /** The scorer took the side's pitching rate categories away. */
  under: z.boolean(),
});

/** Where one side's hitters stand against the Games Minimum. */
export const AppGamesStandingSchema = z.object({
  /** Hitter games: each hitter who plays in a game counts one. */
  games: count,
  /** The scorer took the side's hitting rate categories away. */
  under: z.boolean(),
});

export const AppMatchupExtrasSchema = z.object({
  /** The head's word for a final game: "Final", or "Final, Adjusted" after a commissioner's score adjustment. Null before it is final. */
  finalLabel: z.string().nullable(),
  /** A commissioner's score adjustment: what each side's score moved by, the reason, and the line to print under the score. Null with none. */
  adjustment: z.object({ a: z.number(), b: z.number(), reason: z.string(), line: z.string() }).nullable(),
  /** The league median game. Null when the league plays none, in the playoffs, or before the week has a result. A side is null where the median game landed on its other game of the period. */
  median: z.object({ a: AppMedianSideSchema.nullable(), b: AppMedianSideSchema.nullable() }).nullable(),
  /** The line under Optimal and Bench Pts (each box's `optimal` and `bench`); null where the matchup shows neither. */
  benchNote: z.string().nullable(),
  /**
   * The weekly innings and starts minimums (a categories matchup with either set; null otherwise). `need` is the innings
   * minimum (0 for none), `startsNeed` the starts minimum (0 for none), as the rules stood the day the matchup ended.
   * `line` names the side or sides that fell under, null when none did.
   */
  inningsMinimum: z.object({ need: z.number(), startsNeed: count, a: AppInningsStandingSchema, b: AppInningsStandingSchema.nullable(), line: z.string().nullable() }).nullable(),
  /** The Games Minimum for hitters, the same way. Null when the league has none. */
  gamesMinimum: z.object({ need: count, a: AppGamesStandingSchema, b: AppGamesStandingSchema.nullable(), line: z.string().nullable() }).nullable(),
  /** "2 0-0 categories did not count." or "A 0-0 matchup does not count in the standings."; null otherwise. */
  zeroZero: z.string().nullable(),
  /** "The matchup tied, and Northside Nine took it on ..."; null unless a tie-breaker decided the game. */
  tiebreak: z.string().nullable(),
});
export type AppMatchupExtras = z.infer<typeof AppMatchupExtrasSchema>;
