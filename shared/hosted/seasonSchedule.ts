/**
 * The whole season's schedule as a list of weeks (hardening plan 4.4): which of a week's games a list draws, the line
 * that stands in for the rest, the empty schedule's line and the legend under the scores. The website's Season
 * Schedule, the League home's week cards and the app's GET /leagues/:id/schedule all read these, so a phone and a page
 * draw the same rows with the same words. Pure.
 */
import { isTeamGame } from "./matchupOrder";
import { h2hModeOf, opponentsPerPeriodOf } from "./standings";

/** A league with no weeks on its schedule yet. */
export const NO_SCHEDULE_LINE = "No schedule yet. The commissioner builds it when the season is set up.";

/** One-win leagues: the week is one result, whatever the category score. */
export const ONE_WIN_SCORE_LEGEND = "Scores are categories won. Each week counts as one win, loss or tie.";
/** The same note for a league playing several opponents a period, where each game is its own result. */
export const ONE_WIN_GAME_LEGEND = "Scores are categories won. Each game counts as one win, loss or tie.";
/** Every other head-to-head league. */
export const SCHEDULE_SCORE_LEGEND = "Scores read wins-losses-ties in category leagues and points in points leagues.";

/** The legend under the season's scores, by the league's head-to-head mode and its opponents a period. */
export function scheduleScoreLegend(settings: unknown): string {
  if (h2hModeOf(settings) !== "most_categories") return SCHEDULE_SCORE_LEGEND;
  return opponentsPerPeriodOf(settings) > 1 ? ONE_WIN_GAME_LEGEND : ONE_WIN_SCORE_LEGEND;
}

/**
 * The rows of one week to draw (several opponents a period, Nov 6 2026: 30 teams at 7 games is 105 rows a week).
 * With one opponent a period, or in a playoff round, every row draws as before. With several, only the viewer's own
 * games draw; a viewer with no team draws none and the caller shows the count. `total` counts the week's games.
 */
export function rowsToDraw<T extends { franchiseA?: string | null; franchiseB?: string | null; playoffRound?: unknown }>(rows: T[], teamId: string | null | undefined, perPeriod: number): { rows: T[]; total: number; trimmed: boolean } {
  const total = rows.filter((m) => m.franchiseB).length;
  if (perPeriod <= 1 || rows.some((m) => m.playoffRound)) return { rows, total, trimmed: false };
  return { rows: rows.filter((m) => isTeamGame(m, teamId)), total, trimmed: true };
}

/** What stands in for the rows a trimmed week does not draw ("Your 3 games of 15 this week", "15 games"); null when every row draws. */
export function trimmedWeekLine(draw: { rows: readonly unknown[]; total: number; trimmed: boolean }): string | null {
  if (!draw.trimmed || draw.total === 0) return null;
  return draw.rows.length > 0 ? `Your ${draw.rows.length} games of ${draw.total} this week` : `${draw.total} games`;
}
