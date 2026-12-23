/** Which leagues a scheduled job works on: every league it walks, or the one league it is run for. */
import { eq, sql, type SQL } from "drizzle-orm";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { notDemo, notDemoLeague, withoutDemo } from "./demoLeagues";

/** A job's league scope: one league (the demo advance, server/hosted/seasonDay.ts), or every league the job walks. */
export interface JobScope { leagueId?: string | null }

/**
 * `where` for a job over hosted_leagues: with a scope, that one league (the demo advance runs a demo league's jobs this
 * way); without, every league but the demo leagues. The one helper every league-walking job uses (or jobLeagueRows).
 */
export const jobLeagues = (scope: JobScope = {}): SQL => (scope.leagueId ? eq(hostedLeagues.id, scope.leagueId) : notDemo());

/** The same for a sweep over a table keyed by league. Pass the table's league id column. */
export const jobLeagueRows = (leagueIdColumn: unknown, scope: JobScope = {}): SQL =>
  scope.leagueId ? sql`${leagueIdColumn} = ${scope.leagueId}` : notDemoLeague(leagueIdColumn);

/** The TS twin: rows of leagues a scoped job may touch. */
export const jobLeagueFilter = <T extends { id?: string; settings?: unknown }>(rows: T[], scope: JobScope = {}): T[] =>
  scope.leagueId ? rows.filter((r) => r.id === scope.leagueId) : withoutDemo(rows);
