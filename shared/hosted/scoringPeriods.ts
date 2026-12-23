/**
 * A season's weeks and scoring periods: how the regular season is cut into matchup periods, what a league may save for
 * them, how many weeks each playoff round runs, and how all of it reads. Pure; setup.ts, the season plan, the engines and
 * the settings pages call it.
 */
import type { LeagueCalendar } from "./calendar";
import { DAY_NAMES, shiftIsoDay, isoWeekday, daysInSpan } from "./etTime";
import { fieldAt } from "./jsonRead";
import { titleCase } from "./titleCase";
import { andList } from "../words";
import type { SettingsHelpKey } from "./settingsHelp";

export interface WeekWindow { week: number; startsOn: string; endsOn: string }
/** The first `weekday` (0 = Sunday) on or after an ISO date. */
export const onOrAfterWeekday = (iso: string, weekday: number): string => shiftIsoDay(iso, (weekday - isoWeekday(iso) + 7) % 7);
/**
 * Monday-to-Sunday weeks from the first Monday on or after opening day to the last full week before the playoffs start.
 * `from` (a league set up mid-season) starts them at the first Monday on or after it instead.
 */
export function seasonWeeks(cal: Pick<Required<LeagueCalendar>, "openingDay" | "playoffsStart">, from?: string | null): WeekWindow[] {
  let start = onOrAfterWeekday(from && from > cal.openingDay ? from : cal.openingDay, 1);
  const out: WeekWindow[] = [];
  while (shiftIsoDay(start, 6) < cal.playoffsStart && out.length < 30) {
    out.push({ week: out.length + 1, startsOn: start, endsOn: shiftIsoDay(start, 6) });
    start = shiftIsoDay(start, 7);
  }
  return out;
}
/**
 * Week blocks from the first scored day to the last; the first and last blocks can be short. Weeks start on `startDay`
 * (0 = Sunday): Monday unless a league's scoring period says otherwise.
 */
export function weeksBetween(from: string, to: string, startDay = 1): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  while (from <= to && out.length < 60) {
    const into = (isoWeekday(from) - startDay + 7) % 7;
    const end = shiftIsoDay(from, 6 - into);
    out.push({ from, to: end > to ? to : end });
    from = shiftIsoDay(end, 1);
  }
  return out;
}

// ── Scoring periods (Fantrax parity, Sep 26 2026) ────────────────────────────
//
// settings.schedule.period says how the regular season is cut into matchup
// periods: weekly (the default, Monday to Sunday), daily, semi-weekly (two
// periods a week split at a chosen day), bi-weekly, monthly, or custom date
// ranges the commissioner types in. Each hosted_matchups row still carries
// its own startsOn / endsOn; this module only decides the windows.

export type PeriodKind = "weekly" | "daily" | "semiweekly" | "biweekly" | "monthly" | "custom";
export const PERIOD_KINDS: { key: PeriodKind; label: string; desc: string }[] = [
  { key: "weekly", label: "Weekly", desc: "One scoring period a week." },
  { key: "daily", label: "Daily", desc: "A new scoring period every day." },
  { key: "semiweekly", label: "Semi-Weekly", desc: "Two scoring periods a week, split at a day you pick." },
  { key: "biweekly", label: "Bi-Weekly", desc: "One scoring period every two weeks." },
  { key: "monthly", label: "Monthly", desc: "One scoring period a calendar month." },
  { key: "custom", label: "Custom", desc: "Type in each period's dates." },
];
export const isPeriodKind = (v: unknown): v is PeriodKind => PERIOD_KINDS.some((k) => k.key === v);
/** Most windows a season may have (a daily season runs about 160). */
export const MAX_PERIODS = 200;

export interface DateRange { startsOn: string; endsOn: string }
export interface PeriodSettings {
  kind: PeriodKind;
  /** Weekday a week starts on, 0 = Sunday. Weekly, semi-weekly and bi-weekly. */
  startDay: number;
  /** Semi-weekly: the weekday the second period of each week starts on. Default Friday (Mon-Thu, Fri-Sun). */
  splitDay: number;
  /** Custom: the periods, in order. */
  ranges: DateRange[];
}
export const DEFAULT_PERIOD: PeriodSettings = { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDay = (v: unknown): v is string => typeof v === "string" && ISO_DAY.test(v) && !Number.isNaN(Date.parse(v + "T12:00:00Z"));
const dayInt = (v: unknown, fallback: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6 ? (v as number) : fallback);

/** The league's period settings with defaults filled in. Anything unset or unknown is the Monday week. */
export function resolvePeriod(v: unknown): PeriodSettings {
  const p = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const kind = isPeriodKind(p.kind) ? p.kind : "weekly";
  const ranges = Array.isArray(p.ranges) ? (p.ranges as (Partial<Record<keyof DateRange, unknown>> | null | undefined)[]).filter((r): r is DateRange => !!r && isIsoDay(r.startsOn) && isIsoDay(r.endsOn)).map((r) => ({ startsOn: r.startsOn, endsOn: r.endsOn })) : [];
  return { kind, startDay: dayInt(p.startDay, DEFAULT_PERIOD.startDay), splitDay: dayInt(p.splitDay, DEFAULT_PERIOD.splitDay), ranges };
}
/** The period settings stored on a league (settings.schedule.period). */
export const periodOf = (settings: unknown): PeriodSettings => resolvePeriod(fieldAt(settings, "schedule", "period"));
/**
 * The period with its week moved to start on `day`. A semi-weekly split that would land on the new start day keeps
 * its distance from the start instead, so the two days never match (validatePeriod refuses a match).
 */
export function withStartDay(p: PeriodSettings, day: number): PeriodSettings {
  const gap = (p.splitDay - p.startDay + 7) % 7 || 4;
  return { ...p, startDay: day, splitDay: p.splitDay === day ? (day + gap) % 7 : p.splitDay };
}

/**
 * Custom ranges must be in order, contiguous (each starts the day after the one
 * before ends), and inside the season when bounds are given.
 */
export function validatePeriodRanges(ranges: unknown, from?: string | null, to?: string | null): string | null {
  if (!Array.isArray(ranges) || ranges.length === 0) return "custom periods need at least one date range";
  if (ranges.length > MAX_PERIODS) return `at most ${MAX_PERIODS} periods`;
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i] as Partial<Record<keyof DateRange, unknown>> | null | undefined;
    if (!r || !isIsoDay(r.startsOn) || !isIsoDay(r.endsOn)) return `period ${i + 1} needs a start and an end date`;
    if (r.startsOn > r.endsOn) return `period ${i + 1} ends before it starts`;
    if (from && r.startsOn < from) return `period ${i + 1} starts before the season (${from})`;
    if (to && r.endsOn > to) return `period ${i + 1} ends after the season (${to})`;
    if (i > 0) {
      const prev = ranges[i - 1] as DateRange;
      if (r.startsOn <= prev.endsOn) return `period ${i + 1} overlaps period ${i}`;
      if (r.startsOn !== shiftIsoDay(prev.endsOn, 1)) return `period ${i + 1} must start the day after period ${i} ends`;
    }
  }
  return null;
}

/** Schedule windows a build request sends: dated, each ends on or after it starts, in order and non-overlapping. Gaps are allowed. */
/**
 * Seats dealt round-robin into the named divisions (the wizard's Divisions step, WP10 10.13): team 1 to the first
 * division, team 2 to the second, and around again. Fewer than two names means no divisions. Pure.
 */
export function roundRobinDivisions(names: string[], franchiseIds: string[]): Record<string, number> {
  const assignments: Record<string, number> = {};
  if (names.length < 2) return assignments;
  franchiseIds.forEach((id, i) => { assignments[id] = i % names.length; });
  return assignments;
}

export function validateWindows(windows: unknown): string | null {
  if (!Array.isArray(windows) || windows.length === 0) return "windows required: [{week, startsOn, endsOn}]";
  if (windows.length > MAX_PERIODS) return `at most ${MAX_PERIODS} periods`;
  const sorted = [...windows].sort((a: unknown, b: unknown) => Number(fieldAt(a, "week")) - Number(fieldAt(b, "week")));
  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i] as Partial<Record<keyof WeekWindow, unknown>> | null | undefined;
    if (!w || !Number.isInteger(Number(w.week)) || !isIsoDay(w.startsOn) || !isIsoDay(w.endsOn)) return `window ${i + 1} needs a week, startsOn and endsOn`;
    if (w.startsOn > w.endsOn) return `period ${w.week} ends before it starts`;
    if (i > 0 && w.startsOn <= (sorted[i - 1] as WeekWindow).endsOn) return `period ${w.week} overlaps period ${(sorted[i - 1] as WeekWindow).week}`;
  }
  return null;
}

/** Validate settings.schedule.period. */
export function validatePeriod(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "schedule.period must be an object";
  const p = v as Record<string, unknown>;
  if (p.kind != null && !isPeriodKind(p.kind)) return "schedule.period.kind must be weekly, daily, semiweekly, biweekly, monthly or custom";
  for (const k of ["startDay", "splitDay"]) if (p[k] != null && !(Number.isInteger(p[k]) && (p[k] as number) >= 0 && (p[k] as number) <= 6)) return `schedule.period.${k} must be 0-6`;
  if (p.kind === "semiweekly" && dayInt(p.startDay, 1) === dayInt(p.splitDay, 5)) return "the split day must differ from the day the week starts";
  if (p.kind === "custom") return validatePeriodRanges(p.ranges);
  return null;
}

const number = (list: DateRange[]): WeekWindow[] => list.slice(0, MAX_PERIODS).map((r, i) => ({ week: i + 1, startsOn: r.startsOn, endsOn: r.endsOn }));

/** Full weeks starting on `startDay` from the first such day on or after `from`, each ending on or before `to`. */
function fullWeeks(from: string, to: string, startDay: number): DateRange[] {
  let start = onOrAfterWeekday(from, startDay);
  const out: DateRange[] = [];
  while (shiftIsoDay(start, 6) <= to && out.length < MAX_PERIODS) {
    out.push({ startsOn: start, endsOn: shiftIsoDay(start, 6) });
    start = shiftIsoDay(start, 7);
  }
  return out;
}

/**
 * The scoring periods between two dates (both inclusive) for a period setting.
 *   weekly      full weeks from the first start day on or after `from`; days before and a partial week at the end are left out (the Monday rule the site always had)
 *   semiweekly  each of those weeks cut in two at the split day
 *   biweekly    those weeks in pairs; an odd last week joins the last pair
 *   daily       every day
 *   monthly     calendar months clipped to the dates; a stub under two weeks at either end joins its neighbor
 *   custom      the commissioner's ranges as saved
 */
export function periodWindows(period: Partial<PeriodSettings> | null | undefined, from: string, to: string): WeekWindow[] {
  const p = resolvePeriod(period);
  if (p.kind === "custom") return number(p.ranges);
  if (!isIsoDay(from) || !isIsoDay(to) || from > to) return [];
  if (p.kind === "daily") {
    const out: DateRange[] = [];
    for (let d = from; d <= to && out.length < MAX_PERIODS; d = shiftIsoDay(d, 1)) out.push({ startsOn: d, endsOn: d });
    return number(out);
  }
  if (p.kind === "monthly") {
    const out: DateRange[] = [];
    for (let d = from; d <= to;) {
      const [y, m] = d.split("-").map(Number);
      const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      const end = monthEnd < to ? monthEnd : to;
      out.push({ startsOn: d, endsOn: end });
      d = shiftIsoDay(end, 1);
    }
    const days = (r: DateRange) => Math.round((Date.parse(r.endsOn) - Date.parse(r.startsOn)) / 86_400_000) + 1;
    if (out.length > 1 && days(out[0]) < 14) { out[1] = { startsOn: out[0].startsOn, endsOn: out[1].endsOn }; out.shift(); }
    if (out.length > 1 && days(out[out.length - 1]) < 14) { const last = out.pop()!; out[out.length - 1] = { ...out[out.length - 1], endsOn: last.endsOn }; }
    return number(out);
  }
  const weeks = fullWeeks(from, to, p.startDay);
  if (p.kind === "semiweekly") {
    const cut = (p.splitDay - p.startDay + 7) % 7 || 4;
    return number(weeks.flatMap((w) => [{ startsOn: w.startsOn, endsOn: shiftIsoDay(w.startsOn, cut - 1) }, { startsOn: shiftIsoDay(w.startsOn, cut), endsOn: w.endsOn }]));
  }
  if (p.kind === "biweekly") {
    const out: DateRange[] = [];
    for (let i = 0; i < weeks.length; i += 2) out.push({ startsOn: weeks[i].startsOn, endsOn: (weeks[i + 1] ?? weeks[i]).endsOn });
    if (weeks.length > 2 && weeks.length % 2 === 1) { const last = out.pop()!; out[out.length - 1] = { ...out[out.length - 1], endsOn: last.endsOn }; }
    return number(out);
  }
  return number(weeks);
}

/** The regular season's bounds: opening day through the day before the playoffs start. */
export function regularSeasonBounds(cal: Pick<Required<LeagueCalendar>, "openingDay" | "playoffsStart">): { from: string; to: string } {
  return { from: cal.openingDay, to: shiftIsoDay(cal.playoffsStart, -1) };
}

/** The regular season cut into the league's scoring periods. `from` (a league set up mid-season) starts them there instead of opening day. */
export function seasonPeriods(cal: Pick<Required<LeagueCalendar>, "openingDay" | "playoffsStart">, period?: Partial<PeriodSettings> | null, from?: string | null): WeekWindow[] {
  const b = regularSeasonBounds(cal);
  return periodWindows(period, from && from > b.from ? from : b.from, b.to);
}

/**
 * What the weekly Build the Schedule form opens on: the first full week still ahead and how many fit before the
 * playoffs. Before opening day that is the regular season as the calendar cuts it, so a 2027 league built in November
 * starts in March. A league set up mid-season starts at its next week. With no full week left in the season the form
 * opens on the next week on the clock and the usual 22.
 */
export function weeklyBuildDefaults(period: Partial<PeriodSettings> | null | undefined, from: string, to: string, today: string): { startsOn: string; weeks: number } {
  const { startDay } = resolvePeriod(period);
  const tomorrow = shiftIsoDay(today, 1);
  const left = fullWeeks(tomorrow > from ? tomorrow : from, to, startDay);
  return left.length ? { startsOn: left[0].startsOn, weeks: left.length } : { startsOn: onOrAfterWeekday(tomorrow, startDay), weeks: 22 };
}

/** Where a week stands in the commissioner's scoring list. */
export function weekScoringState(week: { final: boolean; startsOn: string; endsOn: string }, today: string): string {
  if (week.final) return "final";
  if (week.endsOn < today) return "ended, not scored";
  return week.startsOn > today ? "not started" : "in progress";
}

/** A week in the commissioner's scoring list: its first and last day across its matchups, final once every one is, and its playoff round. */
export interface ScoringWeek { week: number; startsOn: string; endsOn: string; final: boolean; round: number | null }

/** The season's matchups grouped into the commissioner's scoring list, in week order. */
export function scoringWeeks(matchups: readonly { week: number; startsOn: unknown; endsOn: unknown; status: string; playoffRound?: number | null }[]): ScoringWeek[] {
  const by = new Map<number, ScoringWeek>();
  for (const m of matchups) {
    const w = by.get(m.week) ?? { week: m.week, startsOn: String(m.startsOn), endsOn: String(m.endsOn), final: true, round: m.playoffRound ?? null };
    if (String(m.startsOn) < w.startsOn) w.startsOn = String(m.startsOn);
    if (String(m.endsOn) > w.endsOn) w.endsOn = String(m.endsOn);
    if (m.status !== "final") w.final = false;
    by.set(m.week, w);
  }
  return Array.from(by.values()).sort((a, b) => a.week - b.week);
}

/** What a re-score did, as the commissioner reads it: "Week 5 re-scored: 2 results changed", or "Week 5 is unchanged". */
export function rescoreLine(label: string, changed: number): string {
  return changed ? `${label} re-scored: ${changed} result${changed === 1 ? "" : "s"} changed` : `${label} is unchanged`;
}

/**
 * The period containing a date, for the move limit and the lineup lock. Inside the
 * season it is the league's own window; outside (or in a gap) it falls back to the
 * day for daily periods, the calendar month for monthly, else the week that starts
 * on the league's start day.
 */
export function periodWindowOf(dateIso: string, period?: Partial<PeriodSettings> | null, cal?: Pick<Required<LeagueCalendar>, "openingDay" | "playoffsStart"> | null): { from: string; to: string } {
  const p = resolvePeriod(period);
  if (cal) {
    const hit = seasonPeriods(cal, p).find((w) => w.startsOn <= dateIso && dateIso <= w.endsOn);
    if (hit) return { from: hit.startsOn, to: hit.endsOn };
  } else if (p.kind === "custom") {
    const hit = p.ranges.find((w) => w.startsOn <= dateIso && dateIso <= w.endsOn);
    if (hit) return { from: hit.startsOn, to: hit.endsOn };
  }
  if (p.kind === "daily") return { from: dateIso, to: dateIso };
  if (p.kind === "monthly") {
    const [y, m] = dateIso.split("-").map(Number);
    return { from: `${dateIso.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  const start = shiftIsoDay(dateIso, -((isoWeekday(dateIso) - p.startDay + 7) % 7));
  return { from: start, to: shiftIsoDay(start, 6) };
}

/**
 * Whether a scoring period gets the league's once-a-week notices: the weekly recap when it ends
 * (`side` "end") and the week preview when it starts ("start"). A period a week or longer always does. A shorter one
 * (daily, semi-weekly, a short custom period) does only when it ends the league's week (the day before Week Starts On)
 * or starts it, so a daily league hears once a week, not about 160 times a season.
 */
export function weeklyNoticeDue(w: { startsOn: string; endsOn: string }, period: Partial<PeriodSettings> | null | undefined, side: "start" | "end"): boolean {
  const days = daysInSpan(w.startsOn, w.endsOn);
  if (!(days < 7)) return true;
  const { startDay } = resolvePeriod(period);
  return side === "end" ? isoWeekday(w.endsOn) === (startDay + 6) % 7 : isoWeekday(w.startsOn) === startDay;
}

/**
 * Why a weekly build's weeks do not fit the league's week, or null: weeks start on Week Starts On, the day
 * the add limits and the lineup lock count from. A typed Thursday start in a Monday league would play Thursday to
 * Wednesday matchups beside Monday-to-Sunday add limits.
 */
export function weekStartProblem(windows: readonly { startsOn: string }[], period: Partial<PeriodSettings> | null | undefined): string | null {
  const p = resolvePeriod(period);
  if (p.kind !== "weekly") return null;
  const off = windows.some((w) => isIsoDay(w.startsOn) && isoWeekday(w.startsOn) !== p.startDay);
  return off ? `Weeks start on ${DAY_NAMES[p.startDay]} in this league. Start the first week on a ${DAY_NAMES[p.startDay]}, or change Week Starts On.` : null;
}

/** When the move limit resets, for the "limit reached" line. */
export function periodResetNote(period?: Partial<PeriodSettings> | null): string {
  const p = resolvePeriod(period);
  if (p.kind === "weekly") return `Moves reset ${DAY_NAMES[p.startDay]}.`;
  if (p.kind === "daily") return "Moves reset tomorrow.";
  return "Moves reset when the next scoring period starts.";
}

/**
 * One scoring period in a word: "week", "day", "month", else "period" (Semi-Weekly, Bi-Weekly and custom periods).
 * What one lineup lock covers (rules.ts lockUnit), and what the add limits count by (periodLimitLabel).
 */
export function periodUnit(period: unknown): "week" | "day" | "month" | "period" {
  const kind = resolvePeriod(period).kind;
  return kind === "weekly" ? "week" : kind === "monthly" ? "month" : kind === "daily" ? "day" : "period";
}
/** periodUnit as a label word, Title Case: "Week", "Day", "Month" or "Scoring Period" ("Adds per Scoring Period"). */
export const periodUnitLabel = (period: unknown): string => {
  const u = periodUnit(period);
  return u === "period" ? "Scoring Period" : titleCase(u);
};
/**
 * The limits that count by the scoring period (server/hosted/legality.ts limitWindows: the period the day falls in),
 * each with the name its label starts with.
 */
export const PERIOD_LIMIT_NAMES = { addsPerWeek: "Adds", faAddsPerWeek: "Free Agent Adds", claimsPerWeek: "Waiver Claims" } as const satisfies Partial<Record<SettingsHelpKey, string>>;
export type PeriodLimitKey = keyof typeof PERIOD_LIMIT_NAMES;
/**
 * A per-period limit's label in a league on `period`: "Adds per Week" on a weekly period, "Adds per Day" on a daily one, "Adds per Scoring Period" on a Semi-Weekly,
 * Bi-Weekly or custom one. The settings key keeps its weekly name (rules.transactions.weeklyLimit).
 */
export const periodLimitLabel = (key: PeriodLimitKey, period?: unknown): string => `${PERIOD_LIMIT_NAMES[key]} per ${periodUnitLabel(period)}`;
/**
 * How a head-to-head league's matchup is described on its scoring card, in periodUnit's word: "A weekly matchup", "A daily matchup", "A monthly matchup", else "A matchup each
 * scoring period".
 */
export function matchupPhrase(period?: unknown): string {
  const adj = periodAdjective(period);
  return adj ? `A ${adj} matchup` : "A matchup each scoring period";
}
/** periodUnit as an adjective: "weekly", "daily" or "monthly"; null where the period has none (Semi-Weekly, Bi-Weekly, custom). */
export function periodAdjective(period?: unknown): "weekly" | "daily" | "monthly" | null {
  const u = periodUnit(period);
  return u === "week" ? "weekly" : u === "day" ? "daily" : u === "month" ? "monthly" : null;
}
/**
 * The scoring period under way, as a manager reads it beside a count: "this week", "today", "this month", else "this scoring period".
 */
export function thisPeriodPhrase(period?: unknown): string {
  const u = periodUnit(period);
  return u === "day" ? "today" : u === "period" ? "this scoring period" : `this ${u}`;
}
/**
 * A per-period limit's refusal, named for the period: "Weekly move limit reached (7).", "Daily move limit reached (7).",
 * else "Move limit for this scoring period reached (7)." `what` is the limit in lower case ("move", "free agent add").
 */
export function periodLimitReached(what: string, limit: number, period?: unknown): string {
  const adj = periodAdjective(period);
  const line = adj ? `${adj} ${what} limit reached (${limit}).` : `${what} limit for this scoring period reached (${limit}).`;
  return line.charAt(0).toUpperCase() + line.slice(1);
}
/** The head-to-head scoring cards' own line starts with the weekly phrase; the league's period words it (matchupPhrase). */
const WEEKLY_MATCHUP = "A weekly matchup";
export const withMatchupPhrase = (line: string, period?: unknown): string => (line.startsWith(WEEKLY_MATCHUP) ? matchupPhrase(period) + line.slice(WEEKLY_MATCHUP.length) : line);

/** "Weekly, Monday to Sunday" and the like, for summaries. */
export function periodLabel(period?: Partial<PeriodSettings> | null): string {
  const p = resolvePeriod(period);
  const end = (d: number) => DAY_NAMES[(d + 6) % 7];
  if (p.kind === "weekly") return `Weekly, ${DAY_NAMES[p.startDay]} to ${end(p.startDay)}`;
  if (p.kind === "biweekly") return `Bi-Weekly, from ${DAY_NAMES[p.startDay]}`;
  if (p.kind === "semiweekly") return `Semi-Weekly, ${DAY_NAMES[p.startDay].slice(0, 3)}-${end(p.splitDay).slice(0, 3)} and ${DAY_NAMES[p.splitDay].slice(0, 3)}-${end(p.startDay).slice(0, 3)}`;
  if (p.kind === "custom") return `Custom, ${p.ranges.length} period${p.ranges.length === 1 ? "" : "s"}`;
  return PERIOD_KINDS.find((k) => k.key === p.kind)!.label;
}

/** A playoff round's length in weeks: roundWeeks[round - 1] when set, else weeksPerRound. */
export function roundWeeksOf(playoffs: { weeksPerRound?: unknown; roundWeeks?: unknown } | null | undefined, round: number): number {
  const list = Array.isArray(playoffs?.roundWeeks) ? (playoffs!.roundWeeks as unknown[]) : [];
  const own = Number(list[round - 1]);
  if (Number.isInteger(own) && own >= 1) return Math.min(MAX_ROUND_WEEKS, own);
  return weeksPerRoundOf(playoffs);
}
/** Weeks per Round as the bracket plays it: 1 to MAX_WEEKS_PER_ROUND, 1 when unset or not a number. */
export function weeksPerRoundOf(playoffs: { weeksPerRound?: unknown } | null | undefined): number {
  return Math.min(MAX_WEEKS_PER_ROUND, Math.max(1, Number(playoffs?.weeksPerRound ?? 1) || 1));
}
/** The longest one playoff round may run (settings.playoffs.roundWeeks). */
export const MAX_ROUND_WEEKS = 4;
/** The most Weeks per Round may be (settings.playoffs.weeksPerRound). */
export const MAX_WEEKS_PER_ROUND = 3;
/** The Weeks per Round choices, 1 to MAX_WEEKS_PER_ROUND. */
export const WEEKS_PER_ROUND_CHOICES = Array.from({ length: MAX_WEEKS_PER_ROUND }, (_, i) => i + 1);
/** The choices for one round's length (Championship Weeks, each round), 1 to MAX_ROUND_WEEKS. */
export const ROUND_WEEKS_CHOICES = Array.from({ length: MAX_ROUND_WEEKS }, (_, i) => i + 1);
/** Rounds a bracket of this many teams plays (byes fill to the next power of two). */
export function playoffRoundCount(teams: number): number {
  return teams >= 2 ? Math.ceil(Math.log2(teams)) : 0;
}
/** "1 week a round" or "rounds of 1, 1 and 2 weeks". */
export function roundWeeksLine(playoffs: { teams?: number; weeksPerRound?: unknown; roundWeeks?: unknown }): string {
  const n = playoffRoundCount(Number(playoffs.teams ?? 0));
  const lens = Array.from({ length: Math.max(1, n) }, (_, i) => roundWeeksOf(playoffs, i + 1));
  if (!Array.isArray(playoffs.roundWeeks) || lens.every((x) => x === lens[0])) return `${lens[0]} week${lens[0] > 1 ? "s" : ""} a round`;
  return `rounds of ${andList(lens)} weeks`;
}
/** Validate settings.playoffs.roundWeeks. */
export function validateRoundWeeks(v: unknown): string | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length > 6) return "playoffs.roundWeeks must be a list of up to 6 rounds";
  for (const n of v) if (!Number.isInteger(n) || n < 1 || n > MAX_ROUND_WEEKS) return `each playoff round is 1-${MAX_ROUND_WEEKS} weeks`;
  return null;
}
