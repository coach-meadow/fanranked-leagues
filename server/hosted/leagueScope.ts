/**
 * Which leagues and drafts a query takes, as `where` clauses every sweep and list shares: one sport's leagues, and never
 * a league on display (`visibility = "sample"`), whose clock is frozen so no job may move it. A site with no such league
 * simply matches none.
 */
import { and, eq, inArray, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { kindsForSport, type KindSport } from "../../shared/hosted/funRules";
import { jobLeagues } from "./jobScope";

/**
 * `where` for one sport's leagues (football playoff spec R0b). Baseball is every kind that is not football, so a kind
 * the registry has never heard of still counts as baseball, as every scan treated it before football existed.
 */
export const ofSport = (sport: KindSport) =>
  sport === "football" ? inArray(hostedLeagues.kind, kindsForSport("football")) : notInArray(hostedLeagues.kind, kindsForSport("football"));

/**
 * `where` for the sweeps that scan a table across leagues: the row's league is not a sample. A sample is
 * frozen on its own day, so its auction (built by the seeder on that day's clock, every deadline long past), its
 * scheduled draft and its open trades never run on the real clock. Pass the table's league id column.
 */
export const notSampleLeague = (leagueIdColumn: unknown): SQL => sql`${leagueIdColumn} not in (select id from hosted_leagues where visibility = 'sample')`;

/** The mark server/hosted/sampleDrafts.ts leaves in pool_filter on every draft it writes. The server sets it, never a request. */
export const SAMPLE_SEED_KEY = "sampleSeed";
/** A draft sampleDrafts.ts wrote, from its pool filter. */
export const isSeededDraft = (poolFilter: unknown): boolean => !!poolFilter && typeof poolFilter === "object" && (poolFilter as Record<string, unknown>)[SAMPLE_SEED_KEY] != null;
/**
 * `where` for a league-level draft read the website shows (league cards, the Draft tab, the drafts list, the Rules tab's
 * next draft, keeper rounds, the export): leave out the seeded sample drafts, which only the app's draft routes open by id.
 * Pass the table's pool_filter column.
 */
export const notSeededDraft = (poolFilterColumn: unknown): SQL => sql`(${poolFilterColumn} ->> ${SAMPLE_SEED_KEY}) is null`;

/**
 * `where` for jobs: in season, not a sample, and baseball unless the job asks for football (every caller is an MLB job).
 * Not a demo league either (server/hosted/demo, its own 2026 clock), unless the demo advance scopes the job to it
 * (`leagueId`, jobLeagues).
 */
export const inSeasonLive = (opts: { sport?: KindSport; leagueId?: string | null } = {}) => and(eq(hostedLeagues.state, "in_season"), ne(hostedLeagues.visibility, "sample"), ofSport(opts.sport ?? "baseball"), jobLeagues(opts));
