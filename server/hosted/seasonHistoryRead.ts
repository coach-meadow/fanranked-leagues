/**
 * The reads of a league's stored past seasons (hosted_season_history, migration 0087, beside the season archive): which
 * seasons have which detail, one season's detail, and the standings and finals the record book and the franchise history
 * add up. Every import writes these rows, and nothing here asks another host for anything.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { hostedSeasonArchive, SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import { hostedSeasonHistory, SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { historyFinals, type HistoryFinal } from "@shared/hosted/archivedSeason";
import { historyEdits } from "@shared/hosted/historyEdits";
import { HISTORY_KINDS, type HistoryKind, type HistoryMatchups, type HistoryStandings } from "@shared/hosted/historyShapes";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists } from "./schemaProbe";

/** Each season's imported detail kinds, in kind order, and the source its history rows came from: the first kind's,
 *  as the season probe reads it (server/hosted/historyParts), so a season's row in the list and its summary name the
 *  same source, and two reads of the same rows always agree. For the History panel and the season list. */
export async function historyRowsBySeason(db: HostedDb, leagueId: string): Promise<Map<number, { kinds: HistoryKind[]; source: string | null }>> {
  const out = new Map<number, { kinds: HistoryKind[]; source: string | null }>();
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return out;
  const rows = await (db as any).select({ season: hostedSeasonHistory.season, kind: hostedSeasonHistory.kind, source: hostedSeasonHistory.source }).from(hostedSeasonHistory).where(eq(hostedSeasonHistory.leagueId, leagueId))
    .orderBy(hostedSeasonHistory.season, hostedSeasonHistory.kind);
  // Only imported detail lists a season: derived rows (trade history's "trade_values", Sep 27 2026) and the Fantrax
  // helper's "fx_bundle" must not add a phantom one.
  for (const r of rows) {
    if (!(HISTORY_KINDS as readonly string[]).includes(r.kind)) continue;
    const entry = out.get(Number(r.season)) ?? { kinds: [], source: null };
    entry.kinds.push(r.kind as HistoryKind);
    if (entry.source == null) entry.source = r.source ?? null;
    out.set(Number(r.season), entry);
  }
  return out;
}

/** Which detail kinds each archived season has, for the History panel. */
export async function historyKindsBySeason(db: HostedDb, leagueId: string): Promise<Map<number, HistoryKind[]>> {
  return new Map(Array.from(await historyRowsBySeason(db, leagueId), ([season, r]) => [season, r.kinds] as [number, HistoryKind[]]));
}

/** One season's archive row and its detail rows: every detail kind, or only `opts.kinds` (a kind not asked for stays
 *  null). Members. */
export async function seasonDetail(db: HostedDb, leagueId: string, season: number, opts: { kinds?: readonly HistoryKind[] } = {}) {
  if (!Number.isInteger(season)) throw err("bad_request", "season must be a year");
  const out: any = { season, archive: null, standings: null, matchups: null, draft: null, transactions: null, rosters: null, on: await tableExists(db, SEASON_HISTORY_TABLE) };
  if (await tableExists(db, SEASON_ARCHIVE_TABLE)) {
    const [a] = await (db as any).select().from(hostedSeasonArchive).where(and(eq(hostedSeasonArchive.leagueId, leagueId), eq(hostedSeasonArchive.season, season)));
    if (a) out.archive = { standings: a.standings, awards: a.awards, rolledAt: a.rolledAt };
  }
  if (out.on) {
    // Only the detail kinds: the same season also holds Trade History's pricing and Team Log rows, large blobs this
    // read used to load and throw away (history speed pass, Oct 13 2026). A part read narrows it further.
    const kinds = opts.kinds ? [...opts.kinds] : [...HISTORY_KINDS];
    const rows = kinds.length ? await (db as any).select({ kind: hostedSeasonHistory.kind, data: hostedSeasonHistory.data, importedAt: hostedSeasonHistory.importedAt }).from(hostedSeasonHistory)
      .where(and(eq(hostedSeasonHistory.leagueId, leagueId), eq(hostedSeasonHistory.season, season), inArray(hostedSeasonHistory.kind, kinds))) : [];
    for (const r of rows) out[r.kind] = r.data;
    out.importedAt = rows[0]?.importedAt ?? null;
  }
  return out;
}

/** The imported standings (kind "standings") of the listed seasons, by season: each season's own format, categories
 *  and rows with their season totals. One query; an empty list reads nothing. For the franchise history and the record book's Season Records.
 */
export async function importedStandings(db: HostedDb, leagueId: string, seasons: readonly number[]): Promise<Map<number, HistoryStandings>> {
  const out = new Map<number, HistoryStandings>();
  if (!seasons.length || !(await tableExists(db, SEASON_HISTORY_TABLE))) return out;
  const rows = await (db as any).select({ season: hostedSeasonHistory.season, data: hostedSeasonHistory.data }).from(hostedSeasonHistory)
    .where(and(eq(hostedSeasonHistory.leagueId, leagueId), eq(hostedSeasonHistory.kind, "standings"), inArray(hostedSeasonHistory.season, [...seasons])));
  for (const r of rows) out.set(Number(r.season), r.data as HistoryStandings);
  return out;
}

/** One imported final row (shared/hosted/archivedSeason historyFinals). */
export type ImportedFinal = HistoryFinal;
export interface ImportedFinals { rows: readonly ImportedFinal[]; names: ReadonlyMap<string, string> }
export const IMPORTED_FINALS_MAX_LEAGUES = 20;
/** Across the whole cache. */
export const IMPORTED_FINALS_MAX_ROWS = 25_000;

/** Per league and stat keep-list: the matchups fingerprint the value was read under. LRU, oldest first. */
const finalsCache = new Map<string, { fp: string; value: ImportedFinals }>();
let finalsRowCap = IMPORTED_FINALS_MAX_ROWS;
const cachedRows = () => { let n = 0; for (const e of finalsCache.values()) n += e.value.rows.length; return n; };

/**
 * Imported matchups for every season but the league's own, as the pseudo-matchup rows the record book reads
 * (franchise ids where a team linked, a "yh:<team key>" id and its name otherwise). `keepStats` keeps only those
 * keys of each side's totals (the record book reads a few); `result` is always whole.
 *
 * Cached per league and stat keep-list until the league's imported matchups or its season change: one small
 * query (each matchups row's season and imported_at, no data) checks it. The value is shared: callers never
 * mutate it. Any code that rewrites a matchups row must set imported_at.
 */
export async function importedFinals(db: HostedDb, league: any, opts: { keepStats?: readonly string[]; allSeasons?: boolean } = {}): Promise<ImportedFinals> {
  const all = await everyImportedFinal(db, league, opts);
  // A season the commissioner left out of League History (historyEdits, Oct 16 2026) counts nowhere, unless asked.
  const skip = opts.allSeasons ? [] : historyEdits(league.settings).skip;
  return skip.length ? { rows: all.rows.filter((r) => !skip.includes(Number(r.seasonYear))), names: all.names } : all;
}

/** importedFinals before the left-out seasons: every imported season but the league's own, cached. */
async function everyImportedFinal(db: HostedDb, league: any, opts: { keepStats?: readonly string[] }): Promise<ImportedFinals> {
  const names = new Map<string, string>();
  const rows: ImportedFinal[] = [];
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return { rows, names };
  const key = `${league.id}|${opts.keepStats ? opts.keepStats.join(",") : "*"}`;
  // seasonYear is in it because the league's own season is left out. Not historyFingerprint: that one has no matchups.
  const stamps = await (db as any).select({ season: hostedSeasonHistory.season, at: sql<string>`${hostedSeasonHistory.importedAt}::text` }).from(hostedSeasonHistory)
    .where(and(eq(hostedSeasonHistory.leagueId, league.id), eq(hostedSeasonHistory.kind, "matchups"))).orderBy(asc(hostedSeasonHistory.season));
  const fp = `${league.seasonYear}|${stamps.map((r: any) => `${r.season}:${r.at}`).join(",")}`;
  const hit = finalsCache.get(key);
  if (hit && hit.fp === fp) { finalsCache.delete(key); finalsCache.set(key, hit); return hit.value; }
  const list = await (db as any).select({ season: hostedSeasonHistory.season, data: hostedSeasonHistory.data }).from(hostedSeasonHistory).where(and(eq(hostedSeasonHistory.leagueId, league.id), eq(hostedSeasonHistory.kind, "matchups")));
  for (const r of list) {
    if (Number(r.season) === Number(league.seasonYear)) continue;
    const f = historyFinals(r.data as HistoryMatchups, Number(r.season), opts);
    rows.push(...f.rows);
    for (const [id, t] of f.teams) if (!t.linked) names.set(id, t.name);
  }
  const value: ImportedFinals = { rows, names };
  finalsCache.delete(key);
  if (rows.length <= finalsRowCap) {
    finalsCache.set(key, { fp, value });
    while (finalsCache.size > IMPORTED_FINALS_MAX_LEAGUES || cachedRows() > finalsRowCap) finalsCache.delete(finalsCache.keys().next().value as string);
  }
  return value;
}

/** Test hook; `maxRows` lowers the row cap for a test. */
export function _resetImportedFinalsCache(maxRows: number = IMPORTED_FINALS_MAX_ROWS): void { finalsCache.clear(); finalsRowCap = maxRows; }
export function _importedFinalsCacheSize(): { leagues: number; rows: number } { return { leagues: finalsCache.size, rows: cachedRows() }; }
