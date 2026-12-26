/**
 * The hints under the lineup and roster rules, one copy for the rules editor (League Settings) and the setup
 * wizard's rows, which show the same settings (W054).
 */
import { CAP_WINDOW_WORD, lineupCadenceOf, type CapWindow, type LeagueRules, type LineupCadence } from "./rules";
import { STANDARD_H2H_IP_MINIMUM, isH2h, matchupDays, pitchingMinimumsApply, shortMatchupPeriod } from "./setup";
import { periodUnitLabel, resolvePeriod } from "./scoringPeriods";

/** The Lineup Lock hint for a cadence: a weekly or per-period lineup locks once on its first game day, a daily one per slot. */
export function lineupLockHint(cadence: LineupCadence, fixed: boolean): string {
  if (cadence === "daily") return fixed ? "Every spot locks at this Eastern time, and a player whose game starts sooner locks at his first pitch." : "Each player locks at his own first pitch.";
  const unit = cadence === "weekly" ? "week" : "period";
  return fixed ? `The ${unit} locks at this Eastern time on its first game day, or at its first pitch if that comes sooner.` : `The ${unit} locks at the first pitch of its first game day.`;
}

/**
 * The Lineup Lock hint for a league's rules. Where First Pitch Locks holds a choice of its own the hint points to it;
 * otherwise it is the cadence's own line, worded as a daily league's where the lineup is set by the day.
 */
export function leagueLockHint(rules: LeagueRules): string {
  const fixed = rules.lineups.lock !== "first_pitch";
  return !fixed && rules.lineups.lockScope != null ? "Locks at first pitch. First Pitch Locks says who locks when." : lineupLockHint(lineupCadenceOf(rules), fixed);
}

/** The Daily Lineup Changes hint, by the Roster Deadline's unit. */
export const dailyChangesHint = (cadence: LineupCadence): string => `Managers can change the lineup every day. Adds, drops and trades still land when the next ${cadence === "weekly" ? "week" : "period"} starts.`;

/**
 * The minimums a head-to-head categories team must reach in each matchup (rules.ipMinimum, gsMinimum, gamesMinimum),
 * by name, and what a team that misses one loses.
 */
const MATCHUP_MINIMUMS = {
  ipMinimum: { name: "innings minimum", loses: "pitching rate categories" },
  gsMinimum: { name: "starts minimum", loses: "pitching rate categories" },
  gamesMinimum: { name: "games minimum", loses: "hitting rate categories" },
} as const;
export type MatchupMinimum = keyof typeof MATCHUP_MINIMUMS;
export const MATCHUP_MINIMUM_FIELDS = Object.keys(MATCHUP_MINIMUMS) as MatchupMinimum[];

/** How long a short matchup lasts, in words: "one day", "half a week", or custom periods' typical length (setup.ts matchupDays). */
function shortMatchupLength(period: unknown): string {
  const kind = resolvePeriod(period).kind;
  const days = matchupDays(period) ?? 0;
  if (kind === "semiweekly") return "half a week";
  if (days === 1) return "one day";
  return `about ${days} days`;
}

/**
 * The note beside an innings, starts or games minimum in a league whose matchups are shorter than a week:
 * one sentence for the setup wizard's warning and for League Settings, where the minimum is edited and where the
 * Scoring Period is picked. Null where there is nothing to say: no minimum, a league whose minimums do not count by
 * the matchup (roto, points, guillotine), or a period of a week or longer.
 */
export function shortPeriodMinimumNote(field: MatchupMinimum, x: { value: number; format: string | null | undefined; guillotine?: boolean; period: unknown }): string | null {
  if (!(x.value > 0) || !isH2h(x.format) || !pitchingMinimumsApply(x.format, !!x.guillotine) || !shortMatchupPeriod(x.period)) return null;
  const m = MATCHUP_MINIMUMS[field];
  return `The ${m.name} is ${x.value.toLocaleString("en-US")} per matchup, and a matchup in this league lasts ${shortMatchupLength(x.period)}. A team that misses it loses its ${m.loses} for that scoring period.`;
}
/** The innings minimum's note (shortPeriodMinimumNote). */
export const shortPeriodInningsNote = (x: { ipMinimum: number; format: string | null | undefined; guillotine?: boolean; period: unknown }): string | null =>
  shortPeriodMinimumNote("ipMinimum", { value: x.ipMinimum, format: x.format, guillotine: x.guillotine, period: x.period });
/** Every minimum the league holds beside a short period, with its note, in field order (innings, starts, games). */
export function shortPeriodMinimumNotes(rules: Pick<LeagueRules, MatchupMinimum>, x: { format: string | null | undefined; guillotine?: boolean; period: unknown }): { field: MatchupMinimum; note: string }[] {
  return MATCHUP_MINIMUM_FIELDS.flatMap((field) => {
    const note = shortPeriodMinimumNote(field, { ...x, value: rules[field] });
    return note ? [{ field, note }] : [];
  });
}
/**
 * Why a league whose matchups are shorter than a week has no innings minimum by standard (the setup wizard's Innings
 * row). The standard starts and games minimums are none on every period (rules.ts DEFAULT_RULES).
 */
export const SHORT_PERIOD_NO_MINIMUM = `A scoring period shorter than a week starts with no innings minimum: the standard ${STANDARD_H2H_IP_MINIMUM} is sized for a matchup of a week.`;

/**
 * The Adds per Week hint, worded for the period the limit counts by:
 * Monday to Sunday on the Monday week, as before, else each of the league's periods.
 */
export function addsPerPeriodHint(period?: unknown): string {
  const p = resolvePeriod(period);
  if (p.kind === "weekly" && p.startDay === 1) return "Free-agent adds and waiver awards, Monday to Sunday. 0 = no limit.";
  return `Free-agent adds and waiver awards in each ${periodUnitLabel(p).toLowerCase()}. 0 = no limit.`;
}

/** The Starts Maximum hint for the window the caps count over (the matchup, the cut period or the season). */
export const startsMaxHint = (w: CapWindow): string => `Pitcher starts that count per ${CAP_WINDOW_WORD[w]}. Starts past it do not count, in the order the games start; relief outings still do. 0 = no limit.`;
/** The Who Fits an IL Spot hint. */
export const IL_QUALIFIES_HINT = "Which MLB injured-list stints may sit in an IL spot.";
