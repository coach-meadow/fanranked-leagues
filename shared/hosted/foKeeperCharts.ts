/**
 * The keeper Front Office's chart sums: what a player is projected to earn less what he earned, a
 * team's seasons on one dollar line, its place in the league, and the keepers too small to draw one by one. Pure, over
 * the page the server sent (./foKeeperTypes); the dynasty page's are ./foDynastyCharts.ts.
 */
import { placeOf } from "./foDynastyCharts";
import type { KfoPlayer, KfoTeam } from "./foKeeperTypes";
import { foRank } from "./foShared";

/** Next season's Frank $. */
export const v0 = (p: KfoPlayer): number | null => p.seasons[0]?.value ?? null;
/** A figure a bar or a dot can stand at: nothing sits under zero. */
export const over0 = (n: number | null | undefined): number => Math.max(0, n ?? 0);

/** What he is projected to earn next season less what he earned last season. */
export const changeOf = (p: KfoPlayer): number | null => { const v = v0(p); return v == null || p.earned == null ? null : v - p.earned; };

/** Next season's Frank $ of these keepers, a player under $0 adding nothing. */
export const keptTotal = (players: readonly KfoPlayer[]): number => players.reduce((n, p) => n + over0(v0(p)), 0);

/** "3rd of 12": a team among the league's by one figure. `team` is its row as it stands, a what-if's answer included. */
export function teamPlace(teams: readonly KfoTeam[], team: KfoTeam, get: (t: KfoTeam) => number | null | undefined): string | null {
  const row = teams.map((t) => (t.franchiseId === team.franchiseId ? team : t));
  return placeOf(foRank(row.map(get), row.indexOf(team)), teams.length);
}

export type RunwayBy = "value" | "cost";
export interface RunwayRow { team: KfoTeam; at: { season: number; v: number }[]; lo: number; hi: number; /** The last season less the first. */ change: number }

/** Each team's seasons on one dollar line, the most in the first season on top. */
export function runwayRows(teams: readonly KfoTeam[], by: RunwayBy): RunwayRow[] {
  return teams.map((team) => {
    const at = team.books.map((b) => ({ season: b.season, v: over0(by === "value" ? b.value : b.cost) }));
    const vs = at.map((a) => a.v);
    return { team, at, lo: Math.min(...vs), hi: Math.max(...vs), change: vs[vs.length - 1] - vs[0] };
  }).sort((a, b) => (b.at[0]?.v ?? 0) - (a.at[0]?.v ?? 0));
}
