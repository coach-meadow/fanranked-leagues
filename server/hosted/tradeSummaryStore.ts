/**
 * The stored League History trade summary: persistence for kind "trade_summary" in
 * hosted_season_history, and the warm job's candidate query. The rules (versions, input stamps, row
 * validation, warm reasons) live in shared/hosted/tradeSummaryCache.ts; hosted/tradeHistory.ts is the domain
 * owner and the only caller apart from the warm job. A module of its own because it is the persistence layer
 * for one new kind; putting its SQL in tradeHistory.ts would mix layers.
 *
 * Every function answers null, [] or "off" when the table is missing.
 */
import { createHash } from "node:crypto";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { HISTORY_SOURCE_KINDS } from "./tradeHistoryStints";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { PICK_FIX_KIND, PICK_FIX_SEASON } from "../../shared/hosted/tradeHistoryLedger";
import {
  TRADE_SUMMARY_KIND, TRADE_SUMMARY_META_SEASON, TRADE_SUMMARY_PAYLOAD_SEASON, TRADE_SUMMARY_VERSION, WARM_REASONS, readMeta, readPayload, summaryCode,
  type StoredTradeSummary, type TradeSummaryMeta, type WarmReason,
} from "../../shared/hosted/tradeSummaryCache";
import { notDemoSettings } from "./demoLeagues";
import { rowsOf } from "./rows";

/** A summary row's own build start, read raw (no version or shape check): the warm query and its re-check both read it. */
const STARTED_AT = sql.raw(`data->>'startedAt'`);

/** The meta row alone (season 1): never reads the payload. */
export async function loadTradeSummaryMeta(db: HostedDb, leagueId: string): Promise<TradeSummaryMeta | null> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return null;
  const r = rowsOf(await (db as any).execute(sql`select data from hosted_season_history where league_id = ${leagueId} and kind = ${TRADE_SUMMARY_KIND} and season = ${TRADE_SUMMARY_META_SEASON}`));
  return r.length ? readMeta(r[0].data) : null;
}

/**
 * The meta row's build start as stored, or null when there is no meta row. Unvalidated on purpose: a meta written
 * under an older TRADE_SUMMARY_VERSION (which loadTradeSummaryMeta reads as null) still has one, and it is exactly
 * the row a warm build replaces. The warm job compares it with warmCandidates' metaStartedAt, the same field.
 */
export async function loadTradeSummaryStartedAt(db: HostedDb, leagueId: string): Promise<string | null> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return null;
  const r = rowsOf(await (db as any).execute(sql`select ${STARTED_AT} as started_at from hosted_season_history where league_id = ${leagueId} and kind = ${TRADE_SUMMARY_KIND} and season = ${TRADE_SUMMARY_META_SEASON}`));
  return r.length && r[0].started_at != null ? String(r[0].started_at) : null;
}

/** Both rows in one query; null unless the meta is well formed and the payload came from the same build. */
export async function loadTradeSummary<S>(db: HostedDb, leagueId: string): Promise<StoredTradeSummary<S> | null> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return null;
  const r = rowsOf(await (db as any).execute(sql`select season, data from hosted_season_history where league_id = ${leagueId} and kind = ${TRADE_SUMMARY_KIND} and season in (${TRADE_SUMMARY_PAYLOAD_SEASON}, ${TRADE_SUMMARY_META_SEASON})`));
  const metaRow = r.find((x) => Number(x.season) === TRADE_SUMMARY_META_SEASON);
  const payloadRow = r.find((x) => Number(x.season) === TRADE_SUMMARY_PAYLOAD_SEASON);
  const meta = metaRow ? readMeta(metaRow.data) : null;
  if (!meta || !payloadRow) return null;
  const summary = readPayload<S>(meta, payloadRow.data);
  return summary ? { meta, summary } : null;
}

export type SaveResult = "saved" | "unchanged" | "older" | "off";

/** What this process last saved per league: a content hash and the build start written with it. */
const lastSaved = new Map<string, { hash: string; startedAt: string }>();
const MAX_LAST_SAVED = 500;

/**
 * Write both rows in one statement with the build's start as imported_at. A build that started earlier never
 * overwrites a newer one, across processes too ("older").
 *
 * The same content as this process last saved ("unchanged") rewrites no jsonb: it only moves both rows'
 * imported_at forward to this build's start, so the warm job's import and pick-answer checks (imported_at
 * against the newer rows) see the rebuild and stop picking the league. That needs both rows still holding the
 * build this process saved; when they are gone (a backup restore) or another build replaced them, the full
 * write runs instead.
 */
export async function saveTradeSummary<S>(db: HostedDb, leagueId: string, stored: StoredTradeSummary<S>): Promise<SaveResult> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return "off";
  const { meta, summary } = stored;
  const payload = JSON.stringify({ v: TRADE_SUMMARY_VERSION, startedAt: meta.startedAt, summary });
  const metaJson = JSON.stringify(meta);
  const hash = createHash("sha1").update(JSON.stringify({ inputs: meta.inputs, repriceAt: meta.repriceAt, trades: meta.trades }) + JSON.stringify(summary)).digest("hex");
  const last = lastSaved.get(leagueId);
  if (last?.hash === hash) {
    const moved = rowsOf(await (db as any).execute(sql`update hosted_season_history set imported_at = ${meta.startedAt}::timestamptz
      where league_id = ${leagueId} and kind = ${TRADE_SUMMARY_KIND} and season in (${TRADE_SUMMARY_PAYLOAD_SEASON}, ${TRADE_SUMMARY_META_SEASON})
        and ${STARTED_AT} = ${last.startedAt} and imported_at < ${meta.startedAt}::timestamptz
      returning season`));
    if (moved.length === 2) return "unchanged";
  }
  const r = rowsOf(await (db as any).execute(sql`insert into hosted_season_history (league_id, season, kind, source, data, imported_at) values
      (${leagueId}, ${TRADE_SUMMARY_PAYLOAD_SEASON}, ${TRADE_SUMMARY_KIND}, 'fanranked', ${payload}::jsonb, ${meta.startedAt}::timestamptz),
      (${leagueId}, ${TRADE_SUMMARY_META_SEASON}, ${TRADE_SUMMARY_KIND}, 'fanranked', ${metaJson}::jsonb, ${meta.startedAt}::timestamptz)
    on conflict (league_id, season, kind) do update
      set data = excluded.data, source = 'fanranked', imported_at = excluded.imported_at
      where hosted_season_history.imported_at <= excluded.imported_at
    returning season`));
  if (!r.length) return "older";
  lastSaved.delete(leagueId);
  lastSaved.set(leagueId, { hash, startedAt: meta.startedAt });
  while (lastSaved.size > MAX_LAST_SAVED) lastSaved.delete(lastSaved.keys().next().value as string);
  return "saved";
}

/** Test hook. */
export function _resetTradeSummaryStore(): void { lastSaved.clear(); }

/**
 * The one home for "worth warming": not a sample league (it runs on a frozen clock, so a warm build on the real
 * clock would price its current season wrongly) and no Yahoo or Fantrax import running.
 */
const WARMABLE = (l: SQL) => sql`${l}.visibility <> 'sample'
  and ${notDemoSettings(sql`${l}.settings`)}
  and coalesce(${l}.settings->'yahooImport'->>'status', '') <> 'running'
  and coalesce(${l}.settings->'fantraxImport'->>'status', '') <> 'running'`;

const sqlList = (xs: readonly string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);

export interface WarmCandidate { leagueId: string; reason: WarmReason; metaStartedAt: string | null }

/**
 * The leagues whose stored summary is out of date, most urgent reason first (WARM_REASONS), then the oldest
 * build. One query over the small meta rows and imported_at, never a payload or any other jsonb. A league with
 * no stored summary is a candidate only when an import landed in the last 7 days (its first summary); any
 * other league's first summary is built by its first viewer, so nothing is mass-built at rollout or a deploy.
 * `exclude` leaves out leagues already looked at this tick, so the warm job can read on past the ones it skipped.
 */
export async function warmCandidates(db: HostedDb, opts: { nowIso: string; repriceOpen: boolean; limit: number; exclude?: readonly string[] }): Promise<WarmCandidate[]> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return [];
  const now = sql`${opts.nowIso}::timestamptz`;
  const notExcluded = opts.exclude?.length ? sql`and league_id not in (${sqlList(opts.exclude)})` : sql``;
  const r = rowsOf(await (db as any).execute(sql`
    with metas as (
      select league_id, imported_at, data, ${STARTED_AT} as started_at from hosted_season_history where kind = ${TRADE_SUMMARY_KIND} and season = ${TRADE_SUMMARY_META_SEASON}
    ), c as (
      select x.league_id, x.started_at as meta_started_at,
        case
          when exists (select 1 from hosted_season_history i where i.league_id = x.league_id
                       and i.kind in (${sqlList(HISTORY_SOURCE_KINDS)}) and i.imported_at > x.imported_at) then 'import'
          when exists (select 1 from hosted_season_history p where p.league_id = x.league_id
                       and p.kind = ${PICK_FIX_KIND} and p.season = ${PICK_FIX_SEASON} and p.imported_at > x.imported_at) then 'pick_fix'
          when (x.data->'inputs'->>'season') is distinct from l.season_year::text then 'rollover'
          when coalesce((x.data->>'trades')::int, 0) > 0 and (x.data->'inputs'->>'code') is distinct from ${summaryCode()} then 'version'
          when ${opts.repriceOpen}::boolean and coalesce((x.data->>'trades')::int, 0) > 0 and (x.data->>'repriceAt')::timestamptz <= ${now} then 'reprice'
        end as reason
      from metas x join hosted_leagues l on l.id = x.league_id
      where ${WARMABLE(sql`l`)}
      union all
      select h.league_id, null, 'import'
      from hosted_season_history h join hosted_leagues l on l.id = h.league_id
      where h.kind = 'transactions' and h.imported_at > ${now} - interval '7 days' and ${WARMABLE(sql`l`)}
        and not exists (select 1 from metas m where m.league_id = h.league_id)
      group by h.league_id
    )
    select league_id, reason, meta_started_at from c where reason is not null ${notExcluded}
    order by array_position(array[${sqlList(WARM_REASONS)}]::text[], reason), meta_started_at nulls first, league_id
    limit ${opts.limit}`));
  return r.map((x) => ({ leagueId: String(x.league_id), reason: x.reason as WarmReason, metaStartedAt: x.meta_started_at == null ? null : String(x.meta_started_at) }));
}

/** The league row again just before a warm build (Drizzle row, camelCase, as the routes pass m.league); null when gone, a sample, or importing. */
export async function loadWarmLeague(db: HostedDb, leagueId: string): Promise<any | null> {
  const [league] = await (db as any).select().from(hostedLeagues).where(and(eq(hostedLeagues.id, leagueId), WARMABLE(sql`hosted_leagues`)));
  return league ?? null;
}
