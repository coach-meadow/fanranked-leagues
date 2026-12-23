/**
 * League History's Drafts view, read: every finished draft the league ran here (hosted_drafts and its
 * selections) and every draft its imported seasons brought (hosted_season_history `draft`), as shared/hosted/draftHistory
 * shapes them. Names come from their owner (leagueDraftList), so a draft is called here what the Draft card calls it.
 *
 * Versions: the list ships no picks, so it is read on every request and its own content is its ETag. One draft's version
 * is its list row, its picks' xmins, the team names and the app day (a drafted player's club can change with no write to
 * the draft), so a repeat read is a 304 before the picks are read.
 */
import { createHash } from "crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import { compareDraftHistory, importedDraftDetail, importedDraftId, importedDraftSeason, seasonOfDraft, type DraftHistoryDetail, type DraftHistoryPick, type DraftHistoryRow } from "@shared/hosted/draftHistory";
import { franchiseForDraftPick, roomOrderOf } from "@shared/hosted/draftMath";
import { draftName } from "@shared/hosted/draftHub";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { auctionOn } from "./auctionEngine";
import { leagueDraftList } from "./draftSetup";
import { seasonDetail } from "./seasonHistoryRead";
import { playerRowsFor } from "./transactions";
import { appDateString } from "../lib/timezone";

export interface DraftHistoryLeague { id: string; seasonYear: number }
interface Team { id: string; name: string }

const rowsOf = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null);
/** A slot a keeper's extra pick used up holds no player ("forfeit:<team>:<round>", draftEngine.ts). */
const REAL_PICK = sql`${hostedDraftSelections.playerId} not like 'forfeit:%'`;

/** The drafts the league finished here. */
async function hostedRows(db: HostedDb, league: DraftHistoryLeague): Promise<DraftHistoryRow[]> {
  const done = (await leagueDraftList(db, league.id)).filter((d) => d.status === "complete");
  if (!done.length) return [];
  const ids = done.map((d) => d.id);
  const d: any = db;
  const [times, counts, rolled] = await Promise.all([
    d.select({ id: hostedDrafts.id, completedAt: hostedDrafts.completedAt, updatedAt: hostedDrafts.updatedAt }).from(hostedDrafts).where(inArray(hostedDrafts.id, ids)),
    d.select({ id: hostedDraftSelections.draftId, n: sql<number>`count(*)::int` }).from(hostedDraftSelections).where(and(inArray(hostedDraftSelections.draftId, ids), REAL_PICK)).groupBy(hostedDraftSelections.draftId),
    // Only the seasons played here: an imported season's rolled_at is the day it was imported.
    (async () => (await tableExists(db, SEASON_ARCHIVE_TABLE))
      ? rowsOf(await d.execute(sql`select season, rolled_at from hosted_season_archive where league_id = ${league.id} and coalesce(awards->>'imported', '') <> 'true'`)).map((r) => ({ season: Number(r.season), at: new Date(r.rolled_at).getTime() }))
      : [])(),
  ]);
  const timeOf = new Map<string, any>(times.map((t: any) => [t.id, t]));
  const countOf = new Map<string, number>(counts.map((c: any) => [c.id, Number(c.n)]));
  return done.flatMap((x): DraftHistoryRow[] => {
    const picks = countOf.get(x.id) ?? 0;
    const t = timeOf.get(x.id);
    const at = t?.completedAt ?? t?.updatedAt ?? null;
    if (!picks) return [];
    return [{ id: x.id, season: at ? seasonOfDraft(new Date(at).getTime(), rolled, league.seasonYear) : league.seasonYear, name: draftName(x), auction: x.format === "auction", rounds: Number(x.rounds) || 0, picks, at: iso(at) }];
  });
}

/** The drafts the imported seasons brought, without their picks. */
async function importedRows(db: HostedDb, leagueId: string): Promise<DraftHistoryRow[]> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return [];
  const r = await (db as any).execute(sql`
    select season, data->>'auction' as auction, data->>'rounds' as rounds, data->>'draftAt' as at,
      case when jsonb_typeof(data->'picks') = 'array' then jsonb_array_length(data->'picks') else 0 end as picks
    from hosted_season_history where league_id = ${leagueId} and kind = 'draft'`);
  return rowsOf(r).filter((x) => Number(x.picks) > 0).map((x) => {
    const auction = String(x.auction) === "true";
    return { id: importedDraftId(Number(x.season)), season: Number(x.season), name: auction ? "Auction Draft" : "Draft", auction, rounds: auction ? 0 : Number(x.rounds) || 0, picks: Number(x.picks), at: x.at ?? null };
  });
}

/** Every finished draft of the league, newest first. */
export async function draftHistoryRows(db: HostedDb, league: DraftHistoryLeague): Promise<DraftHistoryRow[]> {
  const [here, imported] = await Promise.all([hostedRows(db, league), importedRows(db, league.id)]);
  return [...here, ...imported].sort(compareDraftHistory);
}

/** What one draft's picks are at: their xmins, one short string. */
export async function draftPicksVersion(db: HostedDb, leagueId: string, row: DraftHistoryRow, teams: readonly Team[]): Promise<string> {
  const season = importedDraftSeason(row.id);
  const r = await (db as any).execute(season != null
    ? sql`select xmin::text as v from hosted_season_history where league_id = ${leagueId} and season = ${season} and kind = 'draft'`
    : sql`select md5(string_agg(xmin::text, ',' order by pick_no)) as v from hosted_draft_selections where draft_id = ${row.id}`);
  const names = teams.map((t) => `${t.id}:${t.name}`).sort().join(",");
  return createHash("sha1").update([JSON.stringify(row), rowsOf(r)[0]?.v ?? "", names, appDateString()].join("|")).digest("base64url");
}

/** One draft, every pick. Null when it is gone. */
export async function draftHistoryDetail(db: HostedDb, leagueId: string, row: DraftHistoryRow, teams: readonly Team[]): Promise<DraftHistoryDetail | null> {
  const season = importedDraftSeason(row.id);
  if (season != null) {
    const d = await seasonDetail(db, leagueId, season, { kinds: ["draft"] });
    return d.draft ? importedDraftDetail(row, d.draft) : null;
  }
  const d: any = db;
  const [draft] = await d.select().from(hostedDrafts).where(and(eq(hostedDrafts.id, row.id), eq(hostedDrafts.leagueId, leagueId)));
  if (!draft) return null;
  const T: any = (await auctionOn(db)) ? hostedDraftSelectionsV2 : hostedDraftSelections;
  const made: any[] = (await d.select().from(T).where(eq(T.draftId, row.id)).orderBy(asc(T.pickNo))).filter((s: any) => !String(s.playerId).startsWith("forfeit:"));
  const players = await playerRowsFor(db, made.map((s) => String(s.playerId)), { club: true });
  // The round-one order names every team in the draft; a team that only traded its way in follows.
  const order = (Array.isArray(draft.draftOrder) ? draft.draftOrder : []).map(String) as string[];
  const ids = Array.from(new Set([...order, ...made.map((s) => String(s.franchiseId))]));
  const nameOf = new Map(teams.map((t) => [t.id, t.name]));
  const indexOf = new Map(ids.map((id, i) => [id, i]));
  const board = !row.auction && order.length > 1 && new Set(order).size === order.length;
  const picks = made.map((s): DraftHistoryPick => {
    const p = players[String(s.playerId)];
    const started = board ? franchiseForDraftPick(Number(s.pickNo), draft) : String(s.franchiseId);
    return {
      overall: Number(s.pickNo), round: row.auction ? 0 : Number(s.round), slot: Number(s.slotInRound), team: indexOf.get(String(s.franchiseId)) as number,
      ...(started !== String(s.franchiseId) && indexOf.has(started) ? { from: indexOf.get(started) } : {}),
      name: p?.name ?? "Unknown Player", positions: p?.positions ?? [], club: p?.team ?? null, ...(p?.club ? { plays: p.club } : {}),
      cost: row.auction && s.bid != null ? Number(s.bid) : null, ...(s.madeBy === "keeper" ? { keeper: true } : {}),
    };
  });
  return { draft: row, teams: ids.map((id) => ({ key: id, franchiseId: id, name: nameOf.get(id) ?? "Former Team" })), order: board ? order.map((_, i) => i) : null, orderType: roomOrderOf(draft), picks };
}
