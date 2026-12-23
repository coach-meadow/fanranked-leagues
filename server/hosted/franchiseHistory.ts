/**
 * The franchise history's reads: everything the Teams view (All-Time Standings and the Franchise
 * Card) and the matchup preview's all-time series count, as shared/hosted/franchiseHistory's input. The I/O half of
 * that pure module, and the one write beside it, the commissioner's corrections to that history.
 *
 * Why its own module: rollover.ts owns what an archived season is and seasonHistoryRead.ts owns reads of
 * hosted_season_history; this read joins the two for every season, plus the league's stamped finals. In rollover it
 * would pull the imported finals and the record book's keep-list into the rollover engine; in historyParts it would
 * mix domain reads into the HTTP versioning module. The Teams view reads it through historyParts; it never imports recap, so recap
 * can reach it through historyParts without a cycle.
 */
import { eq } from "drizzle-orm";
import { hostedLeagueAudit, hostedLeagues } from "@shared/models/hostedLeagues";
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { managerNames } from "./managerNames";
import { archiveRowDetail, loadSeasonSources, stampedFinals } from "./rollover";
import { importedFinals, importedStandings } from "./seasonHistoryRead";
import { pastSeasonFinals, seasonSource, type ArchivedSeasonRow, type PastFinal } from "@shared/hosted/archivedSeason";
import { cleanManagerEdits, cleanSkipSeasons, historyEdits } from "@shared/hosted/historyEdits";
import { playoffTeamsOf } from "@shared/hosted/playoffBracket";
import { FULL_SAMPLE_STATS } from "@shared/hosted/recordBook";
import { historyCorrectionsOf, type FranchiseHistoryInput, type FranchiseSeasonInput, type HistoryCorrections } from "@shared/hosted/franchiseHistory";

/**
 * Everything the Teams view reads, as franchiseHistoryOf's input, in four reads:
 * 1. the season sources (loadSeasonSources: archive rows, detail kinds and sources, seasons with finals);
 * 2. the imported standings of the archived seasons whose detail includes "standings" (importedStandings);
 * 3. the imported finals (importedFinals with FULL_SAMPLE_STATS, so the cache entry is the record book's, never a
 *    second copy of every matchup);
 * 4. the stamped finals of completed seasons (stampedFinals).
 * Each archived season gets its finals from one source (pastSeasonFinals) and says which (finalsFrom). The aliases and
 * the manager corrections are the league's (historyEdits), and a season the commissioner left out is not read unless
 * `allSeasons` (the corrections list). Each current franchise carries its manager's name (managerNames), the name the
 * Teams view gives its manager's row. `on` is false without the archive table, and then nothing else is read.
 */
export async function franchiseHistoryInput(db: HostedDb, league: { id: string; seasonYear: number; settings: unknown }, franchises: readonly { id: string; name: string; userId?: string | null }[], opts: { allSeasons?: boolean } = {}): Promise<FranchiseHistoryInput & { on: boolean }> {
  const names = await managerNames(db, league.settings, [...franchises]);
  const current = franchises.map((f) => ({ id: f.id, name: f.name, manager: names.get(f.id) ?? null }));
  const edits = historyEdits(league.settings);
  const base = { current, aliases: edits.aliases, managers: edits.managers, playoffTeams: playoffTeamsOf(league.settings) };
  const src = await loadSeasonSources(db, league.id, opts.allSeasons ? [] : edits.skip, league.settings);
  if (!src.on) return { ...base, seasons: [], on: false };
  const archived = new Set<number>(src.archiveRows.map((r: { season: number }) => Number(r.season)));
  const withStandings = Array.from(archived).filter((season) => src.history.get(season)?.kinds.includes("standings"));
  const standings = await importedStandings(db, league.id, withStandings);
  const imported = await importedFinals(db, league, { keepStats: FULL_SAMPLE_STATS, allSeasons: opts.allSeasons });
  const own = await stampedFinals(db, league);
  const importedRows: PastFinal[] = imported.rows.map((r) => ({
    franchiseA: r.franchiseA, franchiseB: r.franchiseB, week: r.week, season: r.seasonYear, result: r.result, playoffRound: r.playoffRound, bracket: r.bracket, gameFlag: r.gameFlag,
  }));
  const importedSeasons = new Set(importedRows.map((f) => f.season));
  const bySeason = new Map<number, PastFinal[]>();
  for (const f of pastSeasonFinals(own, importedRows, archived)) {
    const list = bySeason.get(f.season);
    if (list) list.push(f);
    else bySeason.set(f.season, [f]);
  }
  const seasons: FranchiseSeasonInput[] = src.archiveRows.map((r: { season: number; standings: unknown; awards: ArchivedSeasonRow["awards"] }) => {
    const season = Number(r.season);
    const archive = { standings: r.standings, awards: r.awards };
    const finals = bySeason.get(season) ?? [];
    // An unlinked team's "yh:" id carries the provider's team key, which is the season's own, so the names of the ids
    // in this season's games are this season's.
    const unlinked = new Map<string, string>();
    for (const f of finals) for (const id of [f.franchiseA, f.franchiseB]) { const name = id ? imported.names.get(id) : undefined; if (id && name != null) unlinked.set(id, name); }
    return {
      season, archive, source: seasonSource(archive, src.history.get(season)?.source), detail: archiveRowDetail(src, r),
      standings: standings.get(season) ?? null, finals, finalsFrom: finals.length ? (importedSeasons.has(season) ? "import" : "own") : null, unlinked,
    };
  });
  return { ...base, seasons, on: true };
}

/** The commissioner's History corrections: every archived season's teams and managers, the saved
 *  edits and the left-out seasons (historyCorrectionsOf over every season).
 */
export async function historyCorrections(db: HostedDb, league: { id: string; seasonYear: number; settings: unknown }, franchises: readonly { id: string; name: string; userId?: string | null }[]): Promise<HistoryCorrections> {
  const input = await franchiseHistoryInput(db, league, franchises, { allSeasons: true });
  return historyCorrectionsOf(input, historyEdits(league.settings).skip);
}

/** The commissioner's History corrections: the manager edits and the left-out seasons, each replaced
 *  whole by what was sent (cleaned; The archive is never
 *  rewritten, so taking a correction back restores the import's own reading.
 */
export async function saveHistoryCorrections(db: HostedDb, league: any, actorUserId: string, body: { managers?: unknown; skip?: unknown }) {
  const managers = cleanManagerEdits(body.managers);
  const skip = cleanSkipSeasons(body.skip);
  const settings = { ...(league.settings ?? {}), historyManagers: managers, historySkipSeasons: skip };
  await db.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  league.settings = settings;
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "history_corrected", payload: { managers: Object.keys(managers).length, skip } });
  return { managers, skip };
}
