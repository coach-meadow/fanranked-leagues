/**
 * Schedule Comparison for a hosted H2H league: the matrix of what each team's record would be
 * with every other manager's schedule. The pure matrix lives in shared/hosted/scheduleCompare.ts.
 *
 * Sources, per season: the league's own final regular-season matchups (hosted_matchups), else an imported
 * Yahoo season (hosted_season_history "matchups" and "standings"), which is how a league like SCV 2600016 has
 * 2014 to 2026 behind it. Default season: the current one when it has a final week, else the most recent
 * season with data from either source.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedSeasonHistory } from "../../shared/models/hostedSeasonHistory";
import { h2hModeOf } from "../../shared/hosted/standings";
import { medianGameOn, settingsOn, zeroZeroOf } from "../../shared/hosted/scoringExtras";
import { isLowerBetter, scoringContext } from "../../shared/hosted/scoringFormats";
import { fromYahooHistory, scheduleMatrix, type CompareMode, type CompareMatchup, type WLT } from "../../shared/hosted/scheduleCompare";
import type { HostedDb } from "./core/db";
import { columnExists, tableExists } from "./schemaProbe";
import { matchupColumns, matchupScope } from "./seasonEngine";

export function compareModeOf(settings: any): CompareMode | null {
  const format = settings?.scoring?.format ?? "h2h_categories";
  if (format === "h2h_points") return "points";
  if (format === "h2h_categories") return h2hModeOf(settings) === "most_categories" ? "most_categories" : "each_category";
  return null; // roto and season points: no schedule to compare
}

/** A league that counts each category also gets the one-game-a-week reading (the Matchup Record switch). */
function matchupView(mode: CompareMode, ids: string[], matchups: CompareMatchup[], lower: (cat: string) => boolean, skipZeroZero?: (week: number) => boolean) {
  if (mode !== "each_category") return {};
  const m = scheduleMatrix(ids, matchups, "most_categories", lower, skipZeroZero);
  return { matchupCells: m.cells, matchupSummary: m.summary };
}

const regularFinals = (rows: any[]) => rows.filter((m) => m.status === "final" && !(m.playoffRound ?? null));

export async function scheduleCompare(db: HostedDb, league: any, opts: { season?: number | null } = {}) {
  const leagueMode = compareModeOf(league.settings);
  const franchises: { id: string; name: string }[] = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  const empty = { applicable: !!leagueMode, mode: leagueMode, season: null as number | null, seasons: [] as number[], source: null as "live" | "imported" | null, weeks: [] as number[], teams: franchises, cells: [] as WLT[][], summary: [] as any[], median: false, standingsCheck: null as any };
  if (!leagueMode) return empty;

  // Which seasons have something to compare: live finals by season, plus imported seasons with weekly matchups.
  const cols = await matchupColumns(db);
  const hasSeasonCol = await columnExists(db, "hosted_matchups", "season_year");
  const all: any[] = await (db as any).select(cols).from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  const current = Number(league.seasonYear);
  const liveBySeason = new Map<number, any[]>();
  for (const m of regularFinals(all)) {
    const s = hasSeasonCol ? Number(m.seasonYear ?? current) : current;
    (liveBySeason.get(s) ?? liveBySeason.set(s, []).get(s)!).push(m);
  }
  const history = (await tableExists(db, "hosted_season_history"))
    ? await (db as any).select({ season: hostedSeasonHistory.season, kind: hostedSeasonHistory.kind }).from(hostedSeasonHistory)
        .where(and(eq(hostedSeasonHistory.leagueId, league.id), eq(hostedSeasonHistory.kind, "matchups")))
    : [];
  const imported = new Set<number>(history.map((h: any) => Number(h.season)).filter((s: number) => s > 0));
  const seasons = Array.from(new Set<number>([...liveBySeason.keys(), ...imported])).sort((a, b) => b - a);
  if (seasons.length === 0) return { ...empty, season: current };
  const season = opts.season != null && seasons.includes(Number(opts.season)) ? Number(opts.season) : liveBySeason.has(current) ? current : seasons[0];

  const names = new Map(franchises.map((f) => [f.id, f.name]));
  const ctx = scoringContext(league.settings);
  const lower = (cat: string) => isLowerBetter(cat, ctx);

  if (liveBySeason.has(season)) {
    const matchups: CompareMatchup[] = liveBySeason.get(season)!.map((m) => ({ week: Number(m.week), a: m.franchiseA, b: m.franchiseB ?? null, result: m.result }));
    const ids = franchises.map((f) => f.id);
    for (const m of matchups) for (const id of [m.a, m.b]) if (id && !ids.includes(id)) ids.push(id);
    const played = new Set(matchups.flatMap((m) => [m.a, m.b]).filter(Boolean));
    const teamIds = ids.filter((id) => played.has(id));
    // Count 0-0 Results as it stood each week, so a schedule swapped in reads the way the week was scored.
    const skipWeeks = new Set(liveBySeason.get(season)!.filter((m) => zeroZeroOf(settingsOn(league.settings, String(m.endsOn))) === "skip").map((m) => Number(m.week)));
    const skipZeroZero = (week: number) => skipWeeks.has(week);
    const matrix = scheduleMatrix(teamIds, matchups, leagueMode, lower, skipZeroZero);
    return {
      ...empty, season, seasons, source: "live" as const, mode: leagueMode, weeks: matrix.weeks,
      teams: teamIds.map((id) => ({ id, name: names.get(id) ?? "Former team", manager: null as string | null })), cells: matrix.cells, summary: matrix.summary,
      ...matchupView(leagueMode, teamIds, matchups, lower, skipZeroZero),
      // The real records in Standings add a game against the league median each week; this matrix leaves it out.
      median: medianGameOn(league.settings),
    };
  }

  // An imported season.
  const rows: any[] = await (db as any).select({ kind: hostedSeasonHistory.kind, data: hostedSeasonHistory.data }).from(hostedSeasonHistory)
    .where(and(eq(hostedSeasonHistory.leagueId, league.id), eq(hostedSeasonHistory.season, season), inArray(hostedSeasonHistory.kind, ["matchups", "standings"])));
  const h = fromYahooHistory(rows.find((r) => r.kind === "matchups")?.data, rows.find((r) => r.kind === "standings")?.data);
  const matrix = scheduleMatrix(h.teams.map((t) => t.id), h.matchups, h.mode, lower);
  // The diagonal should be the imported standings exactly; report any team where it is not.
  const mismatches = h.teams.flatMap((t, i) => {
    const s = h.standings.get(t.id), c = matrix.cells[i][i];
    return s && (s.w !== c.w || s.l !== c.l || s.t !== c.t) ? [{ id: t.id, standings: s, matrix: c }] : [];
  });
  return {
    ...empty, season, seasons, source: "imported" as const, mode: h.mode, weeks: matrix.weeks,
    // A past season shows the team names from that year (2016 was Cleveland Windians, not today's name).
    teams: h.teams.map((t) => ({ id: t.id, name: t.name || names.get(t.id) || "Former team", manager: t.manager })), cells: matrix.cells, summary: matrix.summary,
    ...matchupView(h.mode, h.teams.map((t) => t.id), h.matchups, lower),
    standingsCheck: { teams: h.standings.size, mismatches },
  };
}
