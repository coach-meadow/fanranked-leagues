/**
 * The first-year class a rookie draft draws from.
 *
 * A class is the players dynasty leagues draft together: one summer's MLB draft picks, and everyone who signs with
 * a club between that draft and the next one, which is the following January's international signing class and the
 * pros who arrive from overseas that winter. A rookie draft held any time from that summer's MLB draft until the next one draws from
 * it. The switch is July 1, a little before the draft itself, because a rookie draft set up in early July is for the
 * incoming class: the 2026 class runs from July 1 2026 to June 30 2027. Before this rule a rookie draft read the
 * calendar year, so one held in February found an empty class.
 */

/** `players.rookie_class` (migrations/0138_players_rookie_class.sql); read and written only once it exists. */
export const ROOKIE_CLASS_COLUMN = "rookie_class";

/** The MLB draft is held in the first half of July; from the 1st the new class is the one to draft. */
const NEW_CLASS_MONTH = 6; // July, zero-based
const NEW_CLASS_DAY = 1;

/** Pure: the class a rookie draft made at this moment draws from. */
export function currentRookieClass(now: Date): number {
  const y = now.getUTCFullYear();
  const past = now.getUTCMonth() > NEW_CLASS_MONTH || (now.getUTCMonth() === NEW_CLASS_MONTH && now.getUTCDate() >= NEW_CLASS_DAY);
  return past ? y : y - 1;
}
