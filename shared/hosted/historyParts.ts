/**
 * League History in parts: the shapes of the version-keyed history reads (the season list, and one
 * season's summary, matchups, moves, draft and rosters), plus the pure builder of a season's summary. The server
 * (server/hosted/historyParts.ts) sends these; the client renders them. The summary is built with the same shared
 * calls the League tab's past-season cards made (buildBracket, podiumOf, pastStandingLines), so moving that work
 * to the server changes no number on screen.
 */
import { archivedPodium, podiumSubline, type ArchiveAwardsFull, type ArchivedPodium, type SeasonSource } from "./archivedSeason";
import { standingPlaces } from "./franchiseHistory";
import { bracketToJson, buildBracket, podiumOf, standingSeed, type BracketJson } from "./playoffBracket";
import { pastStandingLines } from "./seasonStandings";
import { seasonPlayedH2H, seasonShowsMatchups, seasonTabs, type SeasonTab } from "./seasonView";
import type { WeekLetter } from "./matchupOrder";
import type { TitleCount } from "./recordBook";
import type { MoveCardData, MoveFilter, MovesQuery } from "./historyMoves";
import type { PageSlice } from "../pageSlice";
import type { HistoryDraft, HistoryKind, HistoryMatchups, HistoryRosters, HistoryStandings, HistoryTransactions } from "./historyShapes";

export type HistoryPartName = "summary" | "matchups" | "draft" | "rosters";

/** One season in the League History list. */
export interface HistorySeasonRow {
  season: number;
  /** Imported detail with no archive row (as seasonHistory says today). */
  inProgress: boolean;
  /** What the season read shows (seasonHistory's `detail`). */
  detail: HistoryKind[];
  source: SeasonSource | null;
  /** Null while in progress. */
  podium: ArchivedPodium | null;
  /** The archive's standings lines (0 while in progress). */
  teams: number;
  /** The viewer's franchise's place (seasonFinishes), per request. */
  myFinish: number | null;
}

export interface SeasonsListResponse {
  /** False when the season archive is missing (as GET /history says today). */
  on: boolean;
  seasonYear: number;
  live: { season: number; state: string } | null;
  /** Newest first. */
  seasons: HistorySeasonRow[];
  titles: TitleCount[];
}

/** The League tab's League History card: the last champion and the teams with the most titles. */
export interface HistoryGlance {
  /** The newest finished season that names its champion; null when none does. */
  champion: { season: number; name: string; franchiseId: string | null; sub: string } | null;
  /** The teams tied at the most titles, in the list's order (the newest title first): two named, the rest counted.
   *  `unit` is the words after the count. Null with no titles. */
  leaders: { teams: { name: string; franchiseId: string | null }[]; more: number; titles: number; unit: string } | null;
}

/** How many title holders the glance names; the rest read as "2 more". */
const GLANCE_NAMED = 2;

/**
 * The glance from the season list (GET /history/seasons). `teamIds` are the league's current teams: a franchise id
 * outside them (a renewed league's old id, an unlinked import) reads as null, so no name links to a team that is gone.
 */
export function historyGlance(list: Pick<SeasonsListResponse, "seasons" | "titles">, teamIds: readonly string[]): HistoryGlance {
  const current = (id: string | null | undefined) => (id && teamIds.includes(id) ? id : null);
  const last = list.seasons.find((s) => !s.inProgress && s.podium?.championName);
  const champion = last?.podium?.championName
    ? { season: last.season, name: last.podium.championName, franchiseId: current(last.podium.championFranchiseId), sub: podiumSubline(last.podium) }
    : null;
  const top = Math.max(0, ...list.titles.map((t) => t.titles));
  const tied = top > 0 ? list.titles.filter((t) => t.titles === top) : [];
  const leaders = tied.length
    ? {
      teams: tied.slice(0, GLANCE_NAMED).map((t) => ({ name: t.name, franchiseId: current(t.franchiseId) })),
      more: Math.max(0, tied.length - GLANCE_NAMED),
      titles: top,
      unit: `${top === 1 ? "title" : "titles"}${tied.length > 1 ? " each" : ""}`,
    }
    : null;
  return { champion, leaders };
}

/** One finished season on the League tab's champions table. */
export interface ChampionRow {
  season: number;
  /** Null when the season names no champion. `sub`: the manager and the record the archive holds, "" for neither. */
  champion: { name: string; franchiseId: string | null; sub: string } | null;
  runnerUp: string | null;
  third: string | null;
  /** The viewer's team's place, null when it has none that season. */
  myFinish: number | null;
}

/**
 * The League tab's champions table, newest season first; a season still in progress has no row.
 * `teamIds` as in historyGlance: a champion who is no longer a team here links nowhere.
 */
export function championRows(list: Pick<SeasonsListResponse, "seasons">, teamIds: readonly string[]): ChampionRow[] {
  return list.seasons.filter((s) => !s.inProgress).map(({ season, podium: p, myFinish }) => ({
    season,
    champion: p?.championName ? { name: p.championName, franchiseId: p.championFranchiseId && teamIds.includes(p.championFranchiseId) ? p.championFranchiseId : null, sub: podiumSubline(p) } : null,
    runnerUp: p?.runnerUpName || null,
    third: p?.thirdName || null,
    myFinish,
  }));
}

/** The viewer's finishes, oldest season first, for the Your Finishes chart: null when the team has none. `last` is the
 *  worst place the chart must reach: the biggest season's last place, or a lower finish the archive names. */
export function finishSeries(list: Pick<SeasonsListResponse, "seasons">): { points: { season: number; finish: number | null }[]; last: number } | null {
  const done = list.seasons.filter((s) => !s.inProgress);
  if (!done.some((s) => s.myFinish != null)) return null;
  return {
    points: done.map((s) => ({ season: s.season, finish: s.myFinish })).sort((a, b) => a.season - b.season),
    last: Math.max(2, ...done.map((s) => Math.max(s.teams, s.myFinish ?? 0))),
  };
}

/** One team's regular-season line: its percentage, games back, moves, weeks and playoff seed. */
export interface SummaryLine { teamKey: string; pct: string; gb: string; moves: number | null; results: WeekLetter[]; seed: number | null }
export interface SummaryWeek { week: number; start: string | null; end: string | null; playoff: boolean; consolation: boolean; round: number | null }

export interface SeasonSummaryResponse {
  season: number;
  source: SeasonSource | null;
  tabs: SeasonTab[];
  has: { standings: boolean; matchups: boolean; moves: boolean; draft: boolean; rosters: boolean };
  /** Where each team finished, playoffs counted, by team key (franchiseHistory standingPlaces). Omitted with none known. */
  finalPlaces?: Record<string, number>;
  /** The season's matchups show (seasonShowsMatchups: its own stored format, else the league's). */
  h2h: boolean;
  fromArchive: HistoryKind[];
  rolledAt: string | null;
  archivePodium: ArchivedPodium | null;
  /** Rows with stats, for the Categories table and the record lines. */
  standings: HistoryStandings | null;
  /** Regular-season order (pastStandingLines). */
  lines: SummaryLine[];
  /** The league's division names in its saved order, which a past table's groups follow. Omitted with none. */
  divisionOrder?: string[];
  bracket: BracketJson | null;
  /** Team keys (podiumOf). */
  podium: { first: string | null; second: string | null; third: string | null };
  weeks: SummaryWeek[];
  /** Null when no moves are stored. */
  moveCount: number | null;
  /** The commissioner's decisions on this season, one line each. Omitted with none. */
  notes?: string[];
}
export interface SeasonMatchupsResponse { season: number; matchups: HistoryMatchups | null; fromArchive: boolean }
export interface SeasonMovesResponse { season: number; query: MovesQuery; items: MoveCardData[]; counts: Record<MoveFilter, number>; teams: { id: string; name: string }[]; page: PageSlice; stored: number }
export interface SeasonDraftResponse { season: number; draft: HistoryDraft | null }

/**
 * A past draft pick's Round cell. An auction sale has no round: a Fantrax auction's picks are stored with round 0
 *, so the cell says Auction and the price stands in the Cost column. A pick with no
 * round in a draft that was not an auction shows a dash, never "0".
 */
export function draftRoundCell(round: number | null | undefined, auction: boolean): number | string {
  const r = Number(round);
  return Number.isFinite(r) && r >= 1 ? r : auction ? "Auction" : "-";
}
export interface SeasonRostersResponse { season: number; rosters: HistoryRosters | null }

/** The parts of one season's read (archivedSeasonDetail) the summary is built from. */
export interface SeasonDetailParts {
  season: number;
  archive: { standings: unknown; awards: ArchiveAwardsFull | null; rolledAt: string | Date | null } | null;
  standings: HistoryStandings | null;
  matchups: HistoryMatchups | null;
  transactions: HistoryTransactions | null;
  /** A season played here: each team's moves (server/hosted/seasonMoves). An import's moves are in `transactions`. */
  movesByTeam?: Readonly<Record<string, number>> | null;
  fromArchive: HistoryKind[];
  /** The commissioner's top three, which outrank the bracket (shared/hosted/commishOverrides.ts). */
  podiumDecision?: Parameters<typeof podiumOf>[3];
}

const isoOf = (v: string | Date | null | undefined): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

/**
 * One season's summary: the final standings and their regular-season lines, the playoff bracket and podium, the weeks,
 * and what the season holds. `playoffTeams` is the league's playoff field (playoffTeamsOf); `leagueH2H` is the league's
 * format today (isH2HLeague), which decides the matchups only when the season stored no format of its own; `kinds` are
 * the season's stored detail kinds (draft and rosters are read on their own); `source` is seasonSource's answer;
 * `divisionOrder` is the league's saved division names, when it has them.
 */
export function buildSeasonSummary(d: SeasonDetailParts, f: { playoffTeams: number | null; leagueH2H: boolean; kinds: readonly HistoryKind[]; source: SeasonSource | null; divisionOrder?: readonly string[]; notes?: readonly string[] }): SeasonSummaryResponse {
  const rows = d.standings?.rows ?? [];
  const b = buildBracket(d.matchups, rows, f.playoffTeams, d.standings?.playoffField);
  const pod = podiumOf(b, rows, d.standings, d.podiumDecision);
  const has = {
    standings: rows.length > 0,
    matchups: (d.matchups?.weeks?.length ?? 0) > 0,
    moves: (d.transactions?.items?.length ?? 0) > 0,
    draft: f.kinds.includes("draft"),
    rosters: f.kinds.includes("rosters"),
  };
  const finalPlaces = d.archive ? standingPlaces({ standings: d.archive.standings, awards: d.archive.awards }, rows) : {};
  const h2h = seasonShowsMatchups({ past: true, leagueH2H: f.leagueH2H, pastH2H: seasonPlayedH2H(d) });
  return {
    season: d.season,
    source: f.source,
    tabs: seasonTabs({ ...has, h2h }),
    has,
    h2h,
    fromArchive: d.fromArchive,
    rolledAt: isoOf(d.archive?.rolledAt),
    archivePodium: d.archive ? archivedPodium({ standings: d.archive.standings, awards: d.archive.awards }) : null,
    standings: d.standings,
    lines: pastStandingLines(d).map((l) => ({ teamKey: l.row.teamKey, pct: l.pct, gb: l.gb, moves: l.moves, results: l.results, seed: standingSeed(l.row, b) })),
    ...(f.divisionOrder?.length ? { divisionOrder: [...f.divisionOrder] } : {}),
    ...(Object.keys(finalPlaces).length ? { finalPlaces } : {}),
    bracket: bracketToJson(b),
    podium: { first: pod.first?.teamKey ?? null, second: pod.second?.teamKey ?? null, third: pod.third?.teamKey ?? null },
    weeks: d.matchups?.weeks.map((w) => ({ week: w.week, start: w.start, end: w.end, playoff: w.playoff, consolation: w.consolation, round: w.round })) ?? [],
    moveCount: d.transactions ? d.transactions.items.length : null,
    ...(f.notes?.length ? { notes: [...f.notes] } : {}),
  };
}
