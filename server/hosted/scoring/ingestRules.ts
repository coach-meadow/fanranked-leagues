/**
 * Pure rules for the stat ingest (hardening plan 1.3), kept apart from the
 * fetch loop so they can be tested.
 */

/**
 * Which schedule rows deserve a box-score fetch. Final, Game Over, live, and
 * the two states the old list missed: a rain-shortened "Completed Early" game
 * (its stats count and were never fetched, so no correction could ever fix
 * it) and a "Suspended" game (the innings played count on the original date).
 */
export function wantsBoxScore(status: { detailedState?: string | null; abstractGameState?: string | null } | null | undefined): boolean {
  const detailed = String(status?.detailedState ?? "");
  if (/^(Final|Game Over|In Progress|Completed Early|Suspended)/i.test(detailed)) return true;
  return String(status?.abstractGameState ?? "") === "Live";
}

/**
 * SC3: a schedule row the ledger never takes in: spring training (S), an exhibition (E) or the All-Star
 * Game (A), as the schedule mirror skips them (fun/daySchedule.ts). No league scores them. Postseason games (F, D, L,
 * W) stay: the postseason games read them, and a league of the season leaves them out at read time (leagueScoringRead).
 */
export function skipsGameType(game: { gameType?: string | null } | null | undefined): boolean {
  const t = String(game?.gameType ?? "R");
  return t === "S" || t === "E" || t === "A";
}

/**
 * A schedule row whose game no longer counts (ING-4): Postponed or Cancelled. Stats the live sync already took
 * from it on that date are zeroed. A Suspended game is not voided: its innings count on the original date.
 */
export function voidsGame(status: { detailedState?: string | null } | null | undefined): boolean {
  return /^(Postponed|Cancell?ed)/i.test(String(status?.detailedState ?? ""));
}

/** Over for the day: the box score only moves again if MLB's scorer changes something, or a suspended game resumes. */
export const boxScoreSettled = (status: { detailedState?: string | null } | null | undefined): boolean =>
  /^(Final|Game Over|Completed Early|Suspended)/i.test(String(status?.detailedState ?? ""));

/** While other games are on, a finished game's box score is read again this often, for a scorer's change. */
export const SETTLED_REFETCH_MS = 20 * 60_000;

/** A game that just ended is still read on every run for this long: MLB's cached box score can trail the final out. */
export const SETTLING_MS = 2 * 60_000;

/** A finished game's last read that reached the ledger: the state it was in, the first read in that state, and when. */
export interface SettledFetch { state: string; since: number; at: number }

/**
 * The games an in-game run reads: every game being played, and a finished game only
 * when it was never read in its current state (just ended, Game Over turning Final), has been in it for less than
 * SETTLING_MS, or its last read is SETTLED_REFETCH_MS old. `games` already passed wantsBoxScore; the order is kept.
 */
export function inGameBoxScores<G extends { gamePk: number; status?: { detailedState?: string | null } | null }>(
  games: readonly G[], settled: ReadonlyMap<number, SettledFetch>, nowMs: number,
): G[] {
  return games.filter((g) => {
    if (!boxScoreSettled(g.status)) return true;
    const last = settled.get(g.gamePk);
    if (!last || last.state !== String(g.status?.detailedState ?? "")) return true;
    return last.at - last.since < SETTLING_MS || nowMs - last.at >= SETTLED_REFETCH_MS;
  });
}

/** Pitch counts: the only stats that move on every pitch instead of once a batter. */
export const PER_PITCH_STATS: readonly string[] = ["PC", "STR"];
/**
 * How often a live game's pitch counts are written. Every change adds two ledger rows, so at a 20-second sync they
 * would triple the rows for a number that is still moving; 50 seconds is once a minute with room for tick jitter.
 */
export const PER_PITCH_WRITE_MS = 50_000;

/** A quality start needs a start: six innings and three earned runs or fewer from a starter, never a bulk reliever. */
export function qualityStart(pitching: { qualityStarts?: number | null; gamesStarted?: number | null; earnedRuns?: number | null } | null | undefined, outs: number): number {
  if (pitching?.qualityStarts != null) return Number(pitching.qualityStarts);
  const started = Number(pitching?.gamesStarted ?? 0) > 0;
  return started && outs >= 18 && Number(pitching?.earnedRuns ?? 0) <= 3 ? 1 : 0;
}

/**
 * Which schedule rows get a play-by-play fetch for the game feats: finished games only. A walk-off
 * is only known once the game is over, and a suspended game is not.
 */
export function wantsPlayByPlay(status: { detailedState?: string | null } | null | undefined): boolean {
  return /^(Final|Game Over|Completed Early)/i.test(String(status?.detailedState ?? ""));
}

/** A schedule row's season: statsapi's own season field, else the year of the slate's date. */
export function gameSeason(game: { season?: string | number | null } | null | undefined, date: string): number {
  const s = Number(game?.season);
  return Number.isInteger(s) && s > 1800 ? s : Number(String(date).slice(0, 4));
}
