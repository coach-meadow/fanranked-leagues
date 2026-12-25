/**
 * The dynasty Front Office's chart sums: the players' seven-year
 * dollars added up by age, by age group and by team, how a roster's dollars spread over its players' ages, and the few
 * league figures the views print beside them. Pure, over the page the server sent (./foDynastyTypes); a player under $0
 * adds nothing, the rule every team total counts by (./foDynasty.ts).
 */
import { tenths } from "./money";
import { ordinal } from "./ordinal";
import { foRank } from "./foShared";
import type { DfoMetric, DfoPlayer, DfoTeam, DynastyFrontOffice } from "./foDynastyTypes";

/** The ages the age charts draw: 18 and younger in the first, 38 and older in the last. */
export const CHART_AGE_MIN = 18, CHART_AGE_MAX = 38;
export const chartAges: readonly number[] = Array.from({ length: CHART_AGE_MAX - CHART_AGE_MIN + 1 }, (_, i) => CHART_AGE_MIN + i);
/** A player's column: his whole age, held to the chart's ends. */
export const chartAge = (age: number): number => Math.min(CHART_AGE_MAX, Math.max(CHART_AGE_MIN, Math.floor(age)));

export type ChartSide = "all" | "H" | "P";
/** The players a value-by-age chart draws: an age and $1 or more over the seasons, hitters or pitchers alone where asked. */
export const chartPlayers = (players: readonly DfoPlayer[], side: ChartSide): DfoPlayer[] => players.filter((p) => p.plotted && (side === "all" || p.side === side));

const counted = (v: number | null | undefined) => (v != null && v > 0 ? v : 0);
const addUp = (list: readonly DfoPlayer[]) => tenths(list.reduce((a, p) => a + counted(p.total), 0));
const richest = (list: readonly DfoPlayer[]) => [...list].sort((a, b) => (b.total ?? 0) - (a.total ?? 0) || a.name.localeCompare(b.name));

/** What a list of players counts for over the seasons, season by season, as a team's total does. */
export const countedTotal = (list: readonly DfoPlayer[]): number => tenths(list.reduce((a, p) => a + p.values.reduce((s: number, v) => s + counted(v), 0), 0));

/** Whether a player is in the part of a roster a figure counts: hitters, pitchers, 25 and Under, 30 and Over; the others count everyone. */
export const countsToward = (p: Pick<DfoPlayer, "side" | "group">, m: DfoMetric | null): boolean => (m === "hit" ? p.side === "H" : m === "pit" ? p.side === "P" : m === "u25" || m === "old" ? p.group === m : true);

export interface AgeColumn { age: number; total: number; mine: number; players: DfoPlayer[] }
/** One column an age: the league's dollars at it, one team's part of them, and its players, the most dollars first. */
export function ageColumns(players: readonly DfoPlayer[], teamId: string | null): AgeColumn[] {
  return chartAges.map((age) => {
    const at = richest(players.filter((p) => p.age != null && chartAge(p.age) === age));
    return { age, total: addUp(at), mine: addUp(at.filter((p) => p.franchiseId === teamId)), players: at };
  });
}

const LANES: readonly [string, number, number][] = [["Under 22", 0, 22], ["22 to 25", 22, 26], ["26 to 29", 26, 30], ["30 to 33", 30, 34], ["34 and Over", 34, Infinity]];
export interface AgeLane { label: string; total: number; players: DfoPlayer[] }
/** Five age groups, each with its players (the most dollars first) and what they add up to. */
export const ageLanes = (players: readonly DfoPlayer[]): AgeLane[] => LANES.map(([label, from, to]) => {
  const at = richest(players.filter((p) => p.age != null && p.age >= from && p.age < to));
  return { label, total: addUp(at), players: at };
});

export interface TeamAges { team: DfoTeam; cells: AgeColumn[] }
/** A row a team, the youngest roster first, with its dollars at each age. */
export function teamAges(teams: readonly DfoTeam[], players: readonly DfoPlayer[]): TeamAges[] {
  return [...teams].sort((a, b) => (a.age ?? Infinity) - (b.age ?? Infinity) || a.name.localeCompare(b.name))
    .map((team) => ({ team, cells: ageColumns(players.filter((p) => p.franchiseId === team.franchiseId), team.franchiseId) }));
}

/** The ages the hills run over, a quarter of a year apart. */
export const hillAges: readonly number[] = Array.from({ length: (40 - 18) * 4 + 1 }, (_, i) => 18 + i / 4);
/** How one roster's dollars in a season spread over its players' ages today: each player a small bell at his age, as tall as his dollars. */
export function ageHill(players: readonly DfoPlayer[], teamId: string, season: number): number[] {
  const mine = players.filter((p) => p.franchiseId === teamId && p.age != null && counted(p.values[season]) > 0);
  return hillAges.map((a) => mine.reduce((s, p) => s + counted(p.values[season]) * Math.exp(-((p.age! - a) ** 2) / 1.6), 0));
}

/** The league's average of its teams' ages (each weighted by value); null when no team has one. */
export function averageTeamAge(teams: readonly Pick<DfoTeam, "age">[]): number | null {
  const ages = teams.flatMap((t) => (t.age == null ? [] : [t.age]));
  return ages.length ? tenths(ages.reduce((a, n) => a + n, 0) / ages.length) : null;
}

/** Part of a whole as a whole percent: "41%"; null without a whole. */
export const partPct = (part: number, whole: number): string | null => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : null);

/** "6th of 10"; null without a rank. */
export const placeOf = (rank: number | null | undefined, teams: number): string | null => (rank == null ? null : `${ordinal(rank)} of ${teams}`);
/** Where a team's earned dollars rank in the league. */
export const earnedRank = (teams: readonly DfoTeam[], franchiseId: string): number | null => foRank(teams.map((t) => t.earned), teams.findIndex((t) => t.franchiseId === franchiseId));

export interface PlaceLine { franchiseId: string; places: (number | null)[] }
/** Each team's place season by season, from the page's own places (no two teams share one). */
export function placeLines(page: Pick<DynastyFrontOffice, "teams" | "seasons" | "charts">): PlaceLine[] {
  return page.teams.map((t) => ({ franchiseId: t.franchiseId, places: page.seasons.map((_, k) => page.charts.ranks.find((r) => r.cells[k]?.franchiseId === t.franchiseId)?.place ?? null) }));
}
