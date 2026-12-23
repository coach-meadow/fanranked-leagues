/**
 * A hosted league's half of the player card's Moves tab (GET /api/hosted/leagues/:id/fun/player/:playerId/moves; the
 * rules and the words are shared/hosted/playerMoves.ts): every season the league holds for him.
 *
 *  - Imported seasons: hosted_season_history `draft` and `transactions` rows, which the Yahoo and Fantrax full imports
 *    write for every past season they read (the Fantrax Helper relays each season's claim/drop and trade tables). Only
 *    his picks and the moves that name him come back from the database (jsonb_path_query_array), so a league with ten
 *    seasons of moves never ships them all to read one player.
 *  - The league's own moves: hosted_transactions rows that went through (the same rows the profile's moves read,
 *    ledgerNamesPlayer), and his picks in the drafts the league ran here.
 *
 *  - Offseason rows: Kept and Not Kept read off two imported seasons' rosters in a row (hosted_season_history
 *    `rosters`, each season's closing rosters; shared/hosted/offseasonKeeps.ts has the rules). Only each team's key,
 *    link and name and whether he was on it come back, never the rosters (about 100KB a season).
 *
 * A season the import brought a draft for keeps that draft; a draft the league also has here for the same year is not
 * listed twice. The league's own season gets offseason rows only from an imported `rosters` row for it (the import's
 * own read of that season); the rosters the import seated here are never read for it, since a league in setup holds
 * every player its teams had at the end of last season, before anyone cut to their keepers.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedDraftPicks, hostedDrafts, hostedDraftSelections, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { offseasonRows, type SeasonRoster } from "@shared/hosted/offseasonKeeps";
import { importedDraftRows, importedMoveRows, moveDay, ledgerMoveRows, pickPiece, playerMovesResponse, selectionRows, type LedgerMoveLike, type MovesEmptyFacts, type PlayerKeys, type PlayerMoveRow, type PlayerMovesResponse } from "@shared/hosted/playerMoves";
import { draftName } from "@shared/hosted/draftHub";
import { draftPending } from "@shared/hosted/preDraft";
import type { HistoryDraftPick, HistoryMove } from "@shared/hosted/historyShapes";
import type { ColoredFranchise } from "@shared/hosted/franchiseColors";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { ledgerNamesPlayer } from "./transactions";
import { ownersOf } from "./playerCopies";
import { leagueDraftList } from "./draftSetup";
import { rowsOf } from "./rows";

/** His ids on the hosts a hosted league imports from, for an imported row no player of ours was linked to. */
export interface HostedHostIds { fantrax: readonly string[]; yahoo: readonly string[] }
const NO_HOST_IDS: HostedHostIds = { fantrax: [], yahoo: [] };

const asJson = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

/** What the imported seasons say of him: the draft picks and moves that name him, each season's draft day, the seasons
 *  whose moves were read in full, and every imported season searched. */
interface ImportedRead { rows: PlayerMoveRow[]; seasons: number[]; draftDays: Map<number, string>; movesRead: Set<number> }

/** The jsonpath filter for a stored player that is him, over the vars himVars gives. */
const HIM = "(@.playerId == $pid || @.providerPlayerId == $fx[*] || @.yahooPlayerId == $yh[*])";
const himVars = (playerId: string, ids: HostedHostIds) => JSON.stringify({ pid: playerId, fx: ids.fantrax, yh: ids.yahoo });

/** The imported seasons' draft picks and moves that name him, by season and kind, and every imported season searched. */
async function importedRows(db: HostedDb, leagueId: string, playerId: string, ids: HostedHostIds): Promise<ImportedRead> {
  const out: ImportedRead = { rows: [], seasons: [], draftDays: new Map(), movesRead: new Set() };
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return out;
  const vars = himVars(playerId, ids);
  const r = await (db as any).execute(sql`
    select season, kind, source,
      case when kind = 'draft'
        then jsonb_build_object('draftAt', data->'draftAt', 'picks', jsonb_path_query_array(coalesce(data->'picks', '[]'::jsonb), ${`$[*] ? ${HIM}`}::jsonpath, ${vars}::jsonb))
        else jsonb_build_object('items', jsonb_path_query_array(coalesce(data->'items', '[]'::jsonb), ${`$[*] ? (exists(@.players[*] ? ${HIM}))`}::jsonpath, ${vars}::jsonb), 'movesComplete', data->'movesComplete')
      end as data
    from hosted_season_history
    where league_id = ${leagueId} and kind in ('draft', 'transactions')`);
  const rows = out.rows;
  const seasons = new Set<number>();
  for (const x of rowsOf(r)) {
    const season = Number(x.season);
    seasons.add(season);
    // The ids that place an unlinked row are the ids of the host the season came from.
    const keys: PlayerKeys = { playerId, hostIds: x.source === "yahoo" ? ids.yahoo : x.source === "fantrax" ? ids.fantrax : [] };
    const data = asJson(x.data) ?? {};
    if (x.kind === "draft") {
      rows.push(...importedDraftRows(season, { draftAt: data.draftAt ?? null, picks: (data.picks ?? []) as HistoryDraftPick[] }, keys));
      const day = moveDay(data.draftAt ?? null);
      if (day) out.draftDays.set(season, day);
    } else {
      // A Fantrax season's move times are the history table's wall clock, not instants (wallDay).
      rows.push(...importedMoveRows(season, (data.items ?? []) as HistoryMove[], keys, { wallClock: x.source === "fantrax" }));
      // A list the import marked short (the Helper's page cap) cannot say he had no move.
      if (data.movesComplete !== false) out.movesRead.add(season);
    }
  }
  out.seasons = Array.from(seasons);
  return out;
}

/**
 * Each imported season's rosters as the offseason rows need them: every team's key, link and name, and whether he was
 * on it, computed in the database. A season's rosters are its closing ones once the import read them on or after the
 * season's last day (`at.date`); a season read before then (the one in progress) holds the rosters of the day read.
 * Yahoo's head-to-head seasons give the last week, not a day: read in a later year, they are closing.
 */
async function importedRosters(db: HostedDb, leagueId: string, playerId: string, ids: HostedHostIds): Promise<SeasonRoster[]> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return [];
  const r = await (db as any).execute(sql`
    select h.season, h.imported_at, h.data->'at'->>'date' as end_day,
      (select coalesce(jsonb_agg(jsonb_build_object('key', t->>'teamKey', 'franchiseId', t->>'franchiseId', 'name', t->>'name',
          'his', jsonb_path_exists(coalesce(t->'players', '[]'::jsonb), ${`$[*] ? ${HIM}`}::jsonpath, ${himVars(playerId, ids)}::jsonb))), '[]'::jsonb)
        from jsonb_array_elements(case when jsonb_typeof(h.data->'teams') = 'array' then h.data->'teams' else '[]'::jsonb end) t) as teams
    from hosted_season_history h
    where h.league_id = ${leagueId} and h.kind = 'rosters'`);
  return rowsOf(r).map((x) => {
    const season = Number(x.season);
    const teams = (asJson(x.teams) ?? []) as { key: string | null; franchiseId: string | null; name: string | null; his: boolean }[];
    const readDay = moveDay(x.imported_at ?? null);
    const endDay = typeof x.end_day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.end_day) ? x.end_day : null;
    const closing = endDay ? !!readDay && readDay >= endDay : !!readDay && Number(readDay.slice(0, 4)) > season;
    return {
      season, closing, asOf: closing ? endDay : readDay,
      teams: teams.filter((t) => t.key).map((t) => ({ key: String(t.key), franchiseId: t.franchiseId ?? null, name: String(t.name ?? "") })),
      his: teams.filter((t) => t.his && t.key).map((t) => String(t.key)),
    };
  });
}

/** The league's own moves of him that went through, and his picks in its drafts. */
async function ownRows(db: HostedDb, leagueId: string, playerId: string, franchises: readonly ColoredFranchise[]): Promise<PlayerMoveRow[]> {
  const d: any = db;
  const [txs, picks] = await Promise.all([
    d.select({ id: hostedTransactions.id, kind: hostedTransactions.kind, status: hostedTransactions.status, franchiseId: hostedTransactions.franchiseId, payload: hostedTransactions.payload, executedAt: hostedTransactions.executedAt, createdAt: hostedTransactions.createdAt })
      .from(hostedTransactions).where(and(eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.status, "executed"), ledgerNamesPlayer(playerId))),
    d.select({ draftId: hostedDraftSelections.draftId, pickNo: hostedDraftSelections.pickNo, round: hostedDraftSelections.round, franchiseId: hostedDraftSelections.franchiseId, at: hostedDraftSelections.createdAt })
      .from(hostedDraftSelections).innerJoin(hostedDrafts, eq(hostedDrafts.id, hostedDraftSelections.draftId))
      .where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDraftSelections.playerId, playerId))),
  ]);
  const teams = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
  const ledger: LedgerMoveLike[] = (txs as any[]).map((t) => ({ id: String(t.id), kind: t.kind, status: t.status, franchiseId: t.franchiseId ?? null, payload: t.payload, at: t.executedAt ?? t.createdAt }));
  // A traded pick's words: its season and round, and the team it started with.
  const pickIds = Array.from(new Set(ledger.flatMap((t) => (((t.payload as any)?.assets ?? []) as any[]).filter((a) => a?.kind === "pick" && a.pickId).map((a) => String(a.pickId)))));
  const pickWords = new Map<string, string>();
  if (pickIds.length) {
    const rows = await d.select({ id: hostedDraftPicks.id, season: hostedDraftPicks.season, round: hostedDraftPicks.round, original: hostedDraftPicks.originalFranchiseId }).from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, leagueId), inArray(hostedDraftPicks.id, pickIds)));
    for (const p of rows as any[]) pickWords.set(String(p.id), pickPiece({ year: p.season, round: p.round, originalTeamName: teams.get(String(p.original)) ?? null }));
  }
  return [...ledgerMoveRows(ledger, playerId, teams, pickWords), ...selectionRows(picks as any[], teams)];
}

/**
 * What the empty tab says when he can first move: the team holding him, and the league's next draft
 * that has not finished (the soonest to start), or "the league's draft" while a league in setup has none made yet.
 */
async function emptyFacts(db: HostedDb, league: { id: string; state?: string | null }, playerId: string, franchises: readonly ColoredFranchise[]): Promise<MovesEmptyFacts> {
  const [owners, drafts] = await Promise.all([ownersOf(db, league.id, playerId, { rosterOnly: true }), leagueDraftList(db, league.id)]);
  const names = new Map(franchises.map((f) => [f.id, f.name]));
  const team = owners.map((id) => names.get(id)).find((n): n is string => !!n) ?? null;
  const next = drafts.filter((d) => d.status !== "complete").sort((a, b) => (a.scheduledAt ?? "9999").localeCompare(b.scheduledAt ?? "9999"))[0];
  if (next) return { team, draft: { name: draftName(next), at: next.scheduledAt, live: next.status === "active" || next.status === "paused" } };
  return { team, draft: draftPending(league.state, drafts) ? { name: null, at: null, live: false } : null };
}

/**
 * What the empty Moves tab knows of him (the team holding him, the league's next draft) without reading his moves: the
 * app's card asks only once its own moves list is empty, for the tab's line and the day he can first move.
 */
export async function hostedMovesEmptyFacts(db: HostedDb, league: { id: string; state?: string | null }, playerId: string): Promise<MovesEmptyFacts> {
  return emptyFacts(db, league, playerId, await leagueFranchises(db, league.id));
}

/** Every season the league holds for him, as the card's Moves tab draws it. `ids`: his ids on Fantrax and Yahoo. */
export async function hostedPlayerMoves(db: HostedDb, league: { id: string; seasonYear: number; state?: string | null }, playerId: string, ids: HostedHostIds = NO_HOST_IDS): Promise<PlayerMovesResponse> {
  const franchises = await leagueFranchises(db, league.id);
  const [imported, own, aliases, rosters] = await Promise.all([
    importedRows(db, league.id, playerId, ids), ownRows(db, league.id, playerId, franchises), importedTeamNames(db, league.id), importedRosters(db, league.id, playerId, ids),
  ]);
  const importedDrafts = new Set(imported.rows.filter((r) => r.type === "draft" || r.type === "keeper").map((r) => r.season));
  const recorded = [...imported.rows, ...own.filter((r) => r.type !== "draft" || !importedDrafts.has(r.season))];
  const rows = [...recorded, ...offseasonRows({ rows: recorded, rosters, draftDays: imported.draftDays, movesRead: imported.movesRead })];
  const facts = rows.length ? null : await emptyFacts(db, league, playerId, franchises);
  return playerMovesResponse(rows, { held: [...imported.seasons, Number(league.seasonYear)], pastMissing: false, league: franchises, aliases, emptyFacts: facts });
}

/** The league's teams today, with what their chips are colored and abbreviated by (draft position, own abbreviation). */
async function leagueFranchises(db: HostedDb, leagueId: string): Promise<ColoredFranchise[]> {
  const rows = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, draftPosition: hostedFranchises.draftPosition, abbrev: hostedFranchises.abbrev })
    .from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
  return (rows as any[]).map((f) => ({ id: String(f.id), name: String(f.name), draftPosition: f.draftPosition ?? null, abbrev: f.abbrev ?? null }));
}

/** The names the league's teams went by in its imported seasons (each season's standings link a name to a team of
 *  today), so an old name's chip takes its team's color. */
async function importedTeamNames(db: HostedDb, leagueId: string): Promise<Map<string, string>> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return new Map();
  const r = await (db as any).execute(sql`
    select t->>'name' as name, t->>'franchiseId' as franchise_id
    from hosted_season_history h, jsonb_array_elements(coalesce(h.data->'rows', '[]'::jsonb)) t
    where h.league_id = ${leagueId} and h.kind = 'standings' and t->>'franchiseId' is not null
    order by h.season desc`);
  const out = new Map<string, string>();
  for (const x of rowsOf(r)) if (x.name && !out.has(String(x.name))) out.set(String(x.name), String(x.franchise_id));
  return out;
}
