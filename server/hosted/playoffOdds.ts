/**
 * Playoff odds for a league: the season so far from the
 * standings, the regular-season matchups still to play, each team's strength
 * from its record blended with the power rating when one exists, simulated
 * a few thousand times. Cached ten minutes per league; a failed power lookup
 * falls back to the record alone.
 */
import { and, eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { lastFinalWeek, perMatchupOf, pointsPerWeekOf, simulateSeedOdds, simsFor, strengthOf, type OddsTeam } from "@shared/hosted/playoffOdds";
import { resolveDivisions, seedOrder, opponentsPerPeriodOf, h2hModeOf } from "@shared/hosted/standings";
import { medianGameOn, medianModeOf } from "@shared/hosted/scoringExtras";
import type { HostedDb } from "./core/db";
import { h2hSeedingTable, matchupColumns, matchupScope } from "./seasonEngine";
import { leaguePower } from "./powerRankings";
import { onLeagueBump } from "./leagueReadCache";

export interface PlayoffOddsResult { spots: number; remaining: number; perMatchup: number; basis: string;
  /** The last regular-season week played to the end; null before one is. */ afterWeek: number | null;
  odds: { franchiseId: string; name: string; odds: number; /** The chance of each playoff seed, the 1st first, from the same simulated seasons. */ seeds: number[] }[] }

const cache = new Map<string, { at: number; value: PlayoffOddsResult }>();
const TTL_MS = 10 * 60_000;
/** Forget a league's cached odds (a retroactive roster move re-scored its weeks). */
export function resetPlayoffOddsCache(leagueId?: string) { if (leagueId) cache.delete(leagueId); else cache.clear(); }
// Speed pass: a write to the league (a finalized week, a trade) drops its odds too.
onLeagueBump((leagueId) => resetPlayoffOddsCache(leagueId ?? undefined));

export async function playoffOdds(db: HostedDb, league: any, nowMs = clockNow()): Promise<PlayoffOddsResult> {
  const hit = cache.get(league.id);
  if (hit && nowMs - hit.at < TTL_MS) return hit.value;
  const spots = Number(league.settings?.playoffs?.teams ?? 0);
  // Speed pass: the four reads share nothing, so they run together.
  const [nameRows, table, all, p] = await Promise.all([
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)),
    // SC12: the ranked rows with what the seeding reads, so every simulated finish ranks as the bracket will.
    h2hSeedingTable(db, league.id).catch(() => null),
    (async () => (db as any).select(await matchupColumns(db)).from(hostedMatchups).where(and(await matchupScope(db, league))))(),
    (leaguePower(db, league) as Promise<any>).catch(() => null),
  ]);
  const names = new Map<string, string>(nameRows.map((r: any) => [String(r.id), String(r.name)]));
  const rows: any[] = table?.rows ?? [];
  const remaining = (all as any[]).filter((m) => m.status !== "final" && m.franchiseB && !m.playoffRound).map((m) => ({ a: String(m.franchiseA), b: String(m.franchiseB), week: Number(m.week) }));
  // Power rating, 0..1 across the league, when the model has one for every team.
  let power: Map<string, number> | null = null;
  let basis = "the record so far";
  try {
    const list: any[] = p?.teams ?? [];
    const val = (t: any) => Number(t.power ?? t.score ?? t.rating ?? NaN);
    if (list.length && list.every((t) => Number.isFinite(val(t)))) {
      // The power rating is roster value, not weekly form, so it only nudges: the top team reads 0.6, the bottom 0.4.
      const vs = list.map(val); const lo = Math.min(...vs), hi = Math.max(...vs);
      power = new Map(list.map((t) => [String(t.franchiseId ?? t.id), hi > lo ? 0.4 + 0.2 * ((val(t) - lo) / (hi - lo)) : 0.5]));
      basis = "the record so far and the power rating";
    }
  } catch { /* the record alone */ }
  const teams: OddsTeam[] = rows.map((r: any) => ({ franchiseId: r.franchiseId, w: Number(r.w ?? 0), l: Number(r.l ?? 0), t: Number(r.t ?? 0), pointsFor: Number(r.pointsFor ?? 0), strength: strengthOf(Number(r.w ?? 0), Number(r.l ?? 0), Number(r.t ?? 0), power?.get(r.franchiseId) ?? null) }));
  // Wins a matchup hands out: the categories a week splits (18 in this league), or 1 in a points league, read from the
  // matchups themselves: the records also hold the median games and the commissioner's adjustments.
  const finals = (all as any[]).filter((m) => m.status === "final" && m.franchiseB && !m.playoffRound && !m.result?.notCounted);
  const perMatchup = perMatchupOf(finals, h2hModeOf(league.settings));
  // What the standings add for each week still to play beyond its games: a points league's Points For in points (each
  // team's weekly average so far), and the league median game.
  const format = String(league.settings?.scoring?.format ?? "h2h_categories");
  const weeksPlayed = new Map<string, number>();
  for (const key of new Set(finals.flatMap((m: any) => [`${m.franchiseA}|${m.week}`, `${m.franchiseB}|${m.week}`]))) { const id = key.split("|")[0]; weeksPlayed.set(id, (weeksPlayed.get(id) ?? 0) + 1); }
  const categories: unknown[] = Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories : [];
  const rules = {
    ...(format === "h2h_points" ? { pointsPerWeek: pointsPerWeekOf(teams, weeksPlayed) } : {}),
    ...(medianGameOn(league.settings) ? { medianPerWeek: format !== "h2h_points" && medianModeOf(league.settings) === "each" ? Math.max(1, categories.length) : 1 } : {}),
  };
  // The field the bracket will draw (playoffEngine): division winners first when the league seeds that way.
  const divisions = resolveDivisions(league.settings);
  const seed = divisions && league.settings?.playoffs?.divisionWinnersFirst ? (ranked: string[]) => seedOrder(ranked, divisions, true) : undefined;
  const sim = simulateSeedOdds(teams, remaining, spots, simsFor(remaining.length, perMatchup, opponentsPerPeriodOf(league.settings)), Math.random, perMatchup, seed, table ?? undefined, rules);
  const value: PlayoffOddsResult = { spots, remaining: remaining.length, perMatchup, basis, afterWeek: lastFinalWeek(all as any[]), odds: teams.map((t) => ({ franchiseId: t.franchiseId, name: names.get(t.franchiseId) ?? "Team", odds: sim.get(t.franchiseId)?.odds ?? 0, seeds: sim.get(t.franchiseId)?.seeds ?? [] })).sort((a, b) => b.odds - a.odds) };
  cache.set(league.id, { at: nowMs, value });
  return value;
}
