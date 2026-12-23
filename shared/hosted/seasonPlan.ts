/**
 * The season plan: the schedule built backward from the day the season ends. The playoffs finish
 * on the last scored day, the regular-season weeks fill in front of them, and three special weeks (the season
 * start, the All-Star break and the season end) are the commissioner's choices. One pure builder feeds the Season
 * step's calendar, League Settings > Season, league creation and schedule generation, so the matchup windows, the
 * playoff start, the trade deadline and Season Ends never disagree.
 *
 * Stored at settings.schedule.plan (SeasonPlanOptions). The plan's output lands where the engines already read:
 * the regular-season matchup windows (hosted_matchups rows), settings.calendar (openingDay, tradeDeadline,
 * playoffsStart, seasonEnd) and settings.playoffs (roundWeeks). Pure module shared by server and client.
 *
 * The scoring period: a head-to-head league's plan is cut into the league's scoring period, which stays
 * where every league keeps it, settings.schedule.period (scoringPeriods.ts periodOf: the move limit, the lineup lock and the
 * rules read it there). The plan takes it as an input the way it takes settings.playoffs, and cuts the regular season
 * with the period's one builder (scoringPeriods.ts periodWindows). With none stored the weeks run Monday to Sunday, as they
 * always did. Playoff rounds are whole weeks for every period, the way the bracket engine plays them.
 */
import { seasonFrame, type SeasonFrame } from "./calendar";
import { DAY_NAMES, daysInSpan, fmtDaySpan, fmtIsoDay, fmtIsoMonthDay, shiftIsoDay, isoWeekday } from "./etTime";
import { DEFAULT_PERIOD, PERIOD_KINDS, onOrAfterWeekday, periodLabel, periodWindows, playoffRoundCount, resolvePeriod, roundWeeksOf, weeksBetween, weeksPerRoundOf, type DateRange, type PeriodSettings, type WeekWindow } from "./scoringPeriods";
import { playoffRoundName, bracketRoundCount } from "./bracket";

/** The plan's name for a toilet bowl round played after the Championship (SP5). */
const TOILET_BOWL_ROUND = "Toilet Bowl";

// ── Options ──────────────────────────────────────────────────────────────────

export type PlanStart = "opening" | "skip" | "custom";
export type PlanOpeningDays = "combine" | "own";
export type PlanAllStar = "after" | "before" | "own" | "skip";
export type PlanEnd = "last" | "skip" | "custom";
export interface SeasonPlanOptions {
  /** Start on Opening Day, skip the opening days (start the first Monday), or start on a chosen date. */
  start: PlanStart;
  startDate?: string | null;
  /** Starting on Opening Day when it is not a Monday: join the opening days to the first full week, or give them their own short week. */
  openingDays: PlanOpeningDays;
  /** The All-Star week: joined to the week after or before, its own matchup, or no matchup at all. */
  allStar: PlanAllStar;
  /** Play through the last game, skip the final week, or end on a chosen date (snapped to the Sunday on or before). */
  end: PlanEnd;
  endDate?: string | null;
  /** The trade deadline: the end of the regular week this many weeks before the playoffs. */
  deadlineWeeks: number;
  /**
   * The trade deadline on a chosen day: the last day a trade goes through, where the league
   * names its own date (an imported league's, say) and not a count of weeks. It has to fall in the regular season
   * (seasonPlanProblem). deadlineWeeks stays stored beside it, for when the date is cleared.
   */
  deadlineDate?: string | null;
}
export const DEFAULT_SEASON_PLAN: SeasonPlanOptions = { start: "opening", openingDays: "combine", allStar: "after", end: "last", deadlineWeeks: 3 };
export const DEADLINE_WEEK_CHOICES = [1, 2, 3, 4] as const;
const STARTS: readonly PlanStart[] = ["opening", "skip", "custom"];
const OPENING_DAYS: readonly PlanOpeningDays[] = ["combine", "own"];
const ALL_STAR: readonly PlanAllStar[] = ["after", "before", "own", "skip"];
const ENDS: readonly PlanEnd[] = ["last", "skip", "custom"];
/** Fewer regular weeks than this draws the warning under the calendar (a warning, not a refusal). */
export const FEW_REGULAR_WEEKS = 18;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isIso = (v: unknown): v is string => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v + "T12:00:00Z"));

/** A saved plan with every field filled: anything missing or unknown is the default. */
export function resolveSeasonPlan(v: unknown): SeasonPlanOptions {
  const p = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const pick = <T extends string>(x: unknown, list: readonly T[], d: T): T => (list.includes(x as T) ? (x as T) : d);
  const weeks = Number(p.deadlineWeeks);
  return {
    start: pick(p.start, STARTS, DEFAULT_SEASON_PLAN.start),
    ...(isIso(p.startDate) ? { startDate: p.startDate } : {}),
    openingDays: pick(p.openingDays, OPENING_DAYS, DEFAULT_SEASON_PLAN.openingDays),
    allStar: pick(p.allStar, ALL_STAR, DEFAULT_SEASON_PLAN.allStar),
    end: pick(p.end, ENDS, DEFAULT_SEASON_PLAN.end),
    ...(isIso(p.endDate) ? { endDate: p.endDate } : {}),
    deadlineWeeks: (DEADLINE_WEEK_CHOICES as readonly number[]).includes(weeks) ? weeks : DEFAULT_SEASON_PLAN.deadlineWeeks,
    ...(isIso(p.deadlineDate) ? { deadlineDate: p.deadlineDate } : {}),
  };
}

/** The plan's shape (settings.schedule.plan). Dates against the season are checked by seasonPlanProblem, which knows the year. */
export function validateSeasonPlan(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "schedule.plan must be an object";
  const p = v as Record<string, unknown>;
  if (!STARTS.includes(p.start as PlanStart)) return "schedule.plan.start must be opening, skip or custom";
  if (p.openingDays != null && !OPENING_DAYS.includes(p.openingDays as PlanOpeningDays)) return "schedule.plan.openingDays must be combine or own";
  if (!ALL_STAR.includes(p.allStar as PlanAllStar)) return "schedule.plan.allStar must be after, before, own or skip";
  if (!ENDS.includes(p.end as PlanEnd)) return "schedule.plan.end must be last, skip or custom";
  if (p.start === "custom" && !isIso(p.startDate)) return "schedule.plan.startDate must be YYYY-MM-DD";
  if (p.end === "custom" && !isIso(p.endDate)) return "schedule.plan.endDate must be YYYY-MM-DD";
  for (const k of ["startDate", "endDate", "deadlineDate"]) if (p[k] != null && p[k] !== "" && !isIso(p[k])) return `schedule.plan.${k} must be YYYY-MM-DD`;
  if (!(DEADLINE_WEEK_CHOICES as readonly number[]).includes(Number(p.deadlineWeeks))) return "schedule.plan.deadlineWeeks must be 1 to 4";
  return null;
}

// ── The MLB frame ────────────────────────────────────────────────────────────

/** The MLB season a plan is built on: the published dates, or the calendar's fallback when MLB has not published the year. */
export { seasonFrame, type SeasonFrame } from "./calendar";

/** The dates the Season step's "Start on" and "End on" pickers show before one is chosen: the second Monday, and two weeks before the last game. */
export function planDateDefaults(frame: SeasonFrame): { startDate: string; endDate: string } {
  return { startDate: shiftIsoDay(onOrAfterWeekday(frame.openingDay, 1), 7), endDate: shiftIsoDay(frame.lastGame, -14) };
}

/**
 * A saved plan moved to another season: a chosen Start On or End On keeps
 * its month and day in `year` and is held inside that year's MLB season, so the plan still
 * saves. A chosen trade deadline date moves the same way. Every other choice stays. Null or a plan with no chosen dates comes back as it was.
 */
export function planForSeason<T>(plan: T, year: number): T {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return plan;
  const f = seasonFrame(year);
  const move = (v: unknown) => {
    if (!isIso(v)) return v;
    const md = v.slice(5) === "02-29" ? "02-28" : v.slice(5);
    const d = `${year}-${md}`;
    return d < f.openingDay ? f.openingDay : d > f.lastGame ? f.lastGame : d;
  };
  const p = plan as Record<string, unknown>;
  return { ...p, ...(p.startDate != null ? { startDate: move(p.startDate) } : {}), ...(p.endDate != null ? { endDate: move(p.endDate) } : {}), ...(p.deadlineDate != null ? { deadlineDate: move(p.deadlineDate) } : {}) } as T;
}

// ── Dates and words ──────────────────────────────────────────────────────────

const dt = (iso: string) => new Date(iso + "T12:00:00Z");
/** "Mar 25" */
export const planDay = fmtIsoMonthDay;
/** "Thu, Mar 25" */
export const planWeekday = fmtIsoDay;
/** "Mar 25 to 28", or "Mar 25 to Apr 4" across a month. */
export const planSpan = fmtDaySpan;
const sundayOnOrBefore = (iso: string) => shiftIsoDay(iso, -isoWeekday(iso));
/** The last day of a week that starts on `startDay`, on or before a date (a Sunday for Monday weeks). */
const weekEndOnOrBefore = (iso: string, startDay: number) => shiftIsoDay(iso, -((isoWeekday(iso) - startDay + 8) % 7));
/** "Mar 25 to 28", or "Mar 25" for a single day. */
const spanOrDay = (from: string, to: string) => (from === to ? planDay(from) : planSpan(from, to));

// ── The scoring period ───────────────────────────────────────────────────────

/** The scoring periods a plan can build. Custom date ranges are typed in one by one, so they stay with the leagues that have no plan. */
export const PLAN_PERIOD_KINDS = PERIOD_KINDS.filter((k) => k.key !== "custom");

/**
 * The scoring period a plan builds on, from settings.schedule.period: the league's own, or the Monday week when none
 * is stored. Custom ranges do not fit a plan (the plan sets the dates), so a plan reads them as the Monday week too.
 */
export function planPeriod(v: unknown): PeriodSettings {
  const p = resolvePeriod(v);
  return p.kind === "custom" ? { ...DEFAULT_PERIOD } : { ...p, ranges: [] };
}
/** Weekly, semi-weekly and bi-weekly periods are cut from weeks that start on the league's day; daily and monthly are not. Week Starts On is asked only of these. */
export const weekBased = (p: Pick<PeriodSettings, "kind">) => p.kind === "weekly" || p.kind === "semiweekly" || p.kind === "biweekly";
/** The Monday week, the only period a plan built before Nov 17 2026. Its rules below are kept to the letter. */
const mondayWeek = (p: PeriodSettings) => p.kind === "weekly" && p.startDay === 1;
/** The weekday a plan's weeks start on: the league's for a week-based period, Monday for daily and monthly. */
const weekStartOf = (p: PeriodSettings) => (weekBased(p) ? p.startDay : 1);
const periodKey = (v: unknown) => { const p = planPeriod(v); return `${p.kind}:${weekStartOf(p)}:${p.kind === "semiweekly" ? p.splitDay : ""}`; };
/** True when two stored periods build the same plan (a start day only counts where the period has weeks). */
export const samePlanPeriod = (a: unknown, b: unknown): boolean => periodKey(a) === periodKey(b);
/**
 * The scoring period a league plays on while its settings are edited: the one it stores (custom periods included, which
 * a plan cannot pick, planPeriod) until another is picked. What the period-worded settings read.
 */
export const periodInForce = (picked: unknown, stored: unknown): PeriodSettings => (samePlanPeriod(picked, stored) ? resolvePeriod(stored) : resolvePeriod(picked));
/** What a plan calls one regular-season scoring period: a Week in a weekly league, else a Period (the Schedule tools' word). */
export const planUnit = (p: PeriodSettings): "Week" | "Period" => (p.kind === "weekly" ? "Week" : "Period");

/**
 * The last scored day for a Season End choice.
 *   Monday weeks  the last game, the Sunday before the final week, or a chosen date moved back to a Sunday (as always)
 *   other weeks   a playoff round is whole weeks on the league's day, so the season ends with its last full week: on
 *                 or before the last game, one week sooner to skip the final week, or on or before a chosen date
 *   daily, monthly  the last game, seven days sooner, or the chosen date itself
 */
function planEnd(o: SeasonPlanOptions, lastGame: string, p: PeriodSettings): string {
  if (mondayWeek(p)) return o.end === "last" ? lastGame : o.end === "skip" ? sundayOnOrBefore(shiftIsoDay(lastGame, -1)) : sundayOnOrBefore(o.endDate || lastGame);
  if (!weekBased(p)) return o.end === "last" ? lastGame : o.end === "skip" ? shiftIsoDay(lastGame, -7) : (o.endDate || lastGame);
  const last = weekEndOnOrBefore(lastGame, p.startDay);
  return o.end === "last" ? last : o.end === "skip" ? shiftIsoDay(last, -7) : weekEndOnOrBefore(o.endDate || lastGame, p.startDay);
}

type Slot = Omit<PlanWeek, "week">;
const slot = (from: string, to: string): Slot => ({ from, to, days: daysInSpan(from, to) });

/**
 * The regular season's scoring periods over the week blocks the playoffs left, and whether the first one is the short
 * run of opening days before the first full period (the Opening Days choice).
 *   weekly      the blocks themselves
 *   semiweekly  the blocks' weeks cut in two (periodWindows); the first period starts where the season does
 *   biweekly    the full weeks in pairs (periodWindows), after any days before the first full week
 *   daily, monthly  the days or calendar months between the first and last block (periodWindows); neither has opening days
 */
function regularSlots(p: PeriodSettings, blocks: readonly { from: string; to: string }[], openingDay: string): { reg: Slot[]; shortOpen: boolean } {
  if (!blocks.length) return { reg: [], shortOpen: false };
  if (p.kind === "weekly") {
    const reg = blocks.map((b) => ({ ...b, days: daysInSpan(b.from, b.to) }));
    return { reg, shortOpen: reg.length > 1 && reg[0].from === openingDay && reg[0].to !== shiftIsoDay(openingDay, 6) };
  }
  const from = blocks[0].from, to = blocks[blocks.length - 1].to;
  if (!weekBased(p)) return { reg: periodWindows(p, from, to).map((w) => slot(w.startsOn, w.endsOn)), shortOpen: false };
  const firstWeek = onOrAfterWeekday(from, p.startDay);
  let reg: Slot[], short: boolean;
  if (p.kind === "biweekly") {
    short = firstWeek > from;
    const lead = short ? [slot(from, firstWeek > to ? to : shiftIsoDay(firstWeek, -1))] : [];
    reg = [...lead, ...(firstWeek <= to ? periodWindows(p, firstWeek, to).map((w) => slot(w.startsOn, w.endsOn)) : [])];
  } else {
    const all = periodWindows(p, firstWeek > from ? shiftIsoDay(firstWeek, -7) : firstWeek, to).filter((w) => w.endsOn >= from);
    short = all.length > 0 && all[0].startsOn < from;
    reg = all.map((w) => slot(w.startsOn < from ? from : w.startsOn, w.endsOn));
  }
  return { reg, shortOpen: short && reg.length > 1 && reg[0].from === openingDay };
}

/**
 * The opening days before the first full scoring period, and that period's length: 4 and 7 for a Thursday Opening Day
 * and Monday weeks. No days when Opening Day starts a period, or when the period has no weeks (daily, monthly).
 */
function openingDaysOf(openingDay: string, p: PeriodSettings): { days: number; first: number } {
  if (!weekBased(p)) return { days: 0, first: 0 };
  const firstWeek = onOrAfterWeekday(openingDay, p.startDay);
  const weekOf = firstWeek > openingDay ? shiftIsoDay(firstWeek, -7) : firstWeek;
  // Three weeks of the league's periods from the week Opening Day is in; a bi-weekly league's opening days run to its first full week.
  const cut = periodWindows(p.kind === "biweekly" ? { ...p, kind: "weekly" as const } : p, weekOf, shiftIsoDay(weekOf, 20));
  const i = cut.findIndex((w) => w.startsOn <= openingDay && openingDay <= w.endsOn);
  if (i < 0) return { days: 0, first: 0 };
  const lead = cut[i].startsOn < openingDay;
  const next = p.kind === "biweekly" ? periodWindows(p, firstWeek, shiftIsoDay(firstWeek, 27))[0] : cut[lead ? i + 1 : i];
  return { days: lead ? daysInSpan(openingDay, cut[i].endsOn) : 0, first: next ? daysInSpan(next.startsOn, next.endsOn) : 0 };
}

// ── The builder ──────────────────────────────────────────────────────────────

export interface PlanWeek { week: number; from: string; to: string; days: number; joined?: "openingDays" | "allStar"; note?: string }
export interface PlanRound { round: number; name: string; short: string; from: string; to: string; weeks: number }
/** The playoff answers the plan reads (settings.playoffs). */
export interface PlanPlayoffs { teams?: number; weeksPerRound?: unknown; roundWeeks?: unknown; /** SP5: a toilet bowl that needs more rounds than the bracket gets its weeks after the Championship (with the plan's teamCount). */ toiletBowl?: unknown }
export interface SeasonPlan {
  frame: SeasonFrame;
  options: SeasonPlanOptions;
  /** The scoring period the regular season is cut into (planPeriod: the Monday week when the league stores none). */
  period: PeriodSettings;
  /**
   * The All-Star choice as this plan plays it, and the game days the break's scoring period has on its own. Null where
   * the choice does not apply: no published break, no matchups, or a period that leaves nothing to choose (a daily
   * league has no matchup on the break days; a bi-weekly or monthly period is long enough to play through them).
   */
  allStar: { choice: PlanAllStar; ownDays: number | null } | null;
  /** The regular-season scoring periods (weeks in a weekly league), the first one numbered 1. */
  regular: PlanWeek[];
  playoffs: PlanRound[];
  /** First and last scored days. */
  start: string;
  end: string;
  tradeDeadline: string;
  /** The first playoff day; with no playoffs, the day after the season ends (so the phase never reads Playoffs). */
  playoffsStart: string;
  /** In-season days nothing scores: before the start, a skipped All-Star week, after the end. */
  unscored: { from: string; to: string }[];
  allStarSkipped: { from: string; to: string } | null;
  /** The regular-season matchup windows (week 1 first). */
  windows: WeekWindow[];
  /** What settings.calendar takes from the plan. */
  calendar: { openingDay: string; tradeDeadline: string; playoffsStart: string; seasonEnd: string };
  /** Playoff rounds the bracket needs but the weeks could not hold. */
  missingRounds: number;
}

/**
 * Build the season backward from its last day.
 *   start   Opening Day, the first Monday after it, or a chosen date; `from` (a league set up mid-season) moves it
 *           to the first Monday on or after that day when later
 *   end     the last game, the Sunday before the final week, or a chosen date snapped to the Sunday on or before it
 *   weeks   Monday-to-Sunday blocks between them; the playoffs take the last blocks, round by round from the
 *           championship back (roundWeeksOf per round)
 *   special the short opening week joins the first full week or stands alone; the All-Star week joins the week after or before,
 *           stands alone, or is dropped (no matchup)
 * `h2h` false (roto and season points): no playoffs and no All-Star choice, the weeks only place the trade deadline.
 *
 * `period` (settings.schedule.period) is the scoring period of a head-to-head league; a league without matchups keeps
 * the Monday week, which only places its trade deadline. For a period other than the Monday week:
 *   weeks     start on the league's day (weekly, semi-weekly, bi-weekly), the playoff weeks included
 *   playoffs  whole weeks counted back from the last scored day, whatever the period (roundWeeksOf per round): the
 *             bracket engine plays a round as its weeks times seven days
 *   regular   the days before the playoffs, cut into the period by periodWindows
 *   opening   a daily or monthly league has no opening-days choice: each day is its own period, and March's days
 *             join April
 *   All-Star  semi-weekly keeps the four choices for the period the break starts in; a period left with no game day
 *             has no matchup, which is every break day in a daily league; bi-weekly and monthly play through it
 *   deadline  that many weeks (times seven days) before the regular season's last day
 * A chosen trade deadline date (options.deadlineDate) is the deadline when it falls in the regular season; a date
 * outside it is refused on save (seasonPlanProblem), and a plan built with one anyway keeps the weeks choice.
 */
export function buildSeasonPlan(optionsIn: Partial<SeasonPlanOptions> | null | undefined, playoffsIn: PlanPlayoffs | null | undefined, year: number, opts: { h2h?: boolean; from?: string | null; period?: unknown; teamCount?: number | null } = {}): SeasonPlan {
  const options = resolveSeasonPlan(optionsIn);
  const h2h = opts.h2h !== false;
  const period = h2h ? planPeriod(opts.period) : { ...DEFAULT_PERIOD };
  const weekStart = weekStartOf(period);
  const frame = seasonFrame(year);
  const OPEN = frame.openingDay, LAST = frame.lastGame;
  let start = options.start === "opening" ? OPEN : options.start === "skip" ? onOrAfterWeekday(OPEN, weekStart) : (options.startDate || OPEN);
  // A league set up mid-season starts after the day it is set up (SP11): its first period never begins already under way,
  // with the calendar locked from the start. `from` is that day (a rebuild passes the day before its Opening Day).
  if (opts.from && opts.from >= start) { const next = shiftIsoDay(opts.from, 1); start = weekBased(period) ? onOrAfterWeekday(next, weekStart) : next; }
  if (start < OPEN) start = OPEN;
  const end = planEnd(options, LAST, period);
  // Week blocks on the league's day. A daily or monthly league has no week of its own, so its playoff weeks are the
  // seven days that end on the last scored day, and the ones before them.
  const blocks = weeksBetween(start, end, weekBased(period) ? weekStart : (isoWeekday(end) + 1) % 7);

  // Playoffs from the end backward: the championship takes the last weeks, then each earlier round.
  const teams = h2h ? Math.max(0, Number(playoffsIn?.teams ?? 0) || 0) : 0;
  const mainRounds = playoffRoundCount(teams);
  // SP5: the toilet bowl plays losers-advance rounds beside the bracket and can need one more (6 teams outside a
  // 4-team field play 3 rounds to the bracket's 2); its extra rounds take the last weeks, after the Championship.
  const rounds = teams > 0 ? Math.max(mainRounds, bracketRoundCount(playoffsIn, opts.teamCount)) : 0;
  const playoffs: PlanRound[] = [];
  let missingRounds = 0;
  for (let r = rounds; r >= 1; r--) {
    const len = roundWeeksOf(playoffsIn, r);
    const take = blocks.splice(Math.max(0, blocks.length - len), len);
    if (!take.length) { missingRounds++; continue; }
    const name = r > mainRounds ? TOILET_BOWL_ROUND : playoffRoundName(r, teams);
    playoffs.unshift({ round: r, name, short: shortRound(name), from: take[0].from, to: take[take.length - 1].to, weeks: take.length });
  }

  const cut = regularSlots(period, blocks, OPEN);
  let reg = cut.reg;
  // The short opening week (or scoring period).
  const shortOpen = cut.shortOpen;
  if (shortOpen && options.openingDays === "combine") { reg[1] = { from: reg[0].from, to: reg[1].to, days: daysInSpan(reg[0].from, reg[1].to), joined: "openingDays" }; reg.shift(); }
  else if (shortOpen) reg[0].note = "Opening Days only";
  // The All-Star week: the four choices where the period is a week or half of one.
  let allStarSkipped: { from: string; to: string } | null = null;
  const asb = frame.allStarBreak;
  const choice = period.kind === "weekly" || period.kind === "semiweekly";
  const ai = asb && h2h && choice ? reg.findIndex((b) => b.from <= asb.from && b.to >= asb.from) : -1;
  let allStar: SeasonPlan["allStar"] = asb && h2h && choice ? { choice: options.allStar, ownDays: ai >= 0 ? gameDays(reg[ai], asb) : null } : null;
  if (asb && ai >= 0) {
    if (options.allStar === "after" && ai + 1 < reg.length) { reg[ai] = { from: reg[ai].from, to: reg[ai + 1].to, days: daysInSpan(reg[ai].from, reg[ai + 1].to), joined: "allStar" }; reg.splice(ai + 1, 1); }
    else if (options.allStar === "before" && ai > 0) { reg[ai - 1] = { from: reg[ai - 1].from, to: reg[ai].to, days: daysInSpan(reg[ai - 1].from, reg[ai].to), joined: "allStar" }; reg.splice(ai, 1); }
    else if (options.allStar === "skip") { allStarSkipped = { from: reg[ai].from, to: reg[ai].to }; reg.splice(ai, 1); }
    else { const g = gameDays(reg[ai], asb); reg[ai].note = `${g} game day${g === 1 ? "" : "s"}`; }
  }
  // A scoring period with no game day in it (it sits inside the break) has no matchup. A Monday week always has one.
  if (asb && h2h && !mondayWeek(period)) {
    const dead = reg.filter((b) => gameDays(b, asb) === 0);
    if (dead.length) {
      reg = reg.filter((b) => gameDays(b, asb) > 0);
      const from = allStarSkipped && allStarSkipped.from < dead[0].from ? allStarSkipped.from : dead[0].from;
      const to = allStarSkipped && allStarSkipped.to > dead[dead.length - 1].to ? allStarSkipped.to : dead[dead.length - 1].to;
      allStarSkipped = { from, to };
      // "Its own matchup" has nothing to play when the break's period is all break days: it is played as no matchup.
      if (allStar && allStar.ownDays === 0 && allStar.choice === "own") allStar = { ...allStar, choice: "skip" };
    }
  }
  const regular: PlanWeek[] = reg.map((b, i) => ({ week: i + 1, ...b }));

  const last = playoffs.length ? playoffs[playoffs.length - 1].to : regular.length ? regular[regular.length - 1].to : end;
  const first = regular.length ? regular[0].from : playoffs.length ? playoffs[0].from : start;
  const chosen = options.deadlineDate;
  const tradeDeadline = !regular.length ? first : chosen && deadlineInRegular(chosen, regular) ? chosen : planDeadline(regular, options.deadlineWeeks, period);
  const playoffsStart = playoffs.length ? playoffs[0].from : shiftIsoDay(last, 1);
  const unscored: { from: string; to: string }[] = [];
  if (first > OPEN) unscored.push({ from: OPEN, to: shiftIsoDay(first, -1) });
  if (allStarSkipped) unscored.push(allStarSkipped);
  if (last < LAST) unscored.push({ from: shiftIsoDay(last, 1), to: LAST });
  return {
    frame, options, period, allStar, regular, playoffs, start: first, end: last, tradeDeadline, playoffsStart, unscored, allStarSkipped,
    windows: regular.map((w) => ({ week: w.week, startsOn: w.from, endsOn: w.to })),
    calendar: { openingDay: first, tradeDeadline, playoffsStart, seasonEnd: last },
    missingRounds,
  };
}

/** The trade deadline for `weeks` weeks before the playoffs: the end of that regular week. `regular` must not be empty. */
export const deadlineFor = (regular: readonly { to: string }[], weeks: number): string => regular[Math.max(0, regular.length - weeks - 1)].to;
/**
 * The trade deadline of a plan: the end of the regular week that many weeks before the playoffs (deadlineFor). A league
 * on another scoring period counts the same weeks in days, back from the regular season's last day, and no sooner
 * than the end of its first period.
 */
function planDeadline(regular: readonly { to: string }[], weeks: number, period: PeriodSettings): string {
  if (period.kind === "weekly") return deadlineFor(regular, weeks);
  const day = shiftIsoDay(regular[regular.length - 1].to, -7 * weeks);
  return day < regular[0].to ? regular[0].to : day;
}

/** True when a chosen trade deadline date falls in the regular season, first scored day to last. */
const deadlineInRegular = (day: string, regular: readonly { from: string; to: string }[]): boolean => regular.length > 0 && day >= regular[0].from && day <= regular[regular.length - 1].to;

/** The Trade Deadline field's value for a chosen date; the weeks choices are their count ("3"). */
export const DEADLINE_ON_DATE = "date";
/**
 * The Trade Deadline field as the Season Calendar draws it: the weeks choices (deadlineChoices), then On a
 * Chosen Date, which names the date when one is chosen. `value` is the choice the plan holds.
 */
export function deadlineField(plan: SeasonPlan, opts: { playoffs: boolean }): { value: string; options: { value: string; label: string }[]; date: string | null; min: string | null; max: string | null } {
  const date = plan.options.deadlineDate && deadlineInRegular(plan.options.deadlineDate, plan.regular) ? plan.options.deadlineDate : null;
  return {
    value: date ? DEADLINE_ON_DATE : String(plan.options.deadlineWeeks),
    options: [...deadlineChoices(plan, opts).map((c) => ({ value: String(c.weeks), label: c.label })), { value: DEADLINE_ON_DATE, label: date ? `On a chosen date (${planDay(date)})` : "On a chosen date" }],
    date,
    min: plan.regular.length ? plan.regular[0].from : null,
    max: plan.regular.length ? plan.regular[plan.regular.length - 1].to : null,
  };
}
/**
 * The plan's choices after the Trade Deadline field changes: a weeks choice clears the chosen date; On a Chosen Date
 * starts from the date the plan plays today (`built.tradeDeadline`), so picking it moves nothing until a day is typed.
 */
export function withDeadlineChoice(options: SeasonPlanOptions, value: string, built: Pick<SeasonPlan, "tradeDeadline">): SeasonPlanOptions {
  const { deadlineDate: _date, ...rest } = options;
  if (value === DEADLINE_ON_DATE) return { ...rest, deadlineDate: options.deadlineDate ?? built.tradeDeadline };
  const weeks = Number(value);
  return { ...rest, deadlineWeeks: (DEADLINE_WEEK_CHOICES as readonly number[]).includes(weeks) ? weeks : options.deadlineWeeks };
}

/**
 * The Trade Deadline choices (W072), each naming what it counts back from and the date it lands on: "3 weeks before
 * the playoffs", or "before the season ends" without a bracket. The deadline moves no weeks, so the one
 * built plan gives every choice's date.
 */
export const deadlineChoices = (plan: SeasonPlan, opts: { playoffs: boolean }): { weeks: number; label: string }[] => DEADLINE_WEEK_CHOICES.map((n) => ({
  weeks: n,
  label: `${n} week${n === 1 ? "" : "s"} before the ${opts.playoffs ? "playoffs" : "season ends"}${plan.regular.length ? ` (${planDay(planDeadline(plan.regular, n, plan.period))})` : ""}`,
}));

/** Game days inside a week that holds the All-Star break: the week's days outside the break. */
const gameDays = (w: { from: string; to: string }, asb: { from: string; to: string }) => {
  let n = 0;
  for (let d = w.from; d <= w.to; d = shiftIsoDay(d, 1)) if (d < asb.from || d > asb.to) n++;
  return n;
};
/** The calendar row label for a round. */
function shortRound(name: string): string {
  if (name === "Championship") return "Champ";
  if (name === TOILET_BOWL_ROUND) return "Toilet";
  if (name === "Semifinals") return "Semis";
  if (name === "Quarterfinals") return "QF";
  const m = /^Round (\d+)$/.exec(name);
  return m ? `Rd ${m[1]}` : name;
}

/**
 * Why a plan cannot be saved, or null: dates outside the MLB season, a start after the end, or too few weeks for
 * at least one regular week plus every playoff round. Server and Season step run the same check.
 */
export function seasonPlanProblem(optionsIn: unknown, playoffsIn: PlanPlayoffs | null | undefined, year: number, opts: { h2h?: boolean; from?: string | null; period?: unknown; teamCount?: number | null } = {}): string | null {
  const shape = validateSeasonPlan(optionsIn);
  if (shape) return shape;
  const o = resolveSeasonPlan(optionsIn);
  const f = seasonFrame(year);
  const span = `the ${year} MLB season (${planSpan(f.openingDay, f.lastGame)})`;
  if (o.start === "custom" && (o.startDate! < f.openingDay || o.startDate! > f.lastGame)) return `The season start has to fall inside ${span}.`;
  if (o.end === "custom" && (o.endDate! < f.openingDay || o.endDate! > f.lastGame)) return `The season end has to fall inside ${span}.`;
  const plan = buildSeasonPlan(o, playoffsIn, year, opts);
  if (plan.regular.length === 0 && plan.playoffs.length === 0) return "The season has to start before it ends.";
  if (plan.regular.length === 0 || plan.missingRounds > 0) return `Too few weeks: leave at least one regular-season ${planUnit(plan.period) === "Week" ? "week" : "scoring period"} before the playoffs. Start earlier, end later, or use fewer playoff weeks.`;
  if (o.deadlineDate && !deadlineInRegular(o.deadlineDate, plan.regular)) return `The trade deadline has to fall in the regular season (${planSpan(plan.regular[0].from, plan.regular[plan.regular.length - 1].to)}).`;
  return null;
}

// ── Words for the Season step ────────────────────────────────────────────────

export interface SeasonPlanText {
  /** "Opening Day is a Thursday" */
  startNote: string;
  /** "Skip the opening days, start Mon, Mar 29" */
  skipLabel: string;
  /** Opening days before the first Monday; 0 when Opening Day is a Monday (no opening-days choice). */
  openingDays: number;
  /** "The 4 Opening Days" */
  openingDaysTitle: string;
  /** "Join them to the first full week (Week 1 runs 11 days)" */
  combineLabel: string;
  /** "No games Jul 12 to 15" */
  allStarNote: string;
  /** "Last game Sun, Sep 26" */
  endNote: string;
  /** The Season End card's skip choice: why contenders would skip it only where a bracket follows (W070). */
  skipEndLabel: string;
  /** The result line under each special-week card. */
  startLine: string;
  allStarLine: string;
  endLine: string;
  /**
   * The calendar header pieces. A guillotine league (W021) also has its cut periods and the last cut day, which the
   * header shows in place of the weeks and the playoffs. `deadline` is null in a league that makes no trades (W018).
   */
  summary: { regularWeeks: number; regularSpan: string; playoffWeeks: number; playoffSpan: string | null; deadline: string | null; periods?: number; lastCut?: string };
  /** Under the calendar when a bracketed season has too few regular weeks. */
  warning: string | null;
  /** What the plan calls a regular-season scoring period (planUnit). */
  unit: "Week" | "Period";
  /** What summary.regularWeeks counts in the calendar header: "regular weeks", or "regular periods" off the weekly period. */
  regularWord: string;
  /**
   * Whether Season Start offers "Skip the opening days". Not where Opening Day already starts one of the league's weeks
   * (a Thursday Opening Day and Thursday weeks): the choice would be Start on Opening Day again. The Monday week
   * always offers it, as it always did.
   */
  skipStartOffered: boolean;
  /** The Season Start choice to mark as chosen: the plan's own, or Opening Day for a stored skip that is not offered. */
  startChoice: PlanStart;
  /** The Opening Days choice that keeps them apart: "Their own short week". */
  ownLabel: string;
  /** Why the Season Start card has no Opening Days choice, where the scoring period leaves none (daily, monthly); else null. */
  startHint: string | null;
  /** The All-Star choices this scoring period offers, in order. Empty where it leaves none: allStarLine then says why. */
  allStarChoices: { key: PlanAllStar; label: string }[];
  /** The All-Star choice the plan plays (the one to mark as chosen). */
  allStarChoice: PlanAllStar;
  /** The Season End card's first choice: "Play through the last game", or the last full week where the league's weeks end sooner. */
  endLabel: string;
  /** The line under the calendar: how the periods run and what the row labels are. */
  calendarNote: string;
}

/**
 * Calendar options: a guillotine league's periods (guillotine.ts periodsFor), one per cut, each ending on its cut day;
 * `trades` false for a league that makes no trades (a best ball league, W018), which has no trade deadline to show.
 */
export interface PlanCalendarOptions { periods?: readonly DateRange[]; trades?: boolean }

/** The All-Star choices of a weekly league, and of a semi-weekly one (the period the break starts in is half a week). */
const ALL_STAR_WEEK: [PlanAllStar, string][] = [["after", "Join it to the week after (two-week matchup)"], ["before", "Join it to the week before (two-week matchup)"], ["own", "Its own one-week matchup"], ["skip", "No matchup that week"]];
const ALL_STAR_HALF: [PlanAllStar, string][] = [["after", "Join it to the scoring period after"], ["before", "Join it to the scoring period before"], ["own", "Its own short matchup"], ["skip", "No matchup in that scoring period"]];

export function seasonPlanText(plan: SeasonPlan, opts: PlanCalendarOptions = {}): SeasonPlanText {
  const f = plan.frame;
  const OPEN = f.openingDay, LAST = f.lastGame;
  const p = plan.period;
  const weekly = p.kind === "weekly";
  const unit = planUnit(p);
  // The Monday week words a one-day span and a day count as it always did; the other periods can be a single day.
  const span = mondayWeek(p) ? planSpan : spanOrDay;
  const days = (n: number) => `${n} day${n === 1 && !weekly ? "" : "s"}`;
  const firstStart = onOrAfterWeekday(OPEN, weekStartOf(p));
  const open = openingDaysOf(OPEN, p);
  const openingDays = open.days;
  const first = plan.regular[0];
  const asb = f.allStarBreak;
  const asbWeek = asb ? plan.regular.find((b) => b.from <= asb.from && b.to >= asb.from) : undefined;
  const skipped = plan.allStarSkipped;
  const lastTo = plan.end;
  const regEnd = plan.regular.length ? plan.regular[plan.regular.length - 1].to : plan.start;
  const playoffWeeks = plan.playoffs.reduce((n, r) => n + r.weeks, 0);
  const lastFullWeek = weekBased(p) && !mondayWeek(p) ? weekEndOnOrBefore(LAST, p.startDay) : LAST;
  const regularWeeks = plan.regular.length ? Math.floor(daysInSpan(plan.start, regEnd) / 7) : 0;
  const asbPeriod = asbWeek ? `${unit} ${asbWeek.week}: ${span(asbWeek.from, asbWeek.to)}, ${days(asbWeek.days)}` : "Falls in the playoffs.";
  const allStarLine = weekly
    ? (!asb ? "The weeks run straight through until MLB publishes the break."
      : skipped ? `${span(skipped.from, skipped.to)} not scored. The weeks on each side stay one week.`
      : asbPeriod)
    : !asb ? "The scoring periods run straight through until MLB publishes the break."
    : p.kind === "daily" ? (skipped ? `No matchups ${span(skipped.from, skipped.to)}: MLB plays no games on the break days.` : "Falls in the playoffs.")
    : p.kind === "semiweekly" ? (skipped ? `${span(skipped.from, skipped.to)} not scored.` : asbPeriod)
    : asbWeek ? `${asbPeriod}. A ${p.kind === "monthly" ? "monthly" : "two-week"} period plays through the break.` : asbPeriod;
  const skipStartOffered = mondayWeek(p) || firstStart > OPEN;
  const halfChoices = plan.allStar?.ownDays === 0 ? ALL_STAR_HALF.filter(([k]) => k !== "own") : ALL_STAR_HALF;
  return {
    startNote: `Opening Day is a ${DAY_NAMES[isoWeekday(OPEN)]}`,
    skipLabel: `Skip the opening days, start ${planWeekday(firstStart)}`,
    openingDays,
    openingDaysTitle: `The ${openingDays} Opening Day${openingDays === 1 ? "" : "s"}`,
    combineLabel: weekly ? `Join them to the first full week (Week 1 runs ${openingDays + 7} days)` : `Join them to the first full scoring period (Period 1 runs ${openingDays + open.first} days)`,
    allStarNote: asb ? `No games ${planSpan(asb.from, asb.to)}` : `MLB has not published the ${f.year} All-Star break`,
    endNote: `Last game ${planWeekday(LAST)}`,
    skipEndLabel: plan.playoffs.length ? "Skip the final week (contenders rest players)" : "Skip the final week",
    startLine: first ? `${unit} 1: ${span(first.from, first.to)}, ${days(first.days)}${plan.start > OPEN ? `. ${span(OPEN, shiftIsoDay(plan.start, -1))} not scored.` : ""}` : weekly ? "No regular-season weeks." : "No regular-season scoring periods.",
    allStarLine,
    endLine: `Season ends ${planDay(lastTo)}${lastTo < LAST ? `. ${span(shiftIsoDay(lastTo, 1), LAST)} not scored.` : "."}`,
    summary: {
      regularWeeks: plan.regular.length,
      regularSpan: planSpan(plan.start, regEnd),
      playoffWeeks,
      playoffSpan: plan.playoffs.length ? planSpan(plan.playoffs[0].from, plan.playoffs[plan.playoffs.length - 1].to) : null,
      deadline: opts.trades === false ? null : planDay(plan.tradeDeadline),
      ...(opts.periods?.length ? { periods: opts.periods.length, lastCut: planDay(opts.periods[opts.periods.length - 1].endsOn) } : {}),
    },
    warning: plan.playoffs.length === 0 ? null
      : weekly ? (plan.regular.length < FEW_REGULAR_WEEKS ? `Only ${plan.regular.length} regular-season weeks. Try fewer playoff teams or 1-week rounds.` : null)
      : regularWeeks < FEW_REGULAR_WEEKS ? `Only ${regularWeeks} week${regularWeeks === 1 ? "" : "s"} of regular season. Try fewer playoff teams or 1-week rounds.` : null,
    unit,
    regularWord: weekly ? "regular weeks" : "regular periods",
    skipStartOffered,
    startChoice: plan.options.start === "skip" && !skipStartOffered ? "opening" : plan.options.start,
    ownLabel: weekly ? "Their own short week" : "Their own short scoring period",
    startHint: p.kind === "daily" ? "Every day is its own scoring period, so the opening days need no choice."
      : p.kind === "monthly" ? "A month with fewer than two weeks of the season in it joins the month beside it, so the opening days need no choice." : null,
    allStarChoices: (!asb ? [] : weekly ? ALL_STAR_WEEK : p.kind === "semiweekly" ? halfChoices : []).map(([key, label]) => ({ key, label })),
    allStarChoice: plan.allStar?.choice ?? plan.options.allStar,
    endLabel: lastFullWeek < LAST ? `Play through the last full week, to ${planWeekday(lastFullWeek)}` : "Play through the last game",
    calendarNote: opts.periods?.length ? "Periods run in whole Monday to Sunday weeks. The label on the left of each row is that row's period."
      : mondayWeek(p) ? "Fantasy weeks run Monday to Sunday. The label on the left of each row is that row's fantasy week."
      : weekly ? `Fantasy weeks run ${DAY_NAMES[p.startDay]} to ${DAY_NAMES[(p.startDay + 6) % 7]}, the playoff weeks too. The label on the left of each row is the first fantasy week in that row.`
      : `Scoring periods: ${periodLabel(p)}. Playoff rounds run in whole weeks${weekBased(p) ? ` from ${DAY_NAMES[p.startDay]}` : ""}. The label on the left of each row is the first scoring period in that row.`,
  };
}

/**
 * The Season line for summaries: "22 weeks, Mar 25 to Sep 5, playoffs Sep 6 to 26, trade deadline Aug 15".
 * A league without matchups (roto, season points) reads "Mar 25 to Sep 26, trade deadline Aug 22". A league that
 * makes no trades (`trades` false, W018) has no trade deadline in it.
 */
export function seasonPlanLine(plan: SeasonPlan, opts: { matchups?: boolean; trades?: boolean } = {}): string {
  const t = seasonPlanText(plan, { trades: opts.trades }).summary;
  const deadline = t.deadline ? `, trade deadline ${t.deadline}` : "";
  if (opts.matchups === false) return `${planSpan(plan.start, plan.end)}${deadline}`;
  const unit = planUnit(plan.period) === "Week" ? "week" : "scoring period";
  return `${t.regularWeeks} ${unit}${t.regularWeeks === 1 ? "" : "s"}, ${t.regularSpan}${t.playoffSpan ? `, playoffs ${t.playoffSpan}` : ""}${deadline}`;
}

/**
 * The special-week choices as rule sentences (the Rules tab). `h2h` false leaves out the All-Star week, which only
 * moves matchups; `trades` false leaves out the trade deadline of a league that makes no trades (W018). `period` is
 * the league's scoring period (settings.schedule.period): a choice it leaves no room for is not a rule, so it is left out.
 */
export function seasonPlanSentences(optionsIn: unknown, opts: { h2h?: boolean; playoffs?: boolean; trades?: boolean; period?: unknown } = {}): string[] {
  const o = resolveSeasonPlan(optionsIn);
  const p = opts.h2h !== false ? planPeriod(opts.period) : { ...DEFAULT_PERIOD };
  const weekly = p.kind === "weekly", half = p.kind === "semiweekly";
  const out: string[] = [];
  if (o.start === "skip") out.push(`The season starts the first ${DAY_NAMES[weekStartOf(p)]}; the opening days are not scored`);
  else if (o.start === "custom" && o.startDate) out.push(`The season starts ${planDay(o.startDate)}`);
  else if (opts.h2h !== false && weekly) out.push(o.openingDays === "combine" ? "The opening days join the first full week" : "The opening days are their own short week");
  else if (opts.h2h !== false && weekBased(p)) out.push(o.openingDays === "combine" ? "The opening days join the first full scoring period" : "The opening days are their own short scoring period");
  if (opts.h2h !== false && weekly) out.push(o.allStar === "after" ? "The All-Star break joins the week after" : o.allStar === "before" ? "The All-Star break joins the week before" : o.allStar === "own" ? "The All-Star week is its own matchup" : "No matchup in the All-Star week");
  else if (opts.h2h !== false && half) out.push(o.allStar === "after" ? "The scoring period the All-Star break starts in joins the one after" : o.allStar === "before" ? "The scoring period the All-Star break starts in joins the one before" : o.allStar === "own" ? "The scoring period the All-Star break starts in is its own matchup when it has a game day" : "No matchup in the scoring period the All-Star break starts in");
  else if (opts.h2h !== false && p.kind === "daily") out.push("No matchups on the All-Star break days");
  if (o.end === "skip") out.push("The final week is not scored");
  else if (o.end === "custom" && o.endDate) out.push(`The season ends ${planDay(planEnd(o, o.endDate, p))}`);
  else out.push(weekBased(p) && p.startDay !== 1 ? "The season plays through its last full week" : "The season plays through the last game");
  if (opts.trades !== false) out.push(o.deadlineDate ? `The trade deadline is ${planDay(o.deadlineDate)}` : `The trade deadline is ${o.deadlineWeeks} week${o.deadlineWeeks === 1 ? "" : "s"} before the ${opts.playoffs === false ? "season ends" : "playoffs"}`);
  return out;
}

/** True while a plan can still change: before the league's Opening Day (the server also checks no week is scored). */
export const planOpenOn = (calendar: { openingDay: string }, today: string) => today < calendar.openingDay;

// ── The Season step's playoff fields ─────────────────────────────────────────

/** Championship Weeks: the last round's length. */
export const championshipWeeks = (p: PlanPlayoffs | null | undefined) => roundWeeksOf(p, Math.max(1, playoffRoundCount(Number(p?.teams ?? 0))));

/**
 * The playoffs section after Playoff Teams, Weeks per Round or Championship Weeks changes. Weeks per Round sets every
 * round but the championship; Championship Weeks sets the last; a new bracket size keeps both. roundWeeks is left out
 * when every round runs the weeks per round, so a standard bracket saves as it always did.
 */
export function withPlayoffWeeks<T extends PlanPlayoffs>(p: T, patch: { teams?: number; weeksPerRound?: number; championship?: number }): T & { teams: number; weeksPerRound: number; roundWeeks?: number[] } {
  const teams = patch.teams ?? Number(p.teams ?? 0);
  const wpr = patch.weeksPerRound ?? weeksPerRoundOf(p);
  const champ = patch.championship ?? championshipWeeks(p);
  const n = playoffRoundCount(teams);
  type Out = T & { teams: number; weeksPerRound: number; roundWeeks?: number[] };
  const { roundWeeks: _old, ...rest } = p as T & { roundWeeks?: unknown };
  const base = { ...rest, teams, weeksPerRound: wpr };
  if (n === 0) return base as unknown as Out;
  const lens = Array.from({ length: n }, (_, i) => (i === n - 1 ? champ : patch.weeksPerRound != null ? wpr : roundWeeksOf(p, i + 1)));
  return (lens.every((x) => x === wpr) ? base : { ...base, roundWeeks: lens }) as unknown as Out;
}

/**
 * The playoffs after the bracket size changes (Playoff Teams, the team count, the scoring format): the final keeps its
 * length and the other rounds run the weeks per round. No bracket keeps the old lengths for when one comes back.
 */
export function resizePlayoffs<T extends PlanPlayoffs>(p: T, teams: number): T & { teams: number } {
  if (teams < 2) return { ...p, teams };
  const list = Array.isArray(p.roundWeeks) ? p.roundWeeks : [];
  const champ = Number(p.teams ?? 0) >= 2 ? championshipWeeks(p) : Number(list[list.length - 1]) || undefined;
  return withPlayoffWeeks({ ...p, roundWeeks: undefined }, { teams, ...(champ ? { championship: champ } : {}) });
}

/** True when a round before the final runs other than the weeks per round (Playoff Round Lengths is in use). */
export function perRoundLengths(p: PlanPlayoffs | null | undefined): boolean {
  const n = playoffRoundCount(Number(p?.teams ?? 0));
  const wpr = weeksPerRoundOf(p);
  return Array.from({ length: Math.max(0, n - 1) }, (_, i) => roundWeeksOf(p, i + 1)).some((x) => x !== wpr);
}

/**
 * The playoffs with one round set to `weeks` (Playoff Round Lengths). roundWeeks is left out when every round runs the
 * weeks per round, the same normalization withPlayoffWeeks does.
 */
export function withRoundWeeks<T extends PlanPlayoffs>(p: T, round: number, weeks: number): T & { teams: number; weeksPerRound: number; roundWeeks?: number[] } {
  const teams = Number(p.teams ?? 0);
  const wpr = weeksPerRoundOf(p);
  const lens = Array.from({ length: playoffRoundCount(teams) }, (_, i) => (i + 1 === round ? weeks : roundWeeksOf(p, i + 1)));
  const { roundWeeks: _old, ...rest } = p as T & { roundWeeks?: unknown };
  const base = { ...rest, teams, weeksPerRound: wpr };
  return (lens.every((x) => x === wpr) ? base : { ...base, roundWeeks: lens }) as unknown as T & { teams: number; weeksPerRound: number; roundWeeks?: number[] };
}

// ── The calendar ─────────────────────────────────────────────────────────────

/** How a calendar day is painted. */
export type PlanDayKind = "out" | "pre" | "off" | "ra" | "rb" | "po" | "po2" | "nog";
/** A calendar day. `cut` marks a guillotine period's last day, when its lowest team is cut (W021). */
export interface PlanDay { date: string; day: number; kind: PlanDayKind; marker: "open" | "asg" | "last" | null; deadline: boolean; cut: boolean; title: string }
export interface PlanRow { label: string; playoff: boolean; days: (PlanDay | null)[] }
export interface PlanMonth { name: string; rows: PlanRow[] }
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * The season as MLB-style month grids, Monday to Sunday. Each row's label is the fantasy week that owns its days
 * inside the month (Wk N, a playoff round, or Off); each day says how it is painted and carries its tooltip. A
 * guillotine league's calendar (W021) is laid out by its periods instead: rows P1 to Pn, and each period's last day a cut.
 * A league off the weekly scoring period labels a row with the first period in it (P1 to Pn, Period N in the tooltip).
 */
export function seasonMonths(plan: SeasonPlan, opts: PlanCalendarOptions = {}): PlanMonth[] {
  const f = plan.frame;
  const OPEN = f.openingDay, LAST = f.lastGame, ASG = f.allStarGame;
  const asb = f.allStarBreak;
  type Block = { from: string; to: string; playoff: boolean; shade: PlanDayKind; label: string; name: string; cut: string | null };
  const weekUnit = planUnit(plan.period) === "Week";
  // A one-day period (a daily league) names its day, not a span.
  const span = weekUnit ? planSpan : spanOrDay;
  const blocks: Block[] = opts.periods?.length
    ? opts.periods.map((p, i) => ({ from: p.startsOn, to: p.endsOn, playoff: false, shade: i % 2 ? "rb" : "ra", label: `P${i + 1}`, name: `Period ${i + 1}`, cut: p.endsOn }))
    : [
      ...plan.regular.map((w, i): Block => ({ from: w.from, to: w.to, playoff: false, shade: i % 2 ? "rb" : "ra", label: `${weekUnit ? "Wk " : "P"}${w.week}`, name: `${weekUnit ? "Wk" : "Period"} ${w.week}`, cut: null })),
      ...plan.playoffs.map((p, i): Block => ({ from: p.from, to: p.to, playoff: true, shade: i % 2 ? "po2" : "po", label: p.short, name: p.short, cut: null })),
    ];
  const blockOf = (x: string) => blocks.find((b) => x >= b.from && x <= b.to);
  const td = plan.regular.length && opts.trades !== false ? plan.tradeDeadline : null;
  const inSeason = (x: string) => x >= OPEN && x <= LAST;
  const firstMonth = Math.min(dt(OPEN).getUTCMonth(), dt(plan.start).getUTCMonth());
  const lastMonth = Math.max(dt(LAST).getUTCMonth(), dt(plan.end).getUTCMonth());
  const year = f.year;
  const out: PlanMonth[] = [];
  for (let m = firstMonth; m <= lastMonth; m++) {
    const first = new Date(Date.UTC(year, m, 1, 12)).toISOString().slice(0, 10);
    const lastDay = new Date(Date.UTC(year, m + 1, 0, 12)).toISOString().slice(0, 10);
    let day = shiftIsoDay(first, -((isoWeekday(first) + 6) % 7));
    const rows: PlanRow[] = [];
    while (day <= lastDay) {
      let label = "", playoff = false;
      for (let k = 0; k < 7; k++) {
        const x = shiftIsoDay(day, k);
        if (x >= first && x <= lastDay) { const b = blockOf(x); if (b) { label = b.label; playoff = b.playoff; break; } }
      }
      if (!label && inSeason(shiftIsoDay(day, 3))) label = "Off";
      const days: (PlanDay | null)[] = [];
      for (let k = 0; k < 7; k++) {
        const x = shiftIsoDay(day, k);
        if (x < first || x > lastDay) { days.push(null); continue; }
        const b = blockOf(x);
        let kind: PlanDayKind = !b ? (inSeason(x) ? "off" : "pre") : b.shade;
        if (asb && x >= asb.from && x <= asb.to) kind = "nog";
        const marker = x === OPEN ? "open" : x === ASG ? "asg" : x === LAST ? "last" : null;
        const cut = !!b && x === b.cut;
        const title = !b ? (inSeason(x) ? "Not scored" : "No MLB games")
          : `${b.name}, ${span(b.from, b.to)}${cut ? ", cut day" : ""}${x === td ? ", trade deadline" : ""}${marker === "open" ? ", Opening Day" : marker === "asg" ? ", All-Star Game" : marker === "last" ? ", last MLB game" : ""}`;
        days.push({ date: x, day: dt(x).getUTCDate(), kind, marker, deadline: x === td, cut, title });
      }
      rows.push({ label, playoff, days });
      day = shiftIsoDay(day, 7);
    }
    out.push({ name: MONTH_NAMES[m], rows });
  }
  return out;
}

/** A key in the calendar's legend: a day kind, a marker, the trade deadline or a guillotine cut day. */
export type LegendKey = "regular" | "cut" | "playoffs" | "allStar" | "notScored" | "noGames" | "deadline" | "open" | "asg" | "last";
const LEGEND: [LegendKey, string][] = [
  ["regular", "Regular-Season Weeks (Shades Alternate)"], ["cut", "Cut Day"], ["playoffs", "Playoffs"], ["allStar", "All-Star Break"], ["notScored", "Not Scored"], ["noGames", "No MLB Games"],
  ["deadline", "Trade Deadline"], ["open", "Opening Day"], ["asg", "All-Star Game"], ["last", "Last Game"],
];
/** The shaded blocks' key on a guillotine league's calendar, where the blocks are its cut periods (W021). */
const CUT_PERIODS_LABEL = "Cut Periods";
/** The shaded blocks' key where the regular season is cut into another scoring period than the week. */
const REGULAR_PERIODS_LABEL = "Regular-Season Periods (Shades Alternate)";
const KIND_KEY: Record<PlanDayKind, LegendKey | null> = { out: null, ra: "regular", rb: "regular", po: "playoffs", po2: "playoffs", nog: "allStar", off: "notScored", pre: "noGames" };

/**
 * The legend keys for what the calendar paints (W110): its day kinds, its markers and the deadline, in one fixed order.
 * A guillotine calendar's shaded blocks are its cut periods, keyed Cut Periods, and its cut days are keyed (W021).
 * `unit` Period (a league off the weekly scoring period) keys the shaded blocks as periods.
 */
export function calendarLegend(months: PlanMonth[], unit: "Week" | "Period" = "Week"): { key: LegendKey; label: string }[] {
  const used = new Set<LegendKey>();
  for (const m of months) for (const r of m.rows) for (const d of r.days) {
    if (!d) continue;
    const k = KIND_KEY[d.kind];
    if (k) used.add(k);
    if (d.marker) used.add(d.marker);
    if (d.deadline) used.add("deadline");
    if (d.cut) used.add("cut");
  }
  return LEGEND.filter(([k]) => used.has(k)).map(([key, label]) => ({ key, label: key !== "regular" ? label : used.has("cut") ? CUT_PERIODS_LABEL : unit === "Period" ? REGULAR_PERIODS_LABEL : label }));
}

// ── Applying a plan to a league's settings ───────────────────────────────────

/** The settings sections a plan writes and reads. */
export interface PlannedSections { schedule?: any; calendar?: any; playoffs?: any; scoring?: any }

/**
 * A league's settings with its plan applied: settings.calendar takes the plan's Opening Day, trade deadline,
 * playoff start and Season Ends; the regular-season windows come back for the schedule. Null when the settings
 * carry no plan (a league that keeps the schedule it stored). Throws nothing: a problem comes back as `problem`.
 * A head-to-head league's windows are cut into its scoring period (settings.schedule.period), which is read, never written.
 */
export function applySeasonPlan(sections: PlannedSections, year: number, opts: { from?: string | null; /** The league's teams, for a toilet bowl's weeks (SP5). */ teamCount?: number | null } = {}): { problem: string } | { sections: PlannedSections; plan: SeasonPlan } | null {
  const raw = sections.schedule?.plan;
  if (raw == null) return null;
  const format = sections.scoring?.format;
  const h2h = format === "h2h_categories" || format === "h2h_points";
  const period = sections.schedule?.period;
  const problem = seasonPlanProblem(raw, sections.playoffs, year, { h2h, from: opts.from, period, teamCount: opts.teamCount });
  if (problem) return { problem };
  const plan = buildSeasonPlan(raw, sections.playoffs, year, { h2h, from: opts.from, period, teamCount: opts.teamCount });
  return {
    plan,
    sections: { ...sections, schedule: { ...sections.schedule, plan: resolveSeasonPlan(raw) }, calendar: { ...(sections.calendar ?? {}), ...plan.calendar } },
  };
}

/** The four dates a plan writes to settings.calendar; the League Calendar shows them but they change only in the plan. */
export const PLAN_CALENDAR_KEYS = ["openingDay", "tradeDeadline", "playoffsStart", "seasonEnd"] as const;

type PlanBuildOpts = { from?: string | null; teamCount?: number | null };

/**
 * The plan as the league plays it today, which is what the Season Calendar opens on: the
 * stored choices, and where the stored calendar holds another trade deadline than those choices give (an import wrote
 * Fantrax's date after the plan was saved), that date as the plan's chosen one. So the page shows the deadline trades
 * really stop on, and the next plan save keeps it. A league with no plan yet reads the standard plan the same way,
 * which keeps a deadline it stored before it had one. A date the plan cannot hold (outside the regular season) is left
 * out.
 */
export function planInForce(sections: PlannedSections, year: number, opts: PlanBuildOpts = {}): SeasonPlanOptions {
  const options = resolveSeasonPlan(sections.schedule?.plan ?? DEFAULT_SEASON_PLAN);
  const stored = sections.calendar?.tradeDeadline;
  if (options.deadlineDate || !isIso(stored)) return options;
  const withPlan = (plan: SeasonPlanOptions): PlannedSections => ({ ...sections, schedule: { ...(sections.schedule ?? {}), plan } });
  const own = applySeasonPlan(withPlan(options), year, opts);
  if (!own || "problem" in own || own.plan.tradeDeadline === stored) return options;
  const dated: SeasonPlanOptions = { ...options, deadlineDate: stored };
  const held = applySeasonPlan(withPlan(dated), year, opts);
  return held && !("problem" in held) ? dated : options;
}

/**
 * A planned league's settings after an import brought dates: the imported trade deadline becomes the
 * plan's chosen date, and the plan writes the calendar again (the import may have changed the playoffs too), so the
 * Season Calendar, Key Dates and the trade window agree and a later save keeps the date. The season still starts on
 * the plan's first scored day, never on a host's date before it (SE5). An imported deadline outside the plan's regular
 * season is left out: the plan keeps the choice it had. A league with no plan comes back as it was.
 */
export function planAfterImport(sections: PlannedSections, imported: { tradeDeadline?: unknown } | null | undefined, year: number, opts: PlanBuildOpts = {}): PlannedSections {
  if (sections.schedule?.plan == null) return sections;
  const base = resolveSeasonPlan(sections.schedule.plan);
  const tries: SeasonPlanOptions[] = isIso(imported?.tradeDeadline) ? [{ ...base, deadlineDate: imported!.tradeDeadline as string }, base] : [base];
  for (const plan of tries) {
    const out = applySeasonPlan({ ...sections, schedule: { ...sections.schedule, plan } }, year, opts);
    if (out && !("problem" in out)) return out.sections;
  }
  return sections;
}

/**
 * The League Calendar after Reset to Defaults: every date cleared, except that a planned league before its
 * season keeps the four dates its plan owns. Cleared, they fell back to the stock defaults while the page went on
 * showing the plan's.
 */
export function calendarAfterReset<T extends Record<string, unknown>>(calendar: T | null | undefined, planned: boolean): Partial<T> {
  if (!planned || !calendar) return {};
  return Object.fromEntries(PLAN_CALENDAR_KEYS.filter((k) => calendar[k] != null).map((k) => [k, calendar[k]])) as Partial<T>;
}
