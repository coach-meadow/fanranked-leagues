/**
 * Roster Value: a team's players priced in this league's
 * dollars and added up, so the My Team rail can say what the roster earned and where that ranks. The prices come
 * from Player Values (playerValues.ts): dollars earned this season, plus Frank's projection for next season once
 * that set exists. Never external projections, never the staff board or FRV (Power Rankings mix those in), and
 * no verdict: a total, a rank and a split.
 */
import { inArray } from "drizzle-orm";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { leaguePlayerValues, leagueProjectedValues, type PlayerValue } from "./playerValues";
import { seasonWithValueLines } from "./frankValues";
import { rosteredOwnersOf } from "./rows";

export interface TeamDollars { franchiseId: string; total: number; hitters: number; pitchers: number; rank: number }

/**
 * Each team's players' dollars added up, whole dollars, ranked high to low (ties share the better rank). A player
 * with no price adds nothing; a negative price counts, the same way a trade side's total counts it.
 */
export function teamDollars(values: Map<string, PlayerValue>, rows: { franchiseId: string; playerId: string }[]): TeamDollars[] {
  const by = new Map<string, { hitters: number; pitchers: number }>();
  for (const r of rows) {
    const t = by.get(r.franchiseId) ?? { hitters: 0, pitchers: 0 };
    by.set(r.franchiseId, t);
    const v = values.get(r.playerId);
    if (!v) continue;
    if (v.kind === "P") t.pitchers += v.dollars; else t.hitters += v.dollars;
  }
  const out = Array.from(by, ([franchiseId, t]) => ({ franchiseId, hitters: Math.round(t.hitters), pitchers: Math.round(t.pitchers), total: Math.round(t.hitters + t.pitchers), rank: 0 }));
  out.sort((a, b) => b.total - a.total);
  out.forEach((t, i) => { t.rank = i > 0 && out[i - 1].total === t.total ? out[i - 1].rank : i + 1; });
  return out;
}

/** The average age of a roster, one decimal, over the players whose age is known. */
export function averageAge(ages: (number | null | undefined)[]): number | null {
  const known = ages.filter((a): a is number => typeof a === "number" && a > 0);
  return known.length ? Math.round((known.reduce((n, a) => n + a, 0) / known.length) * 10) / 10 : null;
}

export interface TeamValueSummary {
  franchiseId: string;
  teams: number;
  earned: { season: number; total: number; hitters: number; pitchers: number; rank: number } | null;
  projected: { season: number; total: number; rank: number } | null;
  averageAge: number | null;
  players: number;
}

/** One team's Roster Value, ranked against the league. */
export async function teamValueSummary(db: HostedDb, league: any, franchiseId: string): Promise<TeamValueSummary> {
  const rows: { franchiseId: string; playerId: string }[] = await rosteredOwnersOf(db, league.id);
  const mine = rows.filter((r) => r.franchiseId === franchiseId);
  const [values, proj, earnedSeason] = await Promise.all([
    leaguePlayerValues(league),
    leagueProjectedValues(league).catch(() => ({ season: null, map: new Map<string, PlayerValue>() })),
    seasonWithValueLines(Number(league.seasonYear)).then((r) => r.season).catch(() => Number(league.seasonYear)),
  ]);
  let ages: (number | null)[] = [];
  if (mine.length && (await tableExists(db, "players"))) {
    const facts: { id: string; age: number | null }[] = await (db as any).select({ id: players.id, age: players.age }).from(players).where(inArray(players.id, mine.map((r) => r.playerId))).catch(() => []);
    const ageOf = new Map(facts.map((f) => [f.id, f.age]));
    ages = mine.map((r) => ageOf.get(r.playerId) ?? null);
  }
  const earned = values.size ? teamDollars(values, rows).find((t) => t.franchiseId === franchiseId) ?? null : null;
  const projected = proj.season != null ? teamDollars(proj.map, rows).find((t) => t.franchiseId === franchiseId) ?? null : null;
  return {
    franchiseId,
    teams: new Set(rows.map((r) => r.franchiseId)).size,
    earned: earned ? { season: earnedSeason, total: earned.total, hitters: earned.hitters, pitchers: earned.pitchers, rank: earned.rank } : null,
    projected: projected && proj.season != null ? { season: proj.season, total: projected.total, rank: projected.rank } : null,
    averageAge: averageAge(ages),
    players: mine.length,
  };
}
