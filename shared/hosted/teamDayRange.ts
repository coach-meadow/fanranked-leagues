/**
 * The My Team page's stat ranges: which lines the team-day view
 * reads and what each is called. One home for the spans, their labels and the query rule, so the route and the
 * range dropdown say the same thing. Pure.
 *
 *  - Stats (`span`): the day, the last 7, 14 or 30 days ending on it, or the season to date. "Last 15 Days" became
 *    "Last 14 Days" to match the Players tab; `span=15` still reads as 14 so an open tab or a saved link keeps working.
 *  - A past season (`span=2025`): each player's own MLB line for that year.
 *  - Projected (`proj=today|n7|ros`): Frank's rest-of-season line, cut to today or the next seven days, or whole.
 *    `proj=next`: Frank's full-season line for the season after the date on view ("2027"), from his preseason set.
 *    `proj` and a stats span are one choice, so asking for both is an error.
 */

import { shiftIsoDay } from "./etTime";

export type StatSpan = 1 | 7 | 14 | 30 | "season";
export type ProjPeriod = "today" | "n7" | "ros" | "next";

export type TeamDayRange =
  | { kind: "stats"; span: StatSpan }
  | { kind: "past"; season: number }
  | { kind: "proj"; proj: ProjPeriod };

/** The stats spans in dropdown order. */
export const STAT_SPANS: readonly StatSpan[] = [1, 7, 14, 30, "season"];

/** Old span values that still answer, and the span each reads as. */
const SPAN_ALIASES: Record<string, StatSpan> = { "15": 14 };

/** The first season the team page reads a past MLB line for: the season history the player page shows starts here. */
export const FIRST_PAST_SEASON = 2015;

export const PROJ_PERIODS: readonly ProjPeriod[] = ["today", "n7", "ros", "next"];

/** Short on purpose: a native dropdown is as wide as its longest option. */
const PROJ_LABELS: Record<Exclude<ProjPeriod, "next">, string> = { today: "Projected Today", n7: "Next 7 Days", ros: "Rest of Season" };

/**
 * The first day a stats span covers when it ends on `end`: `seasonStart` for the season, else the span's days back
 * with both ends counted (the day itself for one day). The team-day route and the synced team stats
 * (shared/leagues/syncLeagueLook.ts) both read it.
 */
export function statSpanFrom(span: number | "season", end: string, seasonStart: string): string {
  return span === "season" ? seasonStart : span === 1 ? end : shiftIsoDay(end, -(span - 1));
}

/** A stats span's label. The one-day span reads "This Day" when the page is not on today. */
export function statSpanLabel(span: StatSpan, onToday = true): string {
  if (span === 1) return onToday ? "Today" : "This Day";
  if (span === "season") return "Season";
  return `Last ${span} Days`;
}

/**
 * The short names the phone's Team Settings draws on its range switches: "Today", "7 Days", "Season"; "Today", "Next 7 Days", "Rest of Season".
 */
export function statSpanShortLabel(span: StatSpan): string {
  return span === 1 ? "Today" : span === "season" ? "Season" : `${span} Days`;
}
export function projPeriodShortLabel(proj: Exclude<ProjPeriod, "next">): string {
  return proj === "today" ? "Today" : PROJ_LABELS[proj];
}

/**
 * Offseason Mode's Values: which season the Rank and $ figures read, apart
 * from the range the lines read. `values=projected` reads Frank's next season under any range; `values=earned` reads
 * the season played even under a projected range. Left out, the range decides, as before (a projected range reads
 * Frank's, anything else what was earned).
 */
export type SeasonValuesChoice = "earned" | "projected";
export const SEASON_VALUES_QUERY = "values";
export function seasonValuesChoice(query: Record<string, unknown>): SeasonValuesChoice | null {
  const v = query[SEASON_VALUES_QUERY];
  return v === "earned" || v === "projected" ? v : null;
}
/** Whether a range's Rank and $ read Frank's projection, given the Values choice. */
export function readsProjectedValues(range: TeamDayRange, choice: SeasonValuesChoice | null): boolean {
  return choice ? choice === "projected" : range.kind === "proj";
}

/** Next season is named by its year ("2027", the year after `seasonYear`, the date on view's), else "Next Season". */
export function projPeriodLabel(proj: ProjPeriod, seasonYear?: number): string {
  if (proj === "next") return seasonYear != null ? String(seasonYear + 1) : "Next Season";
  return PROJ_LABELS[proj];
}

/**
 * A projected period on the desktop period control (Team Page Views, Oct 29 2026). The control sits under the
 * Projections view, which already says projected, so the day reads "Today" there; the others keep their labels.
 */
export function projPeriodTabLabel(proj: ProjPeriod, seasonYear?: number): string {
  return proj === "today" ? statSpanLabel(1) : projPeriodLabel(proj, seasonYear);
}

/** The first season the Team Log reads: a league imported from Yahoo keeps its lineups back to its first Yahoo season,
 *  before the MLB lines the other views read begin.
 */
export const FIRST_LOG_SEASON = 2001;

/**
 * The range a request asks for. `viewYear` is the year of the date on view: a past season is any year from
 * `firstPast` (FIRST_PAST_SEASON; the Team Log passes FIRST_LOG_SEASON) up to the one before it. An unknown span reads
 * as the day (as it always has); an unknown `proj`, or `proj` with a stats span, is an error.
 */
export function parseTeamDayRange(query: { span?: unknown; proj?: unknown }, viewYear: number, firstPast = FIRST_PAST_SEASON): TeamDayRange | { error: string } {
  const spanRaw = query.span == null || query.span === "" ? "1" : String(query.span);
  if (query.proj != null && query.proj !== "") {
    const proj = String(query.proj);
    if (!(PROJ_PERIODS as readonly string[]).includes(proj)) return { error: `Unknown projected period "${proj}"` };
    if (spanRaw !== "1") return { error: "Ask for a stats span or a projected period, not both" };
    return { kind: "proj", proj: proj as ProjPeriod };
  }
  if (/^\d{4}$/.test(spanRaw)) {
    const season = Number(spanRaw);
    if (season >= firstPast && season < viewYear) return { kind: "past", season };
  }
  if (spanRaw === "season") return { kind: "stats", span: "season" };
  const alias = SPAN_ALIASES[spanRaw];
  if (alias != null) return { kind: "stats", span: alias };
  const n = Number(spanRaw);
  return { kind: "stats", span: (STAT_SPANS as readonly unknown[]).includes(n) ? (n as StatSpan) : 1 };
}

/**
 * The range's label in the response. A stats span's season reads "2026 Season" there (the dropdown says "Season"),
 * since a past season ("2025") can sit beside it.
 */
export function teamDayRangeLabel(range: TeamDayRange, opts: { onToday: boolean; seasonYear: number }): string {
  if (range.kind === "proj") return projPeriodLabel(range.proj, opts.seasonYear);
  if (range.kind === "past") return String(range.season);
  return range.span === "season" ? `${opts.seasonYear} Season` : statSpanLabel(range.span, opts.onToday);
}

/** The value the response's `range.span` carries: the span as the query writes it ("14", "season", "2025"), or null for a projected period. */
export function teamDaySpanParam(range: TeamDayRange): string | null {
  if (range.kind === "proj") return null;
  if (range.kind === "past") return String(range.season);
  return String(range.span);
}

/**
 * The lines Offseason Mode's Season reads. The Team tab opens on Season in the offseason, under a bar that
 * names the season just played ("Show 2026 Season", the Rank and $ season), so Season there reads that season in full,
 * the way a past season reads (each player's own MLB line that year). Read as the page date's own year from the
 * league's stat ledger instead, it came back empty: after a rollover the date is next season's (Feb 2027, no days yet),
 * and a league imported with no ledger days for the season (a Fantrax keeper import) had nothing to sum, so every row
 * showed "-/-". `span=<that season>` reads it the same way, even when it is the date's own year (a November date).
 * Anything else, and every range in season, reads as asked. `playedSeason` is the season the Rank and $ name (the
 * latest season with MLB lines, playerValues.leagueProjectedValues' earned season); null leaves the range alone.
 */
export function offseasonLinesRange(asked: TeamDayRange, o: { offseason: boolean; playedSeason: number | null; viewYear: number; span?: unknown; firstPast?: number }): TeamDayRange {
  const s = o.playedSeason;
  if (!o.offseason || s == null || !Number.isInteger(s) || s < (o.firstPast ?? FIRST_PAST_SEASON) || s > o.viewYear) return asked;
  if (asked.kind === "stats" && asked.span === "season") return { kind: "past", season: s };
  // span=2026 on a 2026 date: the parser reads a year that is not before the date's as one day.
  if (asked.kind === "stats" && asked.span === 1 && o.span != null && String(o.span) === String(s)) return { kind: "past", season: s };
  return asked;
}
