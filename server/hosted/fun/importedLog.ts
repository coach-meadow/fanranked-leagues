/**
 * A season the league played on Yahoo, for the Team Log and the Total. The Yahoo Team Log (server/hosted/teamLog.ts, History Tools)
 * already holds who every team started each day of every imported season, and each player's MLB line on those days;
 * this reads one team's part of it into the shapes the ledger path hands the team page (seasonEngine.teamCountedLines'
 * lines and counted days), so the Team Log rows and the Total are built the same way for both.
 *
 * - The team: the season's imported standings rows that are this franchise by the one identity rule (archivedSeason
 *   franchiseKey, with the commissioner's aliases), matched to the log's owners by Yahoo team key.
 * - Players: by MLB id to a FanRanked player on the same side of the ball; one with no match keeps his Yahoo ref and
 *   his name, and shows unlinked.
 * - Each stay with the team: how he came and left, from the season's imported moves and draft (yahooStays).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { HostedDb } from "../core/db";
import { tableExists } from "../schemaProbe";
import { loadTeamLogSeason, loadTeamLogState } from "../teamLog";
import { importedStandings } from "../seasonHistoryRead";
import { hostedFranchises } from "@shared/models/hostedLeagues";
import { hostedSeasonHistory, SEASON_HISTORY_TABLE } from "@shared/models/hostedSeasonHistory";
import { franchiseKey } from "@shared/hosted/archivedSeason";
import { historyEdits } from "@shared/hosted/historyEdits";
import { isPitcherOnlyPos } from "@shared/hosted/rosterSlots";
import { teamLogAvailable, teamSeason, ledgerLine, addLine, type TeamLogSeason } from "@shared/hosted/teamLog";
import { dayRuns, yahooStays, type LogStay } from "@shared/hosted/lineupLog";
import type { HistoryDraft, HistoryTransactions } from "@shared/hosted/historyShapes";
import type { StatLine } from "@shared/hosted/scoringFormats";

const rowsOf = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

export interface ImportedTeamSeason {
  season: number;
  /** Every date read: the days the Total and the log count. */
  days: string[];
  /** The ledger path's shape: each player's line on his lineup days (ledger keys), and each day's lineup. */
  team: { lines: Map<string, StatLine>; countedByDay: Map<string, string[]> };
  /** True: his line counts with the pitchers (Yahoo's side of the ball). */
  sideOf: Map<string, boolean>;
  held: (playerId: string, day: string) => boolean;
  /** Each player's stays with the team: how he came and how he left. */
  stays: Map<string, LogStay[]>;
  /** The log's own name for each player (all a player with no FanRanked match has). */
  names: Map<string, string>;
  /** The ids that are FanRanked players. */
  linked: Set<string>;
  /** The games a player played on a day (only those count, logDays); null for a season added up before the log kept them. */
  games: ((playerId: string, day: string) => number) | null;
  /** Each player's line on his days with the team out of its lineup (ledger keys); null for a season added up before the log kept it. */
  bench: Map<string, StatLine> | null;
}

/** Seasons the league played on Yahoo that the Yahoo Team Log has days for, newest first (none for any other league). */
export async function importedLogSeasons(db: HostedDb, league: { id: string; settings?: unknown }): Promise<number[]> {
  if (!teamLogAvailable(league.settings)) return [];
  const state = await loadTeamLogState(db, league.id);
  const skip = new Set(historyEdits(league.settings).skip);
  return Object.entries(state?.seasons ?? {})
    .filter(([y, s]) => s.source === "yahoo" && s.read > 0 && !skip.has(Number(y)))
    .map(([y]) => Number(y)).sort((a, b) => b - a);
}

/** One team's season from the Yahoo Team Log; null when the league has none for that season or the team ran no team in it. */
export async function importedTeamSeason(db: HostedDb, league: { id: string; settings?: unknown }, franchiseId: string, season: number): Promise<ImportedTeamSeason | null> {
  if (!teamLogAvailable(league.settings)) return null;
  const row = await seasonRow(db, league.id, season);
  if (!row || row.source !== "yahoo" || !row.segs.length) return null;
  const { keys, names: teamNames } = await franchiseTeamKeys(db, league, franchiseId, season);
  const owners = new Set(row.owners.flatMap((o, i) => (o === franchiseId || keys.has(row.teamKeys?.[i] ?? "") ? [i] : [])));
  if (owners.size === 0) return null;
  const ts = teamSeason(row, owners);
  const idOf = await playerIds(db, row, Array.from(ts.heldDays.keys()));

  const lines = new Map<string, StatLine>(), bench = new Map<string, StatLine>(), sideOf = new Map<string, boolean>(), heldBy = new Map<string, Set<string>>();
  const names = new Map<string, string>(), refOf = new Map<string, string>();
  const played = new Map<string, number>();
  for (const [p, days] of Array.from(ts.heldDays)) {
    const id = idOf.get(p)!;
    const pl = row.players[p];
    sideOf.set(id, pl.side === "P");
    names.set(id, pl.name.replace(/\s*\((batter|pitcher)\)\s*$/i, ""));
    refOf.set(id, pl.ref);
    const held = heldBy.get(id) ?? heldBy.set(id, new Set()).get(id)!;
    for (const d of Array.from(days)) {
      held.add(d);
      // Two refs that are one player played the same games.
      const g = ts.games?.(p, d) ?? 0;
      if (g > (played.get(`${id}|${d}`) ?? 0)) played.set(`${id}|${d}`, g);
    }
    const line = ts.lines.get(p);
    if (line) addLine(lines.get(id) ?? lines.set(id, {}).get(id)!, ledgerLine(pl.side, line));
    const other = ts.bench?.get(p);
    if (other) addLine(bench.get(id) ?? bench.set(id, {}).get(id)!, ledgerLine(pl.side, other));
  }
  const countedByDay = new Map<string, string[]>();
  for (const [day, ps] of Array.from(ts.activeByDay)) countedByDay.set(day, Array.from(new Set(ps.map((p) => idOf.get(p)!))));

  const { moves, draft } = await seasonMoves(db, league.id, season);
  const stays = new Map<string, LogStay[]>();
  for (const [id, held] of Array.from(heldBy)) {
    stays.set(id, yahooStays(dayRuns(held), {
      first: ts.days[0], last: ts.days[ts.days.length - 1], yahooId: refOf.get(id)?.replace(/^y:/, "") ?? "", keys,
      moves, picks: draft?.picks ?? [], draftAt: draft?.draftAt ?? null, teamName: (key) => (key ? teamNames.get(key) ?? null : null),
    }));
  }
  return {
    season, days: ts.days, team: { lines, countedByDay }, sideOf,
    held: (id, day) => heldBy.get(id)?.has(day) ?? false,
    stays, names, linked: new Set(Array.from(idOf.values()).filter((id) => !id.startsWith("y:"))),
    games: ts.games ? (id, day) => played.get(`${id}|${day}`) ?? 0 : null,
    bench: ts.bench ? bench : null,
  };
}

/**
 * A season's Team Log row. A complete one is never read from Yahoo again, so it is kept in memory a while (the 2026
 * Season is every imported league's default period in the offseason, and the row is the league's whole season).
 */
const ROW_TTL_MS = 30 * 60_000;
const ROWS_MAX = 24;
const rows = new Map<string, { at: number; row: TeamLogSeason }>();
async function seasonRow(db: HostedDb, leagueId: string, season: number): Promise<TeamLogSeason | null> {
  const key = `${leagueId}:${season}`;
  const hit = rows.get(key);
  if (hit && Date.now() - hit.at < ROW_TTL_MS) return hit.row;
  const row = await loadTeamLogSeason(db, leagueId, season);
  rows.delete(key);
  if (row?.complete) {
    if (rows.size >= ROWS_MAX) rows.delete(rows.keys().next().value!);
    rows.set(key, { at: Date.now(), row });
  }
  return row;
}

/**
 * The Yahoo team keys a franchise ran in a season (the imported standings rows the identity rule names it), and every
 * team's name that season by key.
 */
async function franchiseTeamKeys(db: HostedDb, league: { id: string; settings?: unknown }, franchiseId: string, season: number): Promise<{ keys: Set<string>; names: Map<string, string> }> {
  const standings = (await importedStandings(db, league.id, [season])).get(season);
  if (!standings?.rows?.length) return { keys: new Set(), names: new Map() };
  const current = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const { aliases } = historyEdits(league.settings);
  return {
    keys: new Set(standings.rows.filter((r) => franchiseKey(r, current, aliases) === franchiseId).map((r) => r.teamKey)),
    names: new Map(standings.rows.map((r) => [r.teamKey, r.name])),
  };
}

/**
 * Each player's id: the FanRanked player with his MLB id, on his side of the ball when there are two (a two-way
 * player's pitcher record); else his Yahoo ref. Two refs that are one player share his id.
 */
async function playerIds(db: HostedDb, row: TeamLogSeason, ps: number[]): Promise<Map<number, string>> {
  const mlbs = Array.from(new Set(ps.map((p) => row.players[p].mlbam).filter((m): m is number => m != null)));
  const byMlb = new Map<string, { id: string; pitcher: boolean }[]>();
  for (let i = 0; i < mlbs.length; i += 400) {
    const chunk = mlbs.slice(i, i + 400).map(String);
    const r = rowsOf(await (db as any).execute(sqlPlayersByMlb(chunk)));
    for (const x of r) (byMlb.get(String(x.mlbam_id)) ?? byMlb.set(String(x.mlbam_id), []).get(String(x.mlbam_id))!).push({ id: String(x.id), pitcher: isPitcherOnlyPos(x.positions ?? []) });
  }
  const out = new Map<number, string>(), sideOfId = new Map<string, boolean>();
  for (const p of ps) {
    const pl = row.players[p];
    const list = pl.mlbam != null ? byMlb.get(String(pl.mlbam)) ?? [] : [];
    const pitcher = pl.side === "P";
    const pick = (list.find((x) => x.pitcher === pitcher) ?? list[0])?.id;
    // One FanRanked record on both sides (a two-way player with no pitcher record): the second side keeps its ref.
    const id = pick && (!sideOfId.has(pick) || sideOfId.get(pick) === pitcher) ? pick : pl.ref;
    if (id === pick) sideOfId.set(pick, pitcher);
    out.set(p, id);
  }
  return out;
}

const sqlPlayersByMlb = (mlbs: string[]) => sql`select id, mlbam_id, positions from players where mlbam_id in (${sql.join(mlbs.map((m) => sql`${m}`), sql`, `)})`;

/** The season's imported moves and draft (hosted_season_history kinds "transactions" and "draft"). */
async function seasonMoves(db: HostedDb, leagueId: string, season: number): Promise<{ moves: HistoryTransactions["items"]; draft: HistoryDraft | null }> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return { moves: [], draft: null };
  const rows = await (db as any).select({ kind: hostedSeasonHistory.kind, data: hostedSeasonHistory.data }).from(hostedSeasonHistory)
    .where(and(eq(hostedSeasonHistory.leagueId, leagueId), eq(hostedSeasonHistory.season, season), inArray(hostedSeasonHistory.kind, ["transactions", "draft"])));
  const of = (kind: string) => rows.find((r: any) => r.kind === kind)?.data;
  const moves = (of("transactions") as HistoryTransactions | undefined)?.items ?? [];
  return { moves, draft: (of("draft") as HistoryDraft | undefined) ?? null };
}
