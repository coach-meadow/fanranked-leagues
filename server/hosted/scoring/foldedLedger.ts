/**
 * The scoring ledger's second, small form (migration 0155): one row per player per game holding every stat, in place of
 * a row per stat per change. A game synced each minute while it is played leaves over a thousand ledger rows, so one
 * season outgrows a free 500 MB database on its own. Here a settled game's rows become its players' totals
 * (ledgerFold.ts does the folding; this file is how everything reads and writes around it).
 *
 * Off on FanRanked, which keeps every ledger row: its server never calls readFoldedLedger, so
 * ledgerRows() is the plain table and every query is the one it always was. A league site turns both on.
 *
 * Readers take ledgerRows() in place of the table and get both forms as one, under the table's own name and columns.
 * Every league score is a sum over the ledger, so a game may sit in both: a correction that lands after its game was
 * folded is appended as usual, adds to the folded total, and is folded itself later.
 */
import { and, eq, inArray, sql, Subquery, type SQL } from "drizzle-orm";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import type { HostedDb } from "../core/db";
import { tableExistsOrThrow } from "../schemaProbe";

export const FOLDED_TABLE = "hosted_scoring_games";

let on = false;
/** Whether this process reads the folded form too. */
export const foldedLedgerOn = (): boolean => on;
/**
 * Reads folded games from now on, where the table exists. A league site calls it before it serves anything, and so does
 * a script that writes stats: one that could not see a folded game would add its stats a second time. Throws when the
 * database does not answer.
 */
export async function readFoldedLedger(db: HostedDb): Promise<boolean> {
  on = await tableExistsOrThrow(db, FOLDED_TABLE);
  return on;
}
/** Test hook: back to the plain table. */
export const resetFoldedLedger = (): void => { on = false; };

/** The folded games spread back out to the ledger table's columns. A game's base key is "<gamePk>:<playerId>:<stat>". */
const FOLDED_AS_EVENTS = sql.raw(`
  select null::uuid as id, g.game_pk || ':' || g.player_id || ':' || s.stat as source_event_key, g.game_date, g.game_pk,
    g.player_id, s.stat, s.value::numeric as value, null::varchar as reverses_key, g.written_at as created_at
  from ${FOLDED_TABLE} g cross join lateral json_each_text(g.stats) as s(stat, value)`);

// Typed as the table, whose name it takes: each query names the columns it reads, so none are listed here.
const asLedger = (rows: SQL): typeof hostedScoringEvents => new Subquery(rows, {}, "hosted_scoring_events") as unknown as typeof hostedScoringEvents;

/** What a ledger read selects from. The plain table unless the folded form is on. */
export const ledgerRows = (): typeof hostedScoringEvents => (on
  ? asLedger(sql`select id, source_event_key, game_date, game_pk, player_id, stat, value, reverses_key, created_at from hosted_scoring_events union all ${FOLDED_AS_EVENTS}`)
  : hostedScoringEvents);

/** The folded value of each key on a date, for the stat sync, which keeps its own copy of the plain table's rows. */
export async function foldedDay(db: HostedDb, date: string, where: SQL[]): Promise<Map<string, number>> {
  if (!on) return new Map();
  const rows = await db
    .select({ key: hostedScoringEvents.sourceEventKey, value: sql<string>`sum(${hostedScoringEvents.value})` })
    .from(asLedger(FOLDED_AS_EVENTS))
    .where(and(eq(hostedScoringEvents.gameDate, date), ...where))
    .groupBy(hostedScoringEvents.sourceEventKey);
  return new Map(rows.map((r) => [r.key, Number(r.value)]));
}

/** The last day between `from` and `to` with a folded game (ledger.ts lastLedgerDay). Null with none, or with the folded form off. */
export async function foldedLastDay(db: HostedDb, from: string, to: string): Promise<string | null> {
  if (!on) return null;
  const r = await db.execute(sql`select max(game_date)::text as day from ${sql.raw(FOLDED_TABLE)} where game_date between ${from} and ${to}`);
  return ((r as { rows?: { day: string | null }[] }).rows?.[0]?.day) ?? null;
}

/** Which of these games' keys are already folded. */
export async function foldedKeys(db: HostedDb, gamePks: number[]): Promise<Set<string>> {
  if (!on || gamePks.length === 0) return new Set();
  const rows = await db
    .select({ key: hostedScoringEvents.sourceEventKey })
    .from(asLedger(FOLDED_AS_EVENTS))
    .where(inArray(hostedScoringEvents.gamePk, gamePks));
  return new Set(rows.map((r) => r.key));
}

/**
 * Taken first by every ledger write while the folded form is on, so a fold cannot move a game between the write's look
 * at what is there and its insert. Writers do not hold each other up; the fold waits for them and they for it.
 */
export async function lockLedgerForWrite(tx: HostedDb): Promise<void> {
  await tx.execute(sql`lock table hosted_scoring_events in row exclusive mode`);
}

/**
 * When a game day's box scores have settled: 10 AM ET (9 AM in winter) the next morning. A value replaced before then
 * was the game being played; one replaced after it is a stat correction, which the Scoring Corrections log shows.
 */
export const settledMs = (gameDate: string): number => Date.parse(`${gameDate}T14:00:00Z`) + 86_400_000;
/** settledMs of a row, in SQL. */
export const SETTLED_SQL = sql.raw("((game_date + 1)::timestamp + interval '14 hours') at time zone 'UTC'");
