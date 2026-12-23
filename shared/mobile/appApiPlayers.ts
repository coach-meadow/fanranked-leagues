/**
 * The app's Players list filters (phase 3, S4): GET /leagues/:id/players takes the website's More Filters and its stat
 * mode, and answers with `filters`, what it applied, in the words the website's pills use (shared/hosted/playersFilters.ts
 * moreFilterChips). The same public contract as appApi.ts, additive only; it has its own file so parallel slices do not
 * edit one file at once. appApiPlayers.test.ts pins every field.
 */
import { z } from "zod";

const STAT_MODE = z.enum(["totals", "perGame", "per600"]);
const CHOICE = z.object({ key: z.string(), label: z.string() });

/** One stat condition, as the query wrote it (`cond=HR:gte:15`) with the words its chip reads. */
export const AppPlayersCondSchema = z.object({
  /** Upper-cased stat key, as the board's columns name it; SVHLD is saves plus holds. */
  stat: z.string(),
  op: z.enum(["gte", "lte"]),
  value: z.number(),
  /** Ready to print: "SV+HLD at least 15". */
  label: z.string(),
});

/**
 * The filters the board applied to this answer. Each echoes the query; `pills` says which took effect. During a search
 * (`q`) nothing filters, as on the website: the search looks at everyone and the filters wait for it to clear.
 */
export const AppPlayersFiltersSchema = z.object({
  hideIl: z.boolean(),
  hideDtd: z.boolean(),
  ageMax: z.number().nullable(),
  /** Games in the next seven days, 0 for any. Applies only where `options.games` is true. */
  minGames: z.number(),
  /** Probable starts in the next seven days, 0 for any. Applies only where `options.starts` is true. */
  minStarts: z.number(),
  playingToday: z.boolean(),
  rosteredMin: z.number().nullable(),
  rosteredMax: z.number().nullable(),
  conds: z.array(AppPlayersCondSchema),
  /** The mode each row's `modeLine` is in. Per 600 PA reads as totals on a page that cannot show it (pitchers, no PA). */
  mode: STAT_MODE,
  /** False during a search. */
  applied: z.boolean(),
  /** One chip per filter in effect, in the website's pill order, ready to print ("Hide IL", "4+ games Sat 7/11 to Fri 7/17"). */
  pills: z.array(z.object({ key: z.string(), label: z.string() })),
  /** What this board can do now, and the choices the website's More Filters offers. */
  options: z.object({
    /** The board knows each club's games in the next seven days (minGames applies). */
    games: z.boolean(),
    /** The board knows probable starters (minStarts applies). */
    starts: z.boolean(),
    /** Per 600 PA can show on this page. */
    per600: z.boolean(),
    /** The seven-day window, ready to print ("Sat 7/11 to Fri 7/17"); null when the board sends none. */
    window: z.string().nullable(),
    ageChoices: z.array(z.number()),
    gamesChoices: z.array(z.number()),
    startsChoice: z.number(),
    /** The stats a condition can name, in order, with their labels. */
    condStats: z.array(CHOICE),
    maxConds: z.number(),
    modes: z.array(CHOICE),
  }),
});
export type AppPlayersFilters = z.infer<typeof AppPlayersFiltersSchema>;
