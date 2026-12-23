/**
 * Folds the scoring ledger's settled games into the small form foldedLedger.ts reads, on a self-hosted league site, and
 * reports what that would save anywhere else. FanRanked never starts it: it removes ledger rows.
 *
 * It goes day by day all season, not once when a season ends: played live, a single season is about 1 GB of rows, so
 * waiting for the end would be too late. That also leaves each league's own end date out of it.
 */
import { sql, type SQL } from "drizzle-orm";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { shiftIsoDay, etDate } from "../../../shared/hosted/etTime";
import { closedSeasons } from "../../../shared/hosted/seasonHistory";
import { clockNow } from "../../lib/clock";
import type { HostedDb } from "../core/db";
import { everyMs, workerTick } from "../tick";
import { FOLDED_TABLE, foldedLedgerOn, SETTLED_SQL } from "./foldedLedger";

/** A game day is folded once it is this many days old: always past settledMs. */
const FOLD_AFTER_DAYS = 2;
/** Its later corrections stay as rows this long, past the 21 days the Scoring Corrections log reaches back. */
const FOLD_CORRECTIONS_AFTER_DAYS = 28;

/** The feed's own rows. A hand-made row, whose key does not say its game, player and stat, is never folded. */
const FEED_ROW = sql.raw("game_pk is not null and regexp_replace(source_event_key, ':(rev|cor):[0-9]+$', '') = game_pk || ':' || player_id || ':' || stat");

const foldable = (nowMs: number): SQL => {
  const today = etDate(nowMs);
  return sql`${FEED_ROW} and (
    (game_date <= ${shiftIsoDay(today, -FOLD_AFTER_DAYS)}::date and created_at < ${SETTLED_SQL})
    or (game_date < ${shiftIsoDay(today, -FOLD_CORRECTIONS_AFTER_DAYS)}::date and created_at < ${new Date(nowMs - 86_400_000).toISOString()}::timestamptz))`;
};

/**
 * Every instant a season closed at, in any league. A closed season reads the ledger as it stood then (seasonExclusion),
 * so rows written before and after a close are folded apart and each fold carries the time of its last row.
 */
async function seasonCloses(db: HostedDb): Promise<string[]> {
  const rows = await db.select({ history: sql<unknown>`${hostedLeagues.settings}->'history'` }).from(hostedLeagues);
  const at = rows.flatMap((r) => closedSeasons(r.history as never)).map((h) => (h as { closedAt?: unknown } | null)?.closedAt);
  return Array.from(new Set(at.filter((c): c is string => typeof c === "string" && !Number.isNaN(Date.parse(c)))));
}

/** The folded rows of `source` (ledger rows): one per player, game and stretch between season closes. */
const foldOf = (source: SQL, closes: string[]): SQL => sql`
  select player_id, game_date, game_pk, max(at) as written_at,
    ('{' || string_agg(to_json(stat)::text || ':' || trim_scale(v), ',' order by stat) || '}')::json as stats
  from (
    select player_id, game_date, game_pk, stat, sum(value) as v, max(created_at) as at, after_closes
    from (select e.*, (select count(*) from jsonb_array_elements_text(${JSON.stringify(closes)}::jsonb) c where c::timestamptz < e.created_at) as after_closes from ${source} e) e
    group by player_id, game_date, game_pk, stat, after_closes
  ) t
  group by player_id, game_date, game_pk, after_closes`;

const rowsOf = (r: any): any[] => r.rows ?? r;

/**
 * Folds every settled game day and removes the rows it folded, a day at a time. The removal and the totals are one
 * statement, so a row is always counted exactly once, whatever stops it.
 */
export async function foldSettledGames(db: HostedDb, nowMs: number): Promise<{ days: number; events: number; games: number }> {
  const out = { days: 0, events: 0, games: 0 };
  if (!foldedLedgerOn()) return out;
  const due = rowsOf(await db.execute(sql`select distinct game_date::text as d from hosted_scoring_events where ${foldable(nowMs)} order by 1`));
  if (due.length === 0) return out;
  const closes = await seasonCloses(db);
  for (const { d } of due) {
    const [r] = await db.transaction(async (tx) => {
      await tx.execute(sql`lock table hosted_scoring_events in share row exclusive mode`);
      return rowsOf(await tx.execute(sql`
        with gone as (delete from hosted_scoring_events where game_date = ${d}::date and ${foldable(nowMs)}
            returning player_id, game_date, game_pk, stat, value, created_at),
          kept as (insert into ${sql.raw(FOLDED_TABLE)} (player_id, game_date, game_pk, written_at, stats) ${foldOf(sql.raw("gone"), closes)} returning 1)
        select (select count(*) from gone) as events, (select count(*) from kept) as games`));
    });
    out.days++;
    out.events += Number(r.events);
    out.games += Number(r.games);
  }
  return out;
}

export interface FoldReport { ledgerRows: number; ledgerBytes: number; foldableRows: number; foldedRows: number; foldedBytes: number; ledgerBytesAfter: number }

/** What folding would do to this database's size. Reads only, and needs no migration. */
export async function foldReport(db: HostedDb, nowMs: number): Promise<FoldReport> {
  const [size] = rowsOf(await db.execute(sql`select count(*) as n, pg_total_relation_size('hosted_scoring_events') as bytes, count(*) filter (where ${foldable(nowMs)}) as foldable from hosted_scoring_events`));
  const source = sql`(select * from hosted_scoring_events where ${foldable(nowMs)})`;
  // Each row and its pointer, then its share of the table's three indexes (by player and date, by date, by game).
  const [folded] = rowsOf(await db.execute(sql`select count(*) as n, coalesce(sum(pg_column_size(f.*) + 4 + pg_column_size(f.player_id) * 1.1 + 36), 0)::bigint as bytes from (${foldOf(source, await seasonCloses(db))}) f`));
  const ledger = Number(size.n), bytes = Number(size.bytes), gone = Number(size.foldable);
  return {
    ledgerRows: ledger, ledgerBytes: bytes, foldableRows: gone, foldedRows: Number(folded.n), foldedBytes: Number(folded.bytes),
    ledgerBytesAfter: ledger ? Math.round(bytes * (ledger - gone) / ledger) : bytes,
  };
}

const FOLD_EVERY_MS = 60 * 60_000;

/** Folds settled games now and every hour, once readFoldedLedger has turned the folded form on. Only a league site starts this. */
export function registerLedgerFold(db: HostedDb): { stop: () => void } {
  if (!foldedLedgerOn()) {
    console.log("[hosted-ledger] settled games stay unfolded: migration 0155 is not applied");
    return { stop: () => {} };
  }
  const run = workerTick("ledgerFold", FOLD_EVERY_MS, async () => {
    const r = await foldSettledGames(db, clockNow());
    if (r.events > 0) console.log(`[hosted-ledger] folded ${r.days} game day(s): ${r.events} stat rows into ${r.games}`);
  }, { label: "hosted-ledger" });
  void run();
  return everyMs(FOLD_EVERY_MS, run, "ledgerFold");
}
