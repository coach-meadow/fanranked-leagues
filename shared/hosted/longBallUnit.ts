/**
 * The unit a Long Ball league's scored totals read in. A scored total is the distance times the league's Points per
 * Foot (`weights.HR_DIST`); at 1 point per foot it is feet, at any other weight it is points. Raw distances (a home
 * run's distance, the longest, the average) are always feet and never take this unit.
 *
 * The server decides the unit (longBallUnit) and sends it with every payload that carries scored totals; pages only
 * read the words for it (LONG_BALL_UNIT_WORDS).
 */
export type LongBallUnit = "ft" | "pts";

export function longBallUnit(game: { weights?: Record<string, number> | null } | null | undefined): LongBallUnit {
  const perFoot = game?.weights?.HR_DIST ?? 1;
  return perFoot === 1 ? "ft" : "pts";
}

/** The words for a unit: `short` after a number ("440 ft"), `word` in a sentence, `title` for a column or sort label. */
export const LONG_BALL_UNIT_WORDS: Record<LongBallUnit, { short: string; word: string; title: string; abbr: string }> = {
  ft: { short: "ft", word: "feet", title: "Feet", abbr: "Ft" },
  pts: { short: "pts", word: "points", title: "Points", abbr: "Pts" },
};

/** The words for a payload's unit; a payload without one (an older server) reads as feet. */
export const longBallUnitWords = (unit: LongBallUnit | null | undefined) => LONG_BALL_UNIT_WORDS[unit === "pts" ? "pts" : "ft"];
