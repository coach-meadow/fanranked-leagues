/**
 * A day's MLB games with their scores: the League home's Tonight in MLB card and the live games rail. Moved
 * out of GET /api/hosted/leagues/:id/fun/games so the iPhone app's scoreboard reads the same answer.
 */
import { inArray } from "drizzle-orm";
import { players } from "../../../shared/models/players";
import type { HostedDb } from "../core/db";
import { gamesOn, isFinalStatus, isLiveStatus, refreshScores, scoreFor } from "./daySchedule";
import { abbrevFor } from "./mlbTeams";

/** The date's games from the schedule mirror; once one is live or final, the scores are refreshed first (at most once a minute). */
export async function dayGames(db: HostedDb, date: string) {
  const games = await gamesOn(db, date);
  if ((games as any[]).some((g) => isLiveStatus(g.status) || isFinalStatus(g.status))) await refreshScores(date);
  // Live games rail: the probable starters, by name, for the games still to come.
  const mlbamIds = Array.from(new Set((games as any[]).flatMap((g) => [g.homeProbableMlbam, g.awayProbableMlbam]).filter((v) => v != null).map(String)));
  const nameByMlbam = new Map<string, string>();
  if (mlbamIds.length) {
    const rows = await (db as any).select({ mlbamId: players.mlbamId, name: players.name }).from(players).where(inArray(players.mlbamId, mlbamIds));
    for (const r of rows) if (r.mlbamId) nameByMlbam.set(String(r.mlbamId), r.name);
  }
  const probable = (id: unknown) => (id == null ? null : nameByMlbam.get(String(id)) ?? null);
  return { date, games: (games as any[]).map((g) => ({ gamePk: g.gamePk, home: g.homeAbbrev ?? abbrevFor(g.homeTeamId), away: g.awayAbbrev ?? abbrevFor(g.awayTeamId), status: g.status, start: g.startUtc, live: isLiveStatus(g.status), final: isFinalStatus(g.status), score: scoreFor(g.gamePk), round: g.seriesRound ?? null, probable: { home: probable(g.homeProbableMlbam), away: probable(g.awayProbableMlbam) } })) };
}
export type DayGames = Awaited<ReturnType<typeof dayGames>>;
