/**
 * What a hosted league's screens say in the offseason where they would otherwise draw an empty table. Two pieces, both pure, read by the website's desktop and
 * phone pages alike:
 *
 *   noScheduleCard     the Matchups tab with no schedule: one card that says when the matchups show, the key dates up
 *                      to the season's start (the league's own calendar: Keeper Deadline, Draft, Season Start), and,
 *                      for whoever may build the schedule, the commissioner's row.
 *   teamViewOffseason  a My Team view with nothing to show in the offseason (Team Log, Schedule, Trends, a last-days
 *                      window, Projections' days ahead, Splits and Statcast on a season not yet played): what the view
 *                      will show, the day it starts and the views that have something now.
 *
 * Every date comes from the league's calendar (calendar.ts keyDates, the dates the season plan and the draft write
 * there) and MLB's published season (calendar.ts seasonFrame); whether the draft is still ahead is preDraft.ts
 * draftPending. Nothing here is a date of its own.
 */
import { DAY_SHORT, etDate, fmtIsoDay, fmtIsoMonthDay, fmtWhenEt, shiftIsoDay, isoWeekday } from "./etTime";
import { SCORING_VALUE_LABEL, rulesAreSet, type ScoringFormat } from "./setup";
import { calendarOptsOf, keyDates, resolveCalendar, seasonFrame, type KeyDateUses, type LeagueCalendar } from "./calendar";
import { draftPending } from "./preDraft";
import { periodOf } from "./scoringPeriods";
import { providerName } from "./oldHost";
import type { TeamDayRange } from "./teamDayRange";
import { plural } from "../words";

/** The tag a screen carries while the league is in Offseason Mode. */
export const OFFSEASON_TAG = "Offseason";

// ── The Matchups tab with no schedule ──────────────────────────────

/** The key dates the card shows, in the calendar's order: the ones that come before the first matchup. */
const LEAD_UP_KEYS = ["keeperDeadline", "draftDate", "openingDay"] as const;
type LeadUpKey = (typeof LEAD_UP_KEYS)[number];

export interface LeadUpDate {
  key: LeadUpKey;
  /** "Mar 1" */
  day: string;
  /** "Keeper Deadline", the Key Dates label. */
  label: string;
  /** "Mon · 86 days" */
  when: string;
}

export interface NoScheduleCard {
  /** "Offseason" in Offseason Mode; nothing in Season Mode. */
  tag: string | null;
  title: string;
  body: string;
  dates: LeadUpDate[];
  /** The commissioner's row, only for a viewer who may build the schedule. */
  commissioner: { line: string; action: string } | null;
}

export interface NoScheduleFacts {
  league: { kind?: string | null; state?: string | null; seasonYear: number | string; mode?: string | null; settings?: any };
  /** keyDateUses(league) (leagueType.ts): the parts of the season the league uses. */
  uses: KeyDateUses;
  /** The league's drafts (the league read's `drafts`), for draftPending. */
  drafts: readonly { status: string }[] | null | undefined;
  /** The league's teams, each with its manager's user id when one has claimed it. */
  teams: readonly { userId?: string | null }[];
  today: string;
  offseason: boolean;
  /** The viewer has a team here ("Your first matchup"). */
  hasTeam: boolean;
  /** The viewer may build the schedule: the league read's isCommissioner, which the schedule routes check. */
  canBuild: boolean;
}

const weekdayOf = (iso: string) => DAY_SHORT[isoWeekday(iso)];
const awayText = (days: number) => (days === 0 ? "today" : plural(days, "day"));

/** The commissioner's row: how many teams have a manager, since the matchups are best built on a full league. */
export function buildScheduleLine(teams: readonly { userId?: string | null }[], unit: string): string {
  const managed = teams.filter((t) => !!t.userId).length;
  return managed >= teams.length
    ? `Every team has a manager. Build the ${unit} matchups any time.`
    : `Build the ${unit} matchups once the league is full. ${managed} of ${plural(teams.length, "team")} ${managed === 1 ? "has" : "have"} a manager.`;
}

/** "Your first matchup shows here when the season starts on Fri, Mar 26.", or once the schedule is built. */
export function matchupsShowLine(f: Pick<NoScheduleFacts, "league" | "uses" | "today" | "hasTeam">): string {
  const cal = resolveCalendar(f.league.settings?.calendar as LeagueCalendar | undefined, Number(f.league.seasonYear), f.league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(f.uses));
  const first = f.hasTeam ? "Your first matchup shows" : "The first matchups show";
  const when = cal.openingDay > f.today ? ` when the season starts on ${fmtIsoDay(cal.openingDay)}` : " once it is built";
  return `${first} here${when}.`;
}

/** The Matchups tab's one card while the league has no schedule. */
export function noScheduleCard(f: NoScheduleFacts): NoScheduleCard {
  const seasonYear = Number(f.league.seasonYear);
  const cal = resolveCalendar(f.league.settings?.calendar as LeagueCalendar | undefined, seasonYear, f.league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(f.uses));
  const draftAhead = f.uses.draft !== false && draftPending(f.league.state, f.drafts);
  // The dates still ahead, the draft's only while a draft is: a league that drafted keeps its date in Key Dates.
  const dates: LeadUpDate[] = keyDates(cal, f.today, f.uses)
    .filter((k): k is typeof k & { key: LeadUpKey } => (LEAD_UP_KEYS as readonly string[]).includes(k.key) && !k.past && (k.key !== "draftDate" || draftAhead))
    .map((k) => ({ key: k.key, day: fmtIsoMonthDay(k.date), label: k.label, when: `${weekdayOf(k.date)} · ${awayText(k.daysAway)}` }));
  const unit = periodOf(f.league.settings).kind === "weekly" ? "weekly" : "";
  const schedule = unit ? `${unit} schedule` : "schedule";
  const who = draftAhead ? `The commissioner builds the ${schedule} after the draft.` : `The commissioner has not built the ${schedule} yet.`;
  return {
    tag: f.offseason ? OFFSEASON_TAG : null,
    title: "No Schedule Yet",
    body: `${who} ${matchupsShowLine(f)}`,
    dates,
    commissioner: f.canBuild ? { line: buildScheduleLine(f.teams, unit || "season's"), action: "Build Schedule" } : null,
  };
}

/** One line of the desktop card's table: what has to happen before the first matchup, where it stands and its date. */
export interface ScheduleStep { key: "rules" | "keepers" | "seats" | "schedule" | "draft" | "start"; label: string; status: string; tone: "done" | "open" | "missing"; detail: string; /** "Sat, Mar 13", or null. */ date: string | null }

/**
 * The steps to a league's first matchup, over the same facts as noScheduleCard: its rules, its
 * keepers, its managers, the schedule, the draft and the season's start. A step the league does not use has no line.
 */
export function scheduleSteps(f: Omit<NoScheduleFacts, "drafts"> & { drafts: readonly { status: string; scheduledAt?: string | null }[] | null | undefined }): ScheduleStep[] {
  const s = f.league.settings ?? {};
  const cal = resolveCalendar(s.calendar as LeagueCalendar | undefined, Number(f.league.seasonYear), f.league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(f.uses));
  const dateOf = (key: LeadUpKey) => keyDates(cal, f.today, f.uses).find((k) => k.key === key)?.date ?? null;
  const day = (iso: string | null) => (iso ? fmtIsoDay(iso) : null);
  const claimed = f.teams.filter((t) => !!t.userId).length;
  const full = f.teams.length > 0 && claimed >= f.teams.length;
  const weekly = periodOf(s).kind === "weekly";
  const keepers = Number(s.keepers?.count ?? 0);
  const rules = rulesAreSet(s);
  const steps: ScheduleStep[] = [
    { key: "rules", label: "Rules", status: rules ? "Done" : "Not set", tone: rules ? "done" : "missing", detail: SCORING_VALUE_LABEL[s.scoring?.format as ScoringFormat] ?? "Scoring and roster spots", date: null },
  ];
  if (f.uses.keepers) steps.push({ key: "keepers", label: "Keepers", status: keepers > 0 ? "Done" : "Not set", tone: keepers > 0 ? "done" : "missing", detail: keepers > 0 ? `${plural(keepers, "keeper")} per team` : "Each team keeps its players", date: day(dateOf("keeperDeadline")) });
  steps.push({ key: "seats", label: "Teams Claimed", status: full ? "Done" : `${claimed} of ${f.teams.length}`, tone: full ? "done" : "open", detail: full ? "Every team has a manager" : "Open teams still get a schedule", date: null });
  steps.push({ key: "schedule", label: "Schedule", status: "Not built", tone: "missing", detail: weekly ? "Weekly matchups" : "Season matchups", date: null });
  if (draftPending(f.league.state, f.drafts)) {
    const at = (f.drafts ?? []).find((d) => d.status !== "complete" && d.status !== "cancelled" && d.scheduledAt)?.scheduledAt ?? null;
    steps.push({ key: "draft", label: "Draft", status: at ? "Scheduled" : "Not scheduled", tone: at ? "done" : "missing", detail: at ? fmtWhenEt(at, { hour: "numeric", minute: "2-digit" }) : "No start time yet", date: day(at ? etDate(Date.parse(at)) : f.uses.draft ? dateOf("draftDate") : null) });
  }
  steps.push({ key: "start", label: "Season Start", status: cal.openingDay > f.today ? "Next" : "Started", tone: "open", detail: "Week 1 matchups open here", date: day(cal.openingDay) });
  return steps;
}

// ── My Team's views in the offseason ───────────────────────────────

/** Where a link in an offseason state goes: another view, the same view's full season, or League History. */
export type OffseasonLinkTo = "stats" | "proj" | "season" | "history";
export interface OffseasonLink { to: OffseasonLinkTo; label: string }

export interface TeamViewOffseason {
  title: string;
  body: string;
  links: OffseasonLink[];
}

export interface TeamViewFacts {
  /** The view's registry key (client teamViews.ts): stats, log, pergame, splits, trends, statcast, proj, sched, ... */
  view: string;
  /** The period's range; a view whose choice is an option (Splits, Statcast, Schedule) reads the day: span 1. */
  range: TeamDayRange;
  /** The date on view. */
  date: string;
  /** The league is in Offseason Mode. Nothing here applies in Season Mode. */
  offseason: boolean;
  /** The league's next first scored day (nextSeasonStart), for "starts on Wed, Mar 24". */
  seasonStart: string | null;
  /** The season the Stats view shows in the offseason (its full-season period), for "See 2026 Stats". */
  statsSeason: number;
  /** The season Projections' full-season period projects ("2027"), or null where it is not the coming season. */
  projSeason: number | null;
  /** The view's own full-season period, for a last-days window ("2026 Season"); null where it has none. */
  seasonLabel: string | null;
  /** The page can open League History. */
  history: boolean;
  /** The Team Log's answer for the period (team-day `log`); undefined until it loads. */
  log?: { days: number; hitters: readonly unknown[]; pitchers: readonly unknown[]; bench?: { hitters?: readonly unknown[]; pitchers?: readonly unknown[] } | null } | null;
  /** The season the Team Log's period reads (a past season's year, or the offseason Season's). */
  logSeason?: number | null;
  /** Where the league came from (settings.importedFrom): its host and the first season it played here. */
  importedFrom?: { provider?: unknown; season?: unknown } | null;
  /** The season a Splits or Statcast answer read (team-day `view.meta.season`); undefined until it loads. */
  cellSeason?: number | null;
}

/**
 * The league's next first scored day: its Season Start while that is ahead, else next season's (the calendar's default,
 * MLB's published Opening Day), for a league still on a season already under way or played. Null with neither.
 */
export function nextSeasonStart(league: { seasonYear: number | string; settings?: any; mode?: string | null }, today: string): string | null {
  const year = Number(league.seasonYear);
  const mode = league.mode === "postseason" ? "postseason" : "season";
  const own = resolveCalendar(league.settings?.calendar, year, mode).openingDay;
  if (own > today) return own;
  const next = resolveCalendar(null, year + 1, mode).openingDay;
  return next > today ? next : null;
}

/** True when any MLB regular-season day falls between `from` and `to` (inclusive), by MLB's published seasons. */
export function mlbGamesBetween(from: string, to: string): boolean {
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const f = seasonFrame(y);
    if (from <= f.lastGame && to >= f.openingDay) return true;
  }
  return false;
}

/** The days a period's lines cover, where the calendar alone says whether they hold games; null for a whole season. */
function periodDays(view: string, range: TeamDayRange, date: string): { from: string; to: string } | null {
  // Schedule reads the seven days from the date, whatever its option.
  if (view === "sched") return { from: date, to: shiftIsoDay(date, 6) };
  if (range.kind === "stats" && typeof range.span === "number" && range.span > 1) return { from: shiftIsoDay(date, -(range.span - 1)), to: date };
  // Stats' Today reads the one day on view (an option view's span 1 reads a season, not the day).
  if (view === "stats" && range.kind === "stats" && range.span === 1) return { from: date, to: date };
  if (range.kind === "proj") {
    if (range.proj === "today") return { from: date, to: date };
    if (range.proj === "n7") return { from: date, to: shiftIsoDay(date, 6) };
    if (range.proj === "ros") return { from: date, to: seasonFrame(Number(date.slice(0, 4))).lastGame };
  }
  return null;
}

/** The views whose last-days windows read MLB lines over those days (Stats, Per Game, Z-Scores, Ranks). */
const WINDOW_VIEWS: ReadonlySet<string> = new Set(["stats", "pergame", "z", "ranks"]);

const startsOn = (f: TeamViewFacts) => (f.seasonStart ? ` on ${fmtIsoDay(f.seasonStart)}` : "");
const statsLink = (f: TeamViewFacts): OffseasonLink => ({ to: "stats", label: `See ${f.statsSeason} Stats` });
const projLinks = (f: TeamViewFacts): OffseasonLink[] => (f.projSeason != null ? [{ to: "proj", label: `See ${f.projSeason} Projections` }] : []);

const logEmpty = (log: TeamViewFacts["log"]) => !!log && (log.days === 0 || (log.hitters.length === 0 && log.pitchers.length === 0 && !log.bench?.hitters?.length && !log.bench?.pitchers?.length));

/**
 * The Offseason state for a My Team view, or null where the view has something to show (or the league is in season).
 * Each says what the view will show, when (the league's Season Start), and links to views that have something now.
 */
export function teamViewOffseason(f: TeamViewFacts): TeamViewOffseason | null {
  if (!f.offseason) return null;
  const days = periodDays(f.view, f.range, f.date);
  const noGames = !!days && !mlbGamesBetween(days.from, days.to);
  const start = startsOn(f);
  switch (f.view) {
    case "sched":
      return noGames ? { title: "No Games Until Opening Day", body: `Your players' next seven days of games show here once the season starts${start}.`, links: projLinks(f) } : null;
    case "trends":
      return noGames ? { title: "Trends Start With the Season", body: `Recent form needs games. The last 7, 14 and 30 days fill in after the season starts${start}.`, links: [statsLink(f), ...projLinks(f)] } : null;
    case "log": {
      if (!noGames && !logEmpty(f.log)) return null;
      const host = f.importedFrom?.provider ? providerName(String(f.importedFrom.provider)) : null;
      const firstHere = Number(f.importedFrom?.season);
      const why = !noGames && host && f.logSeason != null && Number.isInteger(firstHere) && f.logSeason < firstHere
        ? `This league played ${f.logSeason} on ${host}, so there are no daily lineups to count yet.`
        : noGames && f.range.kind === "stats" && typeof f.range.span === "number"
          ? `There were no games in the last ${f.range.span} days, so there are no lineups to count.`
          : "There are no daily lineups to count yet.";
      return {
        title: "The Team Log Starts on Opening Day",
        body: `The log counts the games each player started for you. ${why} It fills in from your first lineup${start}.`,
        links: [statsLink(f), ...(f.history ? [{ to: "history" as const, label: "See League History" }] : [])],
      };
    }
    case "proj":
      return noGames ? { title: "No Games Until Opening Day", body: `Frank projects the games ahead once the season starts${start}.`, links: projLinks(f) } : null;
    case "splits":
    case "statcast": {
      // The season the answer read has not started: its lines come with its games.
      if (f.cellSeason == null || f.date >= seasonFrame(f.cellSeason).openingDay) return null;
      const name = f.view === "splits" ? "Splits" : "Statcast";
      return {
        title: `${name} ${f.view === "splits" ? "Start" : "Starts"} With the Season`,
        body: `${name} ${f.view === "splits" ? "read" : "reads"} the ${f.cellSeason} season's games. ${f.view === "splits" ? "They fill" : "It fills"} in after the season starts${start}.`,
        links: [statsLink(f)],
      };
    }
    default:
      if (!WINDOW_VIEWS.has(f.view) || !noGames || f.range.kind !== "stats") return null;
      const oneDay = f.range.span === 1;
      return {
        title: oneDay ? `No Games on ${fmtIsoDay(f.date)}` : `No Games in the Last ${f.range.span} Days`,
        body: `${oneDay ? "Each day's lines fill" : "The last 7, 14 and 30 days fill"} in after the season starts${start}.${f.seasonLabel ? ` The ${f.seasonLabel} has every player's full line.` : ""}`,
        links: f.seasonLabel ? [{ to: "season", label: `See ${f.seasonLabel}` }] : [],
      };
  }
}

/**
 * The period control hides where every
 * period of the view is in its Offseason state by the calendar alone: Schedule's options and Trends' windows.
 */
export function offseasonPeriodsHidden(view: string, ranges: readonly TeamDayRange[], date: string, offseason: boolean): boolean {
  if (!offseason || (view !== "sched" && view !== "trends") || ranges.length === 0) return false;
  return ranges.every((range) => { const days = periodDays(view, range, date); return !!days && !mlbGamesBetween(days.from, days.to); });
}
