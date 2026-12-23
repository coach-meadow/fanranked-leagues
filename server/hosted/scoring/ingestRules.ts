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
