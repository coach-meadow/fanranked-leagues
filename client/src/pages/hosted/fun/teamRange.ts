/**
 * The phone Team tab's one range dropdown: the Stats spans and Frank's projected
 * periods in two groups, the query each choice reads, and the line under the date row that says what the numbers
 * cover. Pure. The spans, periods and their labels belong to shared/hosted/teamDayRange.
 *
 * A choice is the stats span as the query writes it ("1", "7", "14", "30", "season") or a projected period as
 * "proj:today", "proj:n7", "proj:ros". Next season's projection stays on the desktop Projections view (spec: the
 * phone's Projected group is the three windows of this season).
 */
import { STAT_SPANS, PROJ_PERIODS, SEASON_VALUES_QUERY, statSpanLabel, projPeriodLabel, statSpanShortLabel, projPeriodShortLabel, type ProjPeriod, type SeasonValuesChoice } from "@shared/hosted/teamDayRange";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { PROJ_UNAVAILABLE } from "./teamViews";

/** `short`: the name on the hosted phone's Team Settings switches ("7 Days" for "Last 7 Days"). */
export interface RangeGroup { label: string; options: { value: string; label: string; short: string }[] }

const PROJ = "proj:";
export const isProjChoice = (choice: string): boolean => choice.startsWith(PROJ);

/** The dropdown's two groups. The one-day span reads "This Day" off today (statSpanLabel). */
export function phoneRangeGroups(onToday: boolean): RangeGroup[] {
  return [
    { label: "Stats", options: STAT_SPANS.map((s) => ({ value: String(s), label: statSpanLabel(s, onToday), short: statSpanShortLabel(s) })) },
    { label: "Projected", options: PROJ_PERIODS.filter((p): p is Exclude<ProjPeriod, "next"> => p !== "next").map((p) => ({ value: `${PROJ}${p}`, label: projPeriodLabel(p), short: projPeriodShortLabel(p) })) },
  ];
}

/** The choice the dropdown opens on: the day, or in Offseason Mode the season. */
export const phoneDefaultRange = (offseason: boolean): string => (offseason ? "season" : "1");

/** The team-day query for a choice: nothing for the day, `&span=` for a stats range, `&proj=` for a projected period. */
export function rangeQuery(choice: string): string {
  if (isProjChoice(choice)) return `&proj=${encodeURIComponent(choice.slice(PROJ.length))}`;
  return choice && choice !== "1" ? `&span=${encodeURIComponent(choice)}` : "";
}

/** Offseason Mode's Values choice as the team-day query adds it (`&values=projected`), nothing when unset. */
export function valuesQuery(choice: SeasonValuesChoice | null): string {
  return choice ? `&${SEASON_VALUES_QUERY}=${choice}` : "";
}

export interface CoverDay {
  range?: { from: string; to: string } | null;
  projected?: boolean;
  projAvailable?: boolean;
  scoring?: { hasStats?: boolean; mlbOnly?: boolean } | null;
}

/**
 * The 11px line under the date row: "Lines and totals cover Aug 31 to Sep 13." for a stats range, "Projected for
 * Sep 14 to Sep 20." (or "Projected for Sun, Sep 13." for one day) for a projected period, Frank's note when he has
 * no fresh run (the off-season), and nothing for the day itself. Null while the answer on screen is still the last
 * choice's (a projected read in place of a stats one, or the other way).
 */
export function rangeCover(d: CoverDay | null | undefined, choice: string, dayLabel: (iso: string) => string): string | null {
  return rangeCoverParts(d, choice, dayLabel)?.line ?? null;
}

/** No fresh Frank run, in the hosted phone's control bar (its sentence goes behind the range's info). */
export const PROJ_UNAVAILABLE_SHORT = "No Projection";

/**
 * The cover line and its dates alone, for the hosted phone's control bar. Same cases as rangeCover.
 */
export function rangeCoverParts(d: CoverDay | null | undefined, choice: string, dayLabel: (iso: string) => string): { line: string; dates: string } | null {
  if (!d?.range) return null;
  const proj = isProjChoice(choice);
  if (proj !== !!d.projected) return null;
  const { from, to } = d.range;
  const span = `${fmtIsoMonthDay(from)} to ${fmtIsoMonthDay(to)}`;
  if (proj) {
    if (d.projAvailable === false) return { line: PROJ_UNAVAILABLE, dates: PROJ_UNAVAILABLE_SHORT };
    const dates = from === to ? dayLabel(from) : span;
    return { line: `Projected for ${dates}.`, dates };
  }
  if (choice === "1") return null;
  if (d.scoring && d.scoring.hasStats === false && !d.scoring.mlbOnly) return null;
  return { line: `Lines and totals cover ${span}.`, dates: span };
}
