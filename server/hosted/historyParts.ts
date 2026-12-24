/**
 * League History in parts: the season list and one season's summary, matchups, moves, draft and rosters,
 * and the teams list and one team's Franchise Card, each keyed by a version a cheap probe reads from the rows themselves (Postgres `xmin`), so a repeat read answers 304
 * before anything is built, and a build is shared by every viewer of the same version.
 *
 * Why its own module and not rollover.ts: rollover owns what an archived season is (seasonHistory,
 * archivedSeasonDetail, seasonSummaries); how those reads are versioned and cached for HTTP (probe SQL, cache
 * lifetimes, ETags) is a separate concern that would pull server/cache and precompressedJson into the rollover engine.
 *
 * Invalidation is never explicit. Every cache key carries a version derived from the rows, so any write that matters
 * moves it (an import upsert, an archive write or awards backfill, a final matchup stamped or edited, a franchise
 * rename, a playoff field or scoring format change, a state or season change) and old entries age out by LRU and TTL. None of the caches
 * listens to the league write bump: a lineup write must not drop history. Rows the reads never use (trade pricing,
 * team log, Fantrax bundles) are not probed, so they move nothing.
 *
 * Plain values only: the route sends what this returns.
 */
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import { createBoundedCache, type TtlLruCache } from "../cache";
import { versionEtag, type EncodedJson } from "../lib/precompressedJson";
import { noteCache } from "../lib/serverTiming";
import { tableExists } from "./schemaProbe";
import { matchupColumns } from "./seasonEngine";
import { archivedSeasonDetail, seasonSummaries, type SeasonsListBase } from "./rollover";
import { seasonDetail } from "./seasonHistoryRead";
import { franchiseHistoryInput } from "./franchiseHistory";
import { draftHistoryDetail, draftHistoryRows, draftPicksVersion } from "./draftHistory";
import type { DraftHistoryDetail, DraftHistoryList } from "@shared/hosted/draftHistory";
import type { HostedDb } from "./core/db";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import { HISTORY_KINDS, type HistoryKind } from "@shared/hosted/historyShapes";
import { seasonSource } from "@shared/hosted/archivedSeason";
import { historyEditsKey } from "@shared/hosted/historyEdits";
import { commishOverridesKey, seasonDecisionNotes } from "@shared/hosted/commishOverrides";
import { cardKeyOf, franchiseCard, franchiseHistoryOf, teamsList, type FranchiseCardResponse, type FranchiseHistory, type TeamsListResponse } from "@shared/hosted/franchiseHistory";
import { pairRecords } from "@shared/hosted/recordBook";
import type { WLT } from "@shared/hosted/scheduleCompare";
import { playoffTeamsOf } from "@shared/hosted/playoffBracket";
import { resolveDivisions } from "@shared/hosted/standings";
import { isH2HLeague } from "@shared/hosted/scoringFormats";
import { movesPage, movesQueryString, toMoveCard, type MoveCardData, type MovesQuery } from "@shared/hosted/historyMoves";
import {
  buildSeasonSummary,
  type HistoryPartName,
  type SeasonDraftResponse,
  type SeasonMatchupsResponse,
  type SeasonMovesResponse,
  type SeasonRostersResponse,
  type SeasonsListResponse,
  type SeasonSummaryResponse,
} from "@shared/hosted/historyParts";

/** Bump when any part's shape or rules change: every ETag moves with it. */
export const HISTORY_PARTS_VERSION = 5;
export const HISTORY_TTL_MS = 30 * 60_000;
const MB = 1024 * 1024;

export interface HistoryViewer {
  league: { id: string; seasonYear: number; state: string; settings: unknown };
  /** The league's franchises; userId names each one's manager on the Teams view (managerNames). */
  franchises: readonly { id: string; name: string; userId?: string | null }[];
  viewerFranchiseId: string | null;
}

/** A part after its probe: whether it exists (a part that does not answers 404 with `missing`, "Season not found" when
 *  unset), its ETag, the body cache it is kept in, and the build to run only when that cache holds no body for the ETag. */
export interface VersionedPart { exists: boolean; missing?: string; etag: string; cache: TtlLruCache<EncodedJson>; build: () => Promise<unknown> }

/** One season's summary, matchups and move cards: everything but the draft and rosters, from one season read. */
interface SeasonCore { summary: SeasonSummaryResponse; matchups: SeasonMatchupsResponse; cards: MoveCardData[]; bytes: number }

const coreCache = createBoundedCache<SeasonCore>({ name: "history-season-core", maxEntries: 32, maxBytes: 24 * MB, sizeOf: (c) => c.bytes });
/** The Teams view's core: the franchise history every team's card reads, and the list built from it. */
interface TeamsCore { history: FranchiseHistory; list: TeamsListResponse; bytes: number }
const teamsCache = createBoundedCache<TeamsCore>({ name: "history-teams-core", maxEntries: 200, maxBytes: 16 * MB, sizeOf: (c) => c.bytes });
const listCache = createBoundedCache<SeasonsListBase>({ name: "history-seasons-list", maxEntries: 400, maxBytes: 4 * MB, sizeOf: (b) => b.bytes });
/** Encoded bodies by ETag, for sendVersionedJson. Compressed variants ride along, so a body counts at 1.4x. */
const bodySize = (e: EncodedJson) => Math.ceil(e.body.length * 1.4);
export const historyBodyCache = createBoundedCache<EncodedJson>({ name: "history-part-bodies", maxEntries: 600, maxBytes: 24 * MB, sizeOf: bodySize });
/** Moves pages' bodies, kept apart: every moves query (any team string, any page up to 10000) has its own ETag, so a
 *  run of junk queries cycles only this small cache and never pushes the summaries, matchups and lists out of the
 *  shared one. A page is cheap to build again from the cached core. */
export const historyMovesBodyCache = createBoundedCache<EncodedJson>({ name: "history-moves-bodies", maxEntries: 150, maxBytes: 6 * MB, sizeOf: bodySize });

const stats = { coreBuilds: 0, listBuilds: 0, detailBuilds: 0, teamsBuilds: 0 };

/** Test hook: how many core, list, season-detail and Teams core reads have run. */
export function historyPartsStats(): { coreBuilds: number; listBuilds: number; detailBuilds: number; teamsBuilds: number } {
  return { ...stats };
}

/** Test hook: forget every cached part and zero the counters. */
export function resetHistoryParts(): void {
  coreCache.clear();
  listCache.clear();
  teamsCache.clear();
  historyBodyCache.clear();
  historyMovesBodyCache.clear();
  stats.coreBuilds = 0;
  stats.listBuilds = 0;
  stats.detailBuilds = 0;
  stats.teamsBuilds = 0;
}

const sha1 = (s: string) => createHash("sha1").update(s).digest("base64url");
/** The franchises' ids, names and managers' user ids: a rename moves the versions that name teams, and a claimed or
 *  changed seat moves the Teams view, whose rows are named by manager. */
const franchisesKey = (franchises: HistoryViewer["franchises"]) => franchises.map((f) => `${f.id}:${f.name}:${f.userId ?? ""}`).sort().join(",");
/** The commissioner's history corrections (aliases, manager edits, left-out seasons) as one string: the identity rule
 *  and the season lists read them, so a saved correction moves every version that counts past teams. */
const editsKey = (settings: unknown) => `${historyEditsKey(settings)}|${commishOverridesKey(settings)}`;
const historyKinds = () => sql.join(HISTORY_KINDS.map((k) => sql`${k}`), sql`, `);

/** Which of the probed tables and columns this database has (each cached per process by the schema probe). */
async function probeTargets(db: HostedDb) {
  const [history, archive, cols] = await Promise.all([tableExists(db, SEASON_HISTORY_TABLE), tableExists(db, SEASON_ARCHIVE_TABLE), matchupColumns(db)]);
  return { history, archive, finals: !!cols.seasonYear };
}

interface SeasonProbe { exists: boolean; kinds: HistoryKind[]; historySource: string | null; version: string }

/**
 * One season's version from one query: its detail rows (kind, source and xmin), its archive row's xmin, and the count
 * and xmins of its final matchups. Finals alone never make a season exist, as in archivedSeasonDetail.
 */
async function probeSeason(db: HostedDb, v: HistoryViewer, season: number): Promise<SeasonProbe> {
  const t = await probeTargets(db);
  const id = v.league.id;
  const h = t.history
    ? sql`(select coalesce(string_agg(kind || ':' || source || ':' || xmin::text, ',' order by kind), '') from hosted_season_history where league_id = ${id} and season = ${season} and kind in (${historyKinds()}))`
    : sql`null`;
  const a = t.archive ? sql`(select xmin::text from hosted_season_archive where league_id = ${id} and season = ${season})` : sql`null`;
  const f = t.finals
    ? sql`(select count(*)::text || ':' || coalesce(md5(string_agg(xmin::text, ',' order by id)), '') from hosted_matchups where league_id = ${id} and season_year = ${season} and status = 'final')`
    : sql`null`;
  const res: any = await (db as any).execute(sql`select ${h} as h, ${a} as a, ${f} as f`);
  const row = res.rows[0] ?? {};
  const hs = row.h == null ? "" : String(row.h);
  const as = row.a == null ? null : String(row.a);
  const fs = row.f == null ? null : String(row.f);
  // Each entry is kind:source:xmin; kinds and sources are fixed identifiers ("yahoo", "fantrax").
  const entries = hs ? hs.split(",").map((e) => e.split(":")) : [];
  // The league's playoff field and format feed the summary (the bracket, and the matchups of a season that stored no
  // format of its own), so a change to either moves the version.
  const version = sha1([hs, as ?? "", fs ?? "", franchisesKey(v.franchises), playoffTeamsOf(v.league.settings) ?? "", isH2HLeague(v.league.settings), commishOverridesKey(v.league.settings)].join("|"));
  return { exists: hs !== "" || as != null, kinds: entries.map((e) => e[0] as HistoryKind), historySource: entries[0]?.[1] ?? null, version };
}

/** The season list's version: every season's detail rows and archive row, the seasons with finals, the current
 *  franchises, the league's season and state (which decide the live row), and its history aliases (places and titles). */
async function listVersion(db: HostedDb, v: HistoryViewer): Promise<string> {
  const t = await probeTargets(db);
  const id = v.league.id;
  const h = t.history
    ? sql`(select coalesce(string_agg(season::text || ':' || kind || ':' || source || ':' || xmin::text, ',' order by season, kind), '') from hosted_season_history where league_id = ${id} and kind in (${historyKinds()}))`
    : sql`null`;
  const a = t.archive ? sql`(select coalesce(string_agg(season::text || ':' || xmin::text, ',' order by season), '') from hosted_season_archive where league_id = ${id})` : sql`null`;
  const f = t.finals
    ? sql`(select coalesce(string_agg(distinct season_year::text, ',' order by season_year::text), '') from hosted_matchups where league_id = ${id} and status = 'final' and season_year is not null)`
    : sql`null`;
  const res: any = await (db as any).execute(sql`select ${h} as h, ${a} as a, ${f} as f`);
  const row = res.rows[0] ?? {};
  return sha1([row.h ?? "", row.a ?? "", row.f ?? "", franchisesKey(v.franchises), v.league.seasonYear, v.league.state, editsKey(v.league.settings)].join("|"));
}

/**
 * The Teams view's version from one query: every archive row's season and xmin; every detail row's season, kind and
 * source (a season's detail kinds decide whether it opens in the Season Viewer, and the first source names it), with
 * the xmin of the standings and matchups rows, the only ones whose data the view reads; and the count and xmins of the
 * finals of completed seasons (season_year before the league's). It adds the current franchises, the league's playoff field (bracketEntrants' cap), the league's season (the
 * finals filter, and importedFinals skips it) and the cleaned aliases. A final of the season under way, scored or
 * re-scored, moves nothing: the view counts completed seasons only.
 */
async function teamsVersion(db: HostedDb, v: HistoryViewer): Promise<string> {
  const t = await probeTargets(db);
  const id = v.league.id;
  const season = Number(v.league.seasonYear);
  const h = t.history
    ? sql`(select coalesce(string_agg(season::text || ':' || kind || ':' || source || case when kind in ('standings', 'matchups') then ':' || xmin::text else '' end, ',' order by season, kind), '') from hosted_season_history where league_id = ${id} and kind in (${historyKinds()}))`
    : sql`null`;
  const a = t.archive ? sql`(select coalesce(string_agg(season::text || ':' || xmin::text, ',' order by season), '') from hosted_season_archive where league_id = ${id})` : sql`null`;
  const f = t.finals
    ? sql`(select count(*)::text || ':' || coalesce(md5(string_agg(xmin::text, ',' order by id)), '') from hosted_matchups where league_id = ${id} and season_year < ${season} and status = 'final')`
    : sql`null`;
  const res: any = await (db as any).execute(sql`select ${h} as h, ${a} as a, ${f} as f`);
  const row = res.rows[0] ?? {};
  return sha1([row.h ?? "", row.a ?? "", row.f ?? "", franchisesKey(v.franchises), playoffTeamsOf(v.league.settings) ?? "", season, editsKey(v.league.settings)].join("|"));
}

/** The Teams view's history and list, built once per version from the franchise history's four reads. */
function teamsCore(db: HostedDb, v: HistoryViewer, version: string): Promise<TeamsCore> {
  return teamsCache.getOrCompute(`${v.league.id}:${version}`, HISTORY_TTL_MS, async () => {
    noteCache("miss history-teams");
    stats.teamsBuilds++;
    const input = await franchiseHistoryInput(db, v.league, v.franchises);
    const history = franchiseHistoryOf(input);
    const list = teamsList(history, input.on);
    // Plain arrays and records with slim results, so the JSON length is the real size.
    return { history, list, bytes: JSON.stringify(history).length + JSON.stringify(list).length };
  });
}

/** The deploy is part of every ETag, so a release that changes a builder never serves an old body. */
function partEtag(leagueId: string, part: string, season: number | null, query: string, version: string, viewerKey: string): string {
  return versionEtag([HISTORY_PARTS_VERSION, process.env.RAILWAY_GIT_COMMIT_SHA ?? "", leagueId, part, season ?? "", query, version, viewerKey]);
}

/** The season's summary, matchups and move cards, built once per version from one season read. */
function seasonCore(db: HostedDb, v: HistoryViewer, season: number, p: SeasonProbe): Promise<SeasonCore> {
  return coreCache.getOrCompute(`${v.league.id}:${season}:${p.version}`, HISTORY_TTL_MS, async () => {
    noteCache("miss history-core");
    stats.coreBuilds++;
    stats.detailBuilds++;
    const d = await archivedSeasonDetail(db, v.league.id, season, { kinds: ["standings", "matchups", "transactions"], settings: v.league.settings });
    const summary = buildSeasonSummary(
      { season, archive: d.archive ?? null, standings: d.standings, matchups: d.matchups, transactions: d.transactions, movesByTeam: d.movesByTeam, fromArchive: d.fromArchive, podiumDecision: d.podiumDecision },
      { playoffTeams: playoffTeamsOf(v.league.settings), leagueH2H: isH2HLeague(v.league.settings), kinds: p.kinds, source: seasonSource(d.archive ?? null, p.historySource), divisionOrder: resolveDivisions(v.league.settings)?.names, notes: seasonDecisionNotes(v.league.settings, season, (id) => v.franchises.find((f) => f.id === id)?.name) },
    );
    const matchups: SeasonMatchupsResponse = { season, matchups: d.matchups ?? null, fromArchive: d.fromArchive.includes("matchups") };
    const cards = (d.transactions?.items ?? []).map((m: any) => toMoveCard(m, season));
    const bytes = JSON.stringify(summary).length + JSON.stringify(matchups).length + JSON.stringify(cards).length;
    return { summary, matchups, cards, bytes };
  });
}

/** The League History list for this viewer: the shared list with the viewer's own place in each season. */
export async function seasonsListPart(db: HostedDb, v: HistoryViewer): Promise<VersionedPart> {
  const version = await listVersion(db, v);
  const mine = v.viewerFranchiseId;
  return {
    exists: true,
    etag: partEtag(v.league.id, "seasons", null, "", version, mine ?? ""),
    cache: historyBodyCache,
    build: async (): Promise<SeasonsListResponse> => {
      const base = await listCache.getOrCompute(`${v.league.id}:${version}`, HISTORY_TTL_MS, () => {
        stats.listBuilds++;
        return seasonSummaries(db, v.league, v.franchises);
      });
      return {
        on: base.on,
        seasonYear: base.seasonYear,
        live: base.live,
        seasons: base.seasons.map(({ finishes, ...s }) => ({ ...s, myFinish: mine ? finishes[mine] ?? null : null })),
        titles: base.titles,
      };
    },
  };
}

/** One part of one season. The summary and matchups come from the season's core; the draft and rosters are read alone. */
export async function seasonPart(db: HostedDb, v: HistoryViewer, season: number, part: HistoryPartName): Promise<VersionedPart> {
  const p = await probeSeason(db, v, season);
  return {
    exists: p.exists,
    etag: partEtag(v.league.id, part, season, "", p.version, ""),
    cache: historyBodyCache,
    build: async (): Promise<SeasonSummaryResponse | SeasonMatchupsResponse | SeasonDraftResponse | SeasonRostersResponse> => {
      if (part === "summary") return (await seasonCore(db, v, season, p)).summary;
      if (part === "matchups") return (await seasonCore(db, v, season, p)).matchups;
      stats.detailBuilds++;
      const d = await seasonDetail(db, v.league.id, season, { kinds: [part] });
      return part === "draft" ? { season, draft: d.draft ?? null } : { season, rosters: d.rosters ?? null };
    },
  };
}

/** One page of a season's moves, filtered by tab and team (movesPage over the core's cards). */
export async function seasonMovesPart(db: HostedDb, v: HistoryViewer, season: number, q: MovesQuery): Promise<VersionedPart> {
  const p = await probeSeason(db, v, season);
  return {
    exists: p.exists,
    etag: partEtag(v.league.id, "moves", season, movesQueryString(q), p.version, ""),
    cache: historyMovesBodyCache,
    build: async (): Promise<SeasonMovesResponse> => ({ season, query: q, ...movesPage((await seasonCore(db, v, season, p)).cards, q) }),
  };
}

/** All-Time Standings: every current franchise and every team that left, with the coverage. The ETag names no viewer:
 *  the client marks and pins the viewer's row. */
export async function teamsListPart(db: HostedDb, v: HistoryViewer): Promise<VersionedPart> {
  const version = await teamsVersion(db, v);
  return {
    exists: true,
    etag: partEtag(v.league.id, "teams", null, "", version, ""),
    cache: historyBodyCache,
    build: async (): Promise<TeamsListResponse> => (await teamsCore(db, v, version)).list,
  };
}

/** One team's Franchise Card. The core is read before the ETag check, since only the core knows which keys exist (on
 *  a warm process, a map lookup); a key no team has is "Team not found" and caches no body. */
export async function teamCardPart(db: HostedDb, v: HistoryViewer, key: string): Promise<VersionedPart> {
  const version = await teamsVersion(db, v);
  const core = await teamsCore(db, v, version);
  return {
    exists: cardKeyOf(core.history, key) != null,
    missing: "Team not found",
    etag: partEtag(v.league.id, "team", null, key, version, ""),
    cache: historyBodyCache,
    build: async (): Promise<FranchiseCardResponse | null> => franchiseCard(core.history, key),
  };
}

/** The Drafts view's list: every finished draft, newest first. It ships no picks, so its content is its version. */
export async function draftListPart(db: HostedDb, v: HistoryViewer): Promise<VersionedPart> {
  const drafts = await draftHistoryRows(db, v.league);
  return {
    exists: true,
    etag: partEtag(v.league.id, "drafts", null, "", sha1(JSON.stringify(drafts)), ""),
    cache: historyBodyCache,
    build: async (): Promise<DraftHistoryList> => ({ drafts }),
  };
}

/** One draft's teams and picks. A draft of another league, or one that has not finished, is "Draft not found". */
export async function draftDetailPart(db: HostedDb, v: HistoryViewer, id: string): Promise<VersionedPart> {
  const row = (await draftHistoryRows(db, v.league)).find((d) => d.id === id);
  return {
    exists: row != null,
    missing: "Draft not found",
    etag: partEtag(v.league.id, "draft-detail", null, id, row ? await draftPicksVersion(db, v.league.id, row, v.franchises) : "", ""),
    cache: historyBodyCache,
    build: async (): Promise<DraftHistoryDetail | null> => (row ? draftHistoryDetail(db, v.league.id, row, v.franchises) : null),
  };
}

/** Two current franchises' record over every completed season, from a's side: the Franchise Card's Head to Head row
 *  for the pair, read from the same Teams core (one probe on a warm process); null when they never met. The Teams view
 *  keys a current franchise's manager by the franchise id, so neither side needs mapping, and the record counts the
 *  games of the two managers who run them today (a team's games under an earlier manager are that manager's). */
export async function pastPairRecord(db: HostedDb, v: HistoryViewer, a: string, b: string): Promise<WLT | null> {
  const core = await teamsCore(db, v, await teamsVersion(db, v));
  return pairRecords(core.history.finals, a, null, () => "").find((r) => r.opp === b)?.all ?? null;
}
