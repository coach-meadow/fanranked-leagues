/**
 * server/hosted/frankValues.ts on a site without Frank: real stats from the site's own copy of MLB's public feed
 * (server/players) and the MLB schedule, dollars and ranks from the source the host picked
 * (league-site/server/values/current.ts), next season's stats from the projections the host uploaded
 * (league-site/server/values/projections.ts), and no rest-of-season projections or boards. Each read of those answers what the original
 * does when it holds nothing, which its callers already show as a dash or leave out.
 */
import { clockNow } from "../../../server/lib/clock";
import { db } from "../../../server/db";
import { gamesBetween } from "../../../server/hosted/fun/daySchedule";
import { getActualLines, seasonWithValueLines } from "../../../server/players/actualLines";
import { etDate, shiftIsoDay } from "../../../shared/hosted/etTime";
import { currentValues, valueSeason, type CurrentValues } from "../values/current";
import { projectedLines } from "../values/projections";
import type { StatLine } from "./frankPricing";

interface ValueLines { hitters: StatLine[]; pitchers: StatLine[] }
const noLines = (): ValueLines => ({ hitters: [], pitchers: [] });

export { getRangeValueLines, rangeSampleGate, seasonWithValueLines, VALUE_GATE } from "../../../server/players/actualLines";
export { statRanks as ranksWithoutDollars } from "../../../server/players/lastSeasonOrder";
export { getLastSeasonsLedger, LAST_SEASONS_COUNT } from "../../../server/players/lastSeasons";

/** What players have really done, by season or rolling window, or what the host's projections say of next season. */
export const getValueLines = async (season: number, basis: string, window = "season"): Promise<ValueLines> =>
  basis === "ros" ? noLines() : basis === "preseason" ? (await projectedLines(season)) ?? noLines() : getActualLines(season, basis, window);

type Dollars = CurrentValues["players"][number] & { dollars: number };
/** The players with a dollar value, most first. A source may only rank, and then the site has no dollars to show. */
async function dollarsIn(leagueId: string | null): Promise<{ season: number; players: Dollars[] } | null> {
  const values = await currentValues(leagueId);
  const players = (values?.players ?? []).filter((p): p is Dollars => p.dollars != null).sort((a, b) => b.dollars - a.dollars);
  return values && players.length ? { season: values.season, players } : null;
}

export interface GivenLeagueValues { season: number; players: { playerId: string; dollars: number; kind: "H" | "P" }[] }
/** The league's own dollars, which every screen priced in league settings shows. */
export const givenLeagueValues = async (league: { id: string }): Promise<GivenLeagueValues | null> => {
  const values = await dollarsIn(league.id);
  return values && { season: values.season, players: values.players.map(({ playerId, dollars, kind }) => ({ playerId, dollars, kind })) };
};

/** With dollars or projections, a next-season set, which turns the "$" column and the projected line on. Without, the current season's, which has no lines. */
export const getLeagueProjectionSet = async (): Promise<{ kind: "ros" | "preseason"; season: number; modelVersion: string }> => {
  const season = (await dollarsIn(null))?.season ?? ((await projectedLines(valueSeason())) ? valueSeason() : null);
  return season !== null ? { kind: "preseason", season, modelVersion: "given" } : { kind: "ros", season: Number(etDate(clockNow()).slice(0, 4)), modelVersion: "none" };
};
export const preseasonReady = async (season: number): Promise<boolean> => (await projectedLines(season)) !== null;

export interface SevenYearSeasonRow {
  season: number;
  yearsOut: number;
  dollars: number | null;
  dollarsRaw?: number;
  p25: number | null;
  p75: number | null;
  rank: number | null;
  pActive?: number | null;
}
export interface SevenYearLineRow extends SevenYearSeasonRow { playerType: "hitter" | "pitcher"; stats: Record<string, number> }
/** The model version stored rows are looked up by; no row carries this one. */
export const SEVEN_YEAR_LIVE_VERSION = "none";
export const loadSevenYearLines = async (_db?: unknown): Promise<Map<string, SevenYearLineRow[]>> => new Map();
/** One season of the seven, in the standard league: the callers move it to a league's settings (server/hosted/leagueFrank.ts). */
export const loadSevenYearSeasons = async (ids: readonly string[], _db?: unknown): Promise<Map<string, SevenYearSeasonRow[]>> => {
  const values = await dollarsIn(null);
  const want = new Set(ids);
  return new Map((values?.players ?? []).flatMap((p, i) =>
    want.has(p.playerId) ? [[p.playerId, [{ season: values!.season, yearsOut: 1, dollars: p.dollars, p25: null, p75: null, rank: i + 1, pActive: null }]] as const] : []));
};
export const loadSevenYearSeasonDollarPairs = async (season: number, _db?: unknown): Promise<[string, number][]> => {
  const values = await dollarsIn(null);
  return values?.season === season ? values.players.map((p) => [p.playerId, p.dollars]) : [];
};

/**
 * The draft room's Stats menu: a season's real lines or next season's projected ones, with no dollars on them. Asked for
 * projections it does not have it answers no season, which is how the draft room knows there are none.
 */
export async function computePublicPlayerValues(input?: { basis?: unknown; config?: unknown } | null) {
  const basis = input?.basis ?? "actuals";
  if (basis !== "actuals") {
    const season = valueSeason(), lines = await projectedLines(season);
    return lines ? { season, basis: "preseason", ...lines } : noLines();
  }
  const { season, lines } = await seasonWithValueLines(Number(etDate(clockNow()).slice(0, 4)));
  const rows = (side: StatLine[]) => side.map((l) => ({ playerId: l.playerId, name: l.name, team: l.team, positions: l.positions, games: l.stats.games ?? null, statsYtd: l.stats }));
  return { season, basis, hitters: rows(lines.hitters), pitchers: rows(lines.pitchers) };
}

export interface ProbableGame {
  date: string; gamePk: number; venueId: number | null; venueName: string | null;
  homeTeamId: number; awayTeamId: number;
  homeProbable: number | null; awayProbable: number | null;
}
/** The site's own copy of the schedule (hosted_day_schedule): an empty answer would show every player as off all week. */
export async function fetchProbableGames(fromIso: string, days: number, scope: { postseason?: boolean } = {}): Promise<ProbableGame[]> {
  const games = await gamesBetween(db, fromIso, shiftIsoDay(fromIso, days - 1));
  return games.filter((g) => scope.postseason || g.gameType === "R").map((g) => ({
    date: g.gameDate, gamePk: g.gamePk, venueId: null, venueName: null, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId,
    homeProbable: g.homeProbableMlbam, awayProbable: g.awayProbableMlbam,
  }));
}
/** No board of graded starts or games here. */
export const getStreamerBoardForDate = async (_date: string, _scope?: { postseason?: boolean }): Promise<any[]> => [];
export const getHitterBoard = async (days = 7, _scope?: { postseason?: boolean }) => ({ games: [] as any[], week: [] as any[], days, generatedAt: new Date().toISOString() });
/** Read only to spread a rest-of-season projection over a club's games. */
export const loadTeamWeeks = async (_season: number, _from: string) => new Map<number, { weekStart: string; weekEnd: string; games: { date: string; venueId: number | null; home: boolean; oppTeamId: number | null }[] }[]>();

/** Null is how the Team tab's Board view knows there is no staff board: those cells read as a dash. */
export const getStaffDynastyEntries = async (): Promise<{ playerId: string; rank: number; delta30d: number | null }[] | null> => null;
/** The host's source stands where FanRanked's staff board does: trades and the prospect list follow its ranks. */
export const getStaffDynastyRankMap = async (): Promise<Map<string, number>> =>
  new Map((await currentValues())?.players.map((p) => [p.playerId, p.rank]));
