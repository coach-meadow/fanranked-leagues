/**
 * Trade history, stage 2: the league's holding stints, from
 * the imported seasons (replayed by shared/hosted/tradeHistoryStints.ts) and
 * FanRanked's own roster history. The replay is stored in
 * hosted_season_history (kind "trade_stints", on the newest imported season)
 * with a fingerprint of the rows it read, so a re-import rebuilds it and
 * nothing else does. FanRanked's own stints are read live and joined on.
 */
import { sql } from "drizzle-orm";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { scheduleWindows } from "./tradeHistoryValues";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { seasonWindow, historyPlayerRef } from "../../shared/hosted/tradeHistoryPricing";
import {
  TRADE_STINTS_KIND, TRADE_STINTS_VERSION, replaySeasons, packStints, unpackStints, mergeNativeStints,
  type ReplayResult, type SeasonInput, type Stint, type NativeStint, type PackedStints,
} from "../../shared/hosted/tradeHistoryStints";
import type { HistoryDraft, HistoryRosters, HistoryStandings, HistoryTransactions } from "../../shared/hosted/historyShapes";
import { rowsOf } from "./rows";

/** The imported history kinds the stints, the ledger and the stored trade summary are built from. */
export const HISTORY_SOURCE_KINDS = ["standings", "draft", "transactions", "rosters"] as const;
const sourceKindsIn = () => sql.join(HISTORY_SOURCE_KINDS.map((k) => sql`${k}`), sql`, `);

export interface HistorySeason { season: number; standings: HistoryStandings | null; draft: HistoryDraft | null; transactions: HistoryTransactions | null; rosters: HistoryRosters | null }

/** A fingerprint of the imported rows (their seasons, kinds and import times): a re-import changes it. */
export async function historyFingerprint(db: HostedDb, leagueId: string): Promise<{ fp: string; seasons: number[] }> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return { fp: "", seasons: [] };
  const r = rowsOf(await (db as any).execute(sql`select season, kind, imported_at from hosted_season_history where league_id = ${leagueId} and kind in (${sourceKindsIn()}) order by season, kind`));
  const parts = r.map((x) => `${x.season}:${x.kind}:${new Date(x.imported_at).getTime()}`);
  let h = 5381;
  const s = `${TRADE_STINTS_VERSION}|${parts.join(",")}`;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return { fp: parts.length ? (h >>> 0).toString(36) : "", seasons: Array.from(new Set(r.map((x) => Number(x.season)))).sort((a, b) => a - b) };
}

/** Every imported season's standings, draft, moves and closing rosters. The big read (moves are most of it). */
export async function loadHistorySeasons(db: HostedDb, leagueId: string): Promise<HistorySeason[]> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return [];
  const r = rowsOf(await (db as any).execute(sql`select season, kind, data from hosted_season_history where league_id = ${leagueId} and kind in (${sourceKindsIn()})`));
  const by = new Map<number, HistorySeason>();
  for (const x of r) {
    const season = Number(x.season);
    const row = by.get(season) ?? { season, standings: null, draft: null, transactions: null, rosters: null };
    if ((HISTORY_SOURCE_KINDS as readonly string[]).includes(x.kind)) (row as any)[x.kind] = x.data;
    by.set(season, row);
  }
  return Array.from(by.values()).sort((a, b) => a.season - b.season);
}

export async function replayInputs(db: HostedDb, seasons: HistorySeason[]): Promise<SeasonInput[]> {
  const windows = await scheduleWindows(db);
  return seasons.map((x) => ({
    season: x.season,
    teams: (x.standings?.rows ?? []).map((r) => ({ teamKey: r.teamKey, name: r.name, franchiseId: r.franchiseId ?? null })),
    draft: x.draft, transactions: x.transactions, rosters: x.rosters,
    openingDay: seasonWindow(x.season, windows.get(x.season) ?? null).start,
  }));
}

/** Refs worth keeping stints for: every player a trade moved or a draft took (picks become players). */
export function keepRefs(seasons: HistorySeason[]): Set<string> {
  const keep = new Set<string>();
  for (const x of seasons) {
    for (const m of x.transactions?.items ?? []) if (m.type === "trade") for (const p of m.players) keep.add(historyPlayerRef(p));
    for (const p of x.draft?.picks ?? []) keep.add(historyPlayerRef(p));
  }
  return keep;
}

export async function nativeStints(db: HostedDb, leagueId: string): Promise<NativeStint[]> {
  const r = rowsOf(await (db as any).execute(sql`select franchise_id, player_id, to_char(acquired_on, 'YYYY-MM-DD') a, to_char(released_on, 'YYYY-MM-DD') r, via from hosted_roster_history where league_id = ${leagueId}`));
  return r.map((x) => ({ franchiseId: String(x.franchise_id), playerId: String(x.player_id), acquiredOn: String(x.a), releasedOn: x.r ? String(x.r) : null, via: String(x.via ?? "") }));
}

export interface LeagueStints {
  /** Imported replay (names, owners, draft times) with FanRanked's own stints joined on. */
  replay: ReplayResult & { notKept: Record<number, number> };
  stints: Stint[];
  fp: string;
  importedSeasons: number[];
  /** The imported rows, when this call had to read them (a rebuild); null when served from the stored replay. */
  sources: HistorySeason[] | null;
}

/**
 * The league's stints: the stored replay when its fingerprint still matches, else a rebuild from the imported
 * rows (stored unless `persist` is false). `withSources` forces the read of the imported rows and returns them.
 */
export async function leagueStints(db: HostedDb, league: { id: string }, opts: { persist?: boolean; force?: boolean; withSources?: boolean; nowMs?: number } = {}): Promise<LeagueStints> {
  const { fp, seasons } = await historyFingerprint(db, league.id);
  const native = await nativeStints(db, league.id).catch(() => [] as NativeStint[]);
  let packed: PackedStints | null = null;
  let sources: HistorySeason[] | null = null;
  if (seasons.length) {
    const last = seasons[seasons.length - 1];
    if (!opts.force && !opts.withSources) {
      const r = rowsOf(await (db as any).execute(sql`select data from hosted_season_history where league_id = ${league.id} and kind = ${TRADE_STINTS_KIND} and season = ${last}`));
      const d = r[0]?.data as PackedStints | undefined;
      if (d && d.v === TRADE_STINTS_VERSION && d.fp === fp) packed = d;
    }
    if (!packed) {
      sources = await loadHistorySeasons(db, league.id);
      const replay = replaySeasons(await replayInputs(db, sources));
      packed = packStints(replay, fp, keepRefs(sources), new Date(opts.nowMs ?? Date.now()).toISOString());
      if (opts.persist !== false) {
        await (db as any).execute(sql`delete from hosted_season_history where league_id = ${league.id} and kind = ${TRADE_STINTS_KIND} and season <> ${last}`);
        await (db as any).execute(sql`insert into hosted_season_history (league_id, season, kind, source, data)
          values (${league.id}, ${last}, ${TRADE_STINTS_KIND}, 'fanranked', ${JSON.stringify(packed)}::jsonb)
          on conflict (league_id, season, kind) do update set data = excluded.data, source = 'fanranked', imported_at = now()`);
      }
    }
  }
  const replay = packed ? unpackStints(packed) : { stints: [], owners: {}, teamOwner: {}, gaps: [], names: {}, playerIds: {}, draftAt: {}, notKept: {} };
  return { replay, stints: mergeNativeStints(replay, native), fp, importedSeasons: seasons, sources };
}
