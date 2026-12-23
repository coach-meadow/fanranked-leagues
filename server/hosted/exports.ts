/**
 * Export datasets (dynasty build plan 7.4): standings, rosters,
 * transactions, draft results, contracts, pick ownership, schedule and
 * season history as flat records for CSV download and the token read API.
 * Every dataset names teams and players, keeps ids in trailing columns, and
 * reads V2 columns only when the schema probe says they exist.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { notSeededDraft } from "./leagueScope";
import { hostedFranchises, hostedDraftPicks, hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { players } from "../../shared/models/players";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { columnExists } from "./schemaProbe";
import { h2hStandings, seasonStandings } from "./seasonEngine";
import { commishOverrides } from "@shared/hosted/commishOverrides";
import { seasonHistory } from "./rollover";
import { keeperPicksHidden } from "./dynastyBoard";
import { clockNow } from "../lib/clock";
import { visibleTransactions, claimsViewFor } from "./transactions";
import { tabulate, isExportDataset, type ExportDataset, type Cell } from "@shared/hosted/csv";
import { normalizeRosterColumns, visibleColumns, columnValuesOf, columnExportKeys } from "@shared/hosted/rosterColumns";
import { keptSeasonsFor } from "./keeperLedger";
import { seatMask } from "./lineupVisibility";
import { fieldAt } from "@shared/hosted/jsonRead";
import { teamNameMap } from "./rows";

const iso = (v: any) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
const day = (v: any) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v).slice(0, 10));
const pos = (v: any) => (Array.isArray(v) ? v.join("/") : v ?? "");

export interface ExportResult { dataset: ExportDataset; columns: string[]; rows: Cell[][]; records: Record<string, any>[] }

/** `commissioner` adds the commissioner-only roster columns to the rosters export; members and API tokens see league columns only. */
export async function exportDataset(db: HostedDb, league: any, dataset: string, opts: { from?: string; to?: string; commissioner?: boolean; viewerFranchiseId?: string | null; viewerFranchiseIds?: string[] } = {}): Promise<ExportResult> {
  if (!isExportDataset(dataset)) throw err("bad_dataset", `unknown dataset ${dataset}`);
  const names = await teamNameMap(db, league.id);
  const team = (id: any) => (id == null ? null : names.get(String(id)) ?? String(id));
  let records: Record<string, any>[] = [];
  let lead: string[] = [];
  // A commissioner adjustment shows in the file as it shows on the table: the changed row says so.
  const noteColumn = (adjusted: unknown) => (commishOverrides(league.settings).adjustments.length ? { commissioner_adjusted: adjusted ? "yes" : "" } : {});
  if (dataset === "standings") {
    const format = league.settings?.scoring?.format ?? "h2h_categories";
    if (format === "h2h_categories" || format === "h2h_points") {
      const rows: any[] = await h2hStandings(db, league.id);
      records = rows.map(({ adjusted, ...r }, i) => ({ rank: i + 1, team: team(r.franchiseId), ...r, ...noteColumn(adjusted) }));
    } else {
      const res: any = await seasonStandings(db, league.id, opts.from ?? `${league.seasonYear}-01-01`, opts.to ?? `${league.seasonYear}-12-31`);
      const rows: any[] = Array.isArray(res) ? res : res?.totals ?? res?.standings ?? res?.rows ?? [];
      records = rows.map(({ adjusted, ...r }, i) => ({ rank: r.rank ?? i + 1, team: team(r.franchiseId), ...r, ...noteColumn(adjusted) }));
    }
    lead = ["rank", "team"];
  } else if (dataset === "rosters") {
    const rows = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt, name: players.name, mlbTeam: players.team, positions: players.positions, mlbamId: players.mlbamId })
      .from(hostedRosters).leftJoin(players, eq(players.id, hostedRosters.playerId)).where(eq(hostedRosters.leagueId, league.id));
    const contracts = await db.select().from(hostedContracts).where(eq(hostedContracts.leagueId, league.id));
    const cmap = new Map<string, any>(contracts.map((c: any) => [`${c.franchiseId}:${c.playerId}`, c] as [string, any]));
    // Custom roster columns: one CSV column per league column, the value keyed by player.
    const cols = visibleColumns(normalizeRosterColumns(league.settings?.roster?.columns), !!opts.commissioner);
    const colValues = columnValuesOf(league.settings);
    const base = ["team", "player", "positions", "mlb_team", "slot", "keeper", "acquired_via", "acquired_on", "salary", "player_id", "mlbam_id"];
    const colKeys = columnExportKeys(cols, base);
    // Hidden keeper picks (Keeper Rules visibility) stay private until the deadline: a member sees only their own team's.
    const hideKeepers = keeperPicksHidden(league, clockNow(), !!opts.commissioner);
    // Hide Rosters Until the Deadline: another team's seats wait for their lock. A league API token has no
    // viewer, so it reads every team that way.
    const seatOf = await seatMask(db, league, { franchiseIds: opts.viewerFranchiseIds ?? (opts.viewerFranchiseId ? [opts.viewerFranchiseId] : []), isCommissioner: !!opts.commissioner }, rows);
    records = rows.map((r: any) => { const c = cmap.get(`${r.franchiseId}:${r.playerId}`); const extra = Object.fromEntries(cols.map((col, i) => [colKeys[i], colValues[r.playerId]?.[col.id] ?? null])); return { team: team(r.franchiseId), player: r.name ?? r.playerId, positions: pos(r.positions), mlb_team: r.mlbTeam ?? "", slot: seatOf(r.franchiseId, r.playerId, r.slot), keeper: hideKeepers && r.franchiseId !== opts.viewerFranchiseId ? false : !!r.keeper, acquired_via: r.acquiredVia ?? "", acquired_on: day(r.acquiredAt), salary: c?.salary ?? null, player_id: r.playerId, mlbam_id: r.mlbamId ?? null, ...extra }; })
      .sort((a: any, b: any) => String(a.team).localeCompare(String(b.team)) || String(a.slot).localeCompare(String(b.slot)) || String(a.player).localeCompare(String(b.player)));
  } else if (dataset === "transactions") {
    const rows = await db.select().from(hostedTransactions).where(eq(hostedTransactions.leagueId, league.id)).orderBy(desc(hostedTransactions.createdAt)).limit(5000);
    // Pending waiver claims go to the claiming team, and past it only as far as Pending Claims Visible To opens them,
    // bids blanked for a manager; a league API token (no viewer) never reads them.
    const viewerIds = opts.viewerFranchiseIds ?? (opts.viewerFranchiseId ? [opts.viewerFranchiseId] : []);
    records = visibleTransactions(rows as any[], viewerIds, { isCommissioner: !!opts.commissioner, othersClaims: claimsViewFor(league, { isCommissioner: !!opts.commissioner, franchiseIds: viewerIds }) }).map((t: any) => { const { summary, ...detail } = t.payload ?? {}; return { created_at: iso(t.createdAt), kind: t.kind, status: t.status, team: team(t.franchiseId), summary: summary ?? null, executed_at: iso(t.executedAt), reversed_at: iso(t.reversedAt), review: t.review ? JSON.stringify(t.review) : null, detail: Object.keys(detail).length ? JSON.stringify(detail) : null, id: t.id }; });
  } else if (dataset === "draft") {
    const [draft] = await db.select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), notSeededDraft(hostedDrafts.poolFilter))).orderBy(desc(hostedDrafts.createdAt)).limit(1);
    if (draft) {
      const auction = await columnExists(db, "hosted_draft_selections", "bid");
      const base = { pickNo: hostedDraftSelections.pickNo, round: hostedDraftSelections.round, slotInRound: hostedDraftSelections.slotInRound, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId, madeBy: hostedDraftSelections.madeBy, name: players.name, mlbTeam: players.team, positions: players.positions, mlbamId: players.mlbamId };
      const rows = auction
        ? await db.select({ ...base, bid: hostedDraftSelectionsV2.bid }).from(hostedDraftSelectionsV2).leftJoin(players, eq(players.id, hostedDraftSelectionsV2.playerId)).where(eq(hostedDraftSelectionsV2.draftId, draft.id)).orderBy(asc(hostedDraftSelectionsV2.pickNo))
        : await db.select(base).from(hostedDraftSelections).leftJoin(players, eq(players.id, hostedDraftSelections.playerId)).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
      records = rows.map((s: any) => ({ overall_pick: s.pickNo, round: s.round, pick_in_round: s.slotInRound, team: team(s.franchiseId), player: s.name ?? s.playerId, positions: pos(s.positions), mlb_team: s.mlbTeam ?? "", made_by: s.madeBy ?? "", ...(auction ? { bid: s.bid ?? null } : {}), player_id: s.playerId, mlbam_id: s.mlbamId ?? null, draft_id: draft.id }));
    }
  } else if (dataset === "salaries") {
    // One salary per rostered player for the season, and seasons kept (keeper engine, Oct 8 2026).
    const rows = await db.select({ franchiseId: hostedContracts.franchiseId, playerId: hostedContracts.playerId, salary: hostedContracts.salary, startSeason: hostedContracts.startSeason, name: players.name, mlbTeam: players.team, positions: players.positions, mlbamId: players.mlbamId })
      .from(hostedContracts).leftJoin(players, eq(players.id, hostedContracts.playerId)).where(eq(hostedContracts.leagueId, league.id));
    const kept = await keptSeasonsFor(db, league, rows.map((c: any) => String(c.playerId)));
    records = rows.map((c: any) => ({ team: team(c.franchiseId), player: c.name ?? c.playerId, positions: pos(c.positions), mlb_team: c.mlbTeam ?? "", salary: c.salary, season: c.startSeason, kept_seasons: kept[c.playerId] ?? 0, player_id: c.playerId, mlbam_id: c.mlbamId ?? null }))
      .sort((a: any, b: any) => String(a.team).localeCompare(String(b.team)) || Number(b.salary ?? 0) - Number(a.salary ?? 0));
  } else if (dataset === "picks") {
    const rows = await db.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id)).orderBy(asc(hostedDraftPicks.season), asc(hostedDraftPicks.round));
    records = rows.map((p: any) => ({ season: p.season, round: p.round, original_team: team(p.originalFranchiseId), current_team: team(p.currentFranchiseId), provenance: p.provenance ?? "", used: !!p.usedByDraftId, pick_id: p.id }));
  } else if (dataset === "schedule") {
    const hasRound = await columnExists(db, "hosted_matchups", "playoff_round");
    const base: any = { id: hostedMatchups.id, week: hostedMatchups.week, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, status: hostedMatchups.status, result: hostedMatchups.result };
    if (hasRound) base.playoffRound = hostedMatchups.playoffRound;
    const rows = await db.select(base).from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id)).orderBy(asc(hostedMatchups.week));
    records = rows.map((m: any) => ({ week: m.week, team_a: team(m.franchiseA), team_b: team(m.franchiseB), starts_on: day(m.startsOn), ends_on: day(m.endsOn), status: m.status, playoff_round: m.playoffRound ?? null, result: m.result ?? null, matchup_id: m.id }));
    lead = ["week", "team_a", "team_b", "starts_on", "ends_on", "status", "playoff_round"];
  } else if (dataset === "history") {
    const h = await seasonHistory(db, league);
    for (const s of h.seasons) {
      const rows: any[] = Array.isArray(s.standings) ? s.standings : (fieldAt(s.standings, "rows") ?? fieldAt(s.standings, "totals") ?? []) as any[];
      if (!rows.length) records.push({ season: s.season, rolled_at: iso(s.rolledAt), awards: s.awards ? JSON.stringify(s.awards) : null });
      for (const [i, r] of rows.entries()) records.push({ season: s.season, rank: r.rank ?? i + 1, team: r.name ?? team(r.franchiseId), ...r, rolled_at: iso(s.rolledAt) });
    }
    lead = ["season", "rank", "team"];
  }
  const { columns, rows } = tabulate(records, lead);
  return { dataset, columns, rows, records };
}

export { hostedFranchises };
