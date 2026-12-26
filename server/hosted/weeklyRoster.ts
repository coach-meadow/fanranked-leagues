/**
 * Weekly roster mode:
 * the lineup a manager sets before the first game of the week holds for the
 * whole week, and every add, drop or trade made while the week is locked lands
 * at the start of the next week. A league is weekly when
 * rules.lineups.cadence is "weekly"; daily leagues never come through here.
 *
 * The lock opens at ET midnight after the week's last day and closes at the
 * first pitch of the week's first game day (or the league's fixed lock hour
 * that day). Weeks are the league's matchup weeks; a league with no matchup
 * schedule (roto, season points, guillotine, or head-to-head before its schedule
 * is built) locks on its scoring periods cut from the calendar.
 *
 * Custom lineup periods: cadence "period" locks once per scoring
 * period (the matchup window containing the day), so bi-weekly, semi-weekly
 * and monthly leagues lock once per matchup and moves queue to the next one.
 * Cadence "weekly" in a league whose scoring period is not weekly locks on
 * calendar weeks (the league's start day) inside the schedule instead. The
 * lock time can differ by weekday (rules.lineups.lockByDay).
 *
 * Extra Lock Days: a weekly league may lock on more days than its start day (rules.lineups.lockDays),
 * so each week's matchup holds several lineup periods (splitOnLockDays). Moves made after a lock land at the next one.
 *
 * Long playoff rounds: a round longer than a week
 * (Weeks per Round or Championship Weeks above 1) is one matchup but locks like back-to-back weeks. Each calendar week
 * of it (the league's start day, as the add limit counts) has its own lock at its first pitch, and a move made in week 1
 * lands at the start of week 2. The round still scores as one matchup: every day of it adds up as before.
 */
import { asc, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { players } from "../../shared/models/players";
import { etDate, etMidnightMs, shiftIsoDay } from "../../shared/hosted/etTime";
import { resolveRules, lockAtMs, lockFor, locksPerWindow, lockUnit, lockDaysOf, dayLockMode, dayLockModeAt, fixedLockWords, playerWindowLock, dailyLineupChanges, type LeagueRules } from "../../shared/hosted/rules";
import { periodOf, periodWindows, weeksBetween } from "@shared/hosted/scoringPeriods";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { guillotineOn, leaguePeriods } from "../../shared/hosted/guillotine";
import { dayBoundaryRunAt } from "../../shared/hosted/waivers";
import type { HostedDb } from "./core/db";
import { matchupScopeById } from "./seasonEngine";
import { gamesOn, gamesBetween, isCalledOffStatus, type ScheduleGame, lockTimeFor } from "./fun/daySchedule";
import { lockedPlayerIds, gameBegun } from "./fun/freeAgency";
import { teamIdFor } from "./fun/mlbTeams";
import { bestBallOn } from "./dayLineups";
import { dayLockScope, upcomingLockAt, lockedRowNote, lockedMoveLine, lockedSpotLine, lockHelpLine, type DayLockScope, type LockKind, type LockWords } from "../../shared/hosted/lineupLock";

/** The schedule fields a lock time reads. */
type LockGame = Pick<ScheduleGame, "startUtc" | "gameDate">;

export interface WeekLock {
  /** The league runs weekly lineups at all. */
  weekly: boolean;
  /** Lineups are locked right now. */
  locked: boolean;
  week: number | null;
  startsOn: string | null;
  endsOn: string | null;
  /** When this week's lock closes, ms since epoch. */
  lockAt: number | null;
  /** The day lineups reopen: the day after the week's last day. */
  reopensOn: string | null;
  /** The first day of the next week, where queued moves land. */
  nextStartsOn: string | null;
  /** When a move queued now runs: five minutes past ET midnight on nextStartsOn. Null while unlocked (moves run now). */
  effectiveAt: number | null;
  /** What one lock covers, for the notes: "week", "month", "day" or "period". */
  unit?: string;
}

export const NOT_WEEKLY: WeekLock = { weekly: false, locked: false, week: null, startsOn: null, endsOn: null, lockAt: null, reopensOn: null, nextStartsOn: null, effectiveAt: null };

/** The league locks lineups once per window (weekly or once per scoring period) instead of per game day. */
export function isWeekly(league: { settings?: any }): boolean {
  return locksPerWindow(resolveRules(league?.settings?.rules));
}

/**
 * A lock window. `playoffRound` (from the matchup row) marks a playoff round; `part` numbers the weeks of a round
 * longer than a week (1, 2, ...), set only where lockWindows cut one.
 */
type Window = { week: number; startsOn: string; endsOn: string; playoffRound?: number | null; part?: number };

/**
 * A playoff round longer than a week cut into calendar weeks on the league's start day: each keeps the
 * round's week number and gets its `part`. A round of a week or less, or a regular-season window (the joined opening or
 * All-Star week stays one lock, as planned), comes back as it was.
 */
function roundWeeks(w: Window, startDay: number): Window[] {
  if (w.playoffRound == null) return [w];
  const weeks = weeksBetween(w.startsOn, w.endsOn, startDay);
  if (weeks.length <= 1) return [w];
  return weeks.map((x, i) => ({ ...w, startsOn: x.from, endsOn: x.to, part: i + 1 }));
}

/**
 * The windows a league's lineups lock on: the matchup periods for cadence "period" and for a
 * weekly league on the standard weekly schedule (the behavior weekly leagues always had); calendar
 * weeks from the league's start day, across the scheduled dates, for cadence "weekly" when the
 * scoring period is something else. Where the scoring period is a week, a playoff round longer than a
 * week locks week by week; a lineup set once per longer period keeps its round whole.
 */
export function lockWindows(league: { settings?: any }, matchupWindows: Window[]): Window[] {
  const rules = resolveRules(league?.settings?.rules);
  const period = periodOf(league?.settings);
  const extra = lockDaysOf(rules, period.startDay);
  const cut = (list: Window[]) => (extra.length === 0 ? list : numberParts(list.flatMap((w) => splitOnLockDays(w, [period.startDay, ...extra]))));
  if (period.kind === "weekly") return cut(matchupWindows.flatMap((w) => roundWeeks(w, period.startDay)));
  if (rules.lineups.cadence === "period" || matchupWindows.length === 0) return matchupWindows;
  const from = matchupWindows[0].startsOn, to = matchupWindows.reduce((m, w) => (w.endsOn > m ? w.endsOn : m), matchupWindows[0].endsOn);
  // The week containing the first scheduled day, so the opening days lock too.
  const back = (new Date(from + "T12:00:00Z").getUTCDay() - period.startDay + 7) % 7;
  return cut(periodWindows({ kind: "weekly", startDay: period.startDay }, shiftIsoDay(from, -back), shiftIsoDay(to, 6)).filter((w) => w.startsOn <= to));
}

/**
 * A window cut before every day that falls on one of `days`. Each piece keeps the window's week and playoff round, and the pieces of one week are numbered by `part`
 * (numberParts renumbers a week's pieces in order), so every piece has its own key (lineupReminders). The window's
 * first day never cuts, so a window already a piece comes back whole.
 */
export function splitOnLockDays(w: Window, days: readonly number[]): Window[] {
  const out: Window[] = [];
  let from = w.startsOn;
  for (let d = shiftIsoDay(w.startsOn, 1); d <= w.endsOn; d = shiftIsoDay(d, 1)) {
    if (!days.includes(new Date(d + "T12:00:00Z").getUTCDay())) continue;
    out.push({ ...w, startsOn: from, endsOn: shiftIsoDay(d, -1) });
    from = d;
  }
  out.push({ ...w, startsOn: from, endsOn: w.endsOn });
  if (out.length === 1) return [w];
  return out.map((x, i) => ({ ...x, part: i + 1 }));
}

/** The pieces of each week numbered 1, 2, ... in order, once lock days and a long round's weeks have both cut it. */
function numberParts(list: Window[]): Window[] {
  const seen = new Map<number, number>();
  return list.map((w) => {
    if (w.part == null) return w;
    const n = (seen.get(w.week) ?? 0) + 1;
    seen.set(w.week, n);
    return { ...w, part: n };
  });
}

/**
 * The scoring periods of a league with no matchup schedule, cut from its calendar: a guillotine
 * league's own periods; otherwise the league's period (weekly by default) from Opening Day through Season Ends, the
 * opening days before the first full week and the days after the last one included. lockWindows then cuts them into
 * calendar weeks where cadence "weekly" meets a period that is not weekly.
 */
export function calendarLockWindows(league: { settings?: any; seasonYear?: number | null; mode?: string | null; leagueType?: string | null; teamCount?: number | null }): Window[] {
  const settings = league?.settings ?? {};
  const year = Number(league?.seasonYear);
  if (!Number.isFinite(year) || year <= 0) return [];
  if (guillotineOn(settings)) {
    return leaguePeriods({ leagueType: league.leagueType ?? null, teamCount: Number(league.teamCount ?? 0), seasonYear: year, settings })
      .map((r, i) => ({ week: i + 1, startsOn: r.startsOn, endsOn: r.endsOn }));
  }
  const cal = resolveCalendar(settings.calendar, year, league.mode === "postseason" ? "postseason" : "season");
  const period = periodOf(settings);
  const open = cal.openingDay, end = cal.seasonEnd;
  if (!open || !end || open > end) return [];
  const weekBased = period.kind === "weekly" || period.kind === "biweekly" || period.kind === "semiweekly";
  // Week-based periods start on the week holding Opening Day and run past Season Ends, then clip to the season.
  const back = weekBased ? (new Date(open + "T12:00:00Z").getUTCDay() - period.startDay + 7) % 7 : 0;
  return periodWindows(period, shiftIsoDay(open, -back), weekBased ? shiftIsoDay(end, 6) : end)
    .filter((w) => w.endsOn >= open && w.startsOn <= end)
    .map((w, i) => ({ week: i + 1, startsOn: w.startsOn < open ? open : w.startsOn, endsOn: w.endsOn > end ? end : w.endsOn }));
}

/** First pitch of the week's first game day, or the fixed lock hour that day; ET midnight of the first day when no game is on the schedule. */
export async function weekLockAt(db: HostedDb, rules: LeagueRules, startsOn: string, endsOn: string): Promise<number> {
  // A period may run a month or more; look through every day of it (capped at 62) for the first game.
  for (let d = startsOn, i = 0; d <= endsOn && i < 62; d = shiftIsoDay(d, 1), i++) {
    // A postponed or cancelled game sets no lock.
    const games = ((await gamesOn(db, d).catch(() => [] as any[])) as any[]).filter((g) => !isCalledOffStatus(g.status));
    const starts = (games as any[]).map((g) => (g.startUtc ? new Date(g.startUtc).getTime() : NaN)).filter((t) => Number.isFinite(t));
    if (!starts.length) continue;
    const at = lockAtMs(rules, d, Math.min(...starts));
    if (at != null) return at;
  }
  return etMidnightMs(startsOn);
}

export interface WeekLockDeps { lockAt?: (rules: LeagueRules, startsOn: string, endsOn: string) => Promise<number> }

/** The windows this league's lineups lock on, from its schedule (lockWindows), first to last; from the calendar when it has none (calendarLockWindows). */
async function leagueLockWindows(db: HostedDb, league: any): Promise<Window[]> {
  const weeks: { week: number; startsOn: string; endsOn: string; playoffRound: number | null }[] = await (db as any)
    // Distinct in SQL: a league with several opponents a week has 100+ rows a week, all with the same window.
    .selectDistinct({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, playoffRound: hostedMatchups.playoffRound })
    .from(hostedMatchups).where(await matchupScopeById(db, league.id)).orderBy(asc(hostedMatchups.week), asc(hostedMatchups.startsOn));
  const seen = new Set<number>();
  const matchups = weeks.filter((w) => { if (seen.has(w.week)) return false; seen.add(w.week); return true; }).map((w) => ({ ...w, startsOn: String(w.startsOn), endsOn: String(w.endsOn) }));
  // No matchup schedule, so the league's scoring periods from the calendar.
  return lockWindows(league, matchups.length ? matchups : calendarLockWindows(league));
}

/** How far ahead a daily league looks for its next game day: past the All-Star break. */
const NEXT_LOCK_DAYS = 10;

/**
 * The league's first lineup lock after a moment, or null when none is on the schedule (open pickups end there,
 * shared/hosted/waivers.ts openPickupsWindow). A league that locks once per window: the first window lock still to
 * come (weekLockAt). A daily league: the first game day's lock, its first pitch or the league's fixed lock hour.
 */
export async function nextLineupLockAfter(db: HostedDb, league: any, afterMs: number, deps: WeekLockDeps & { firstPitch?: (date: string) => Promise<number | null> } = {}): Promise<number | null> {
  const rules = resolveRules(league.settings?.rules);
  const from = etDate(afterMs);
  if (isWeekly(league)) {
    const lockAt = deps.lockAt ?? ((r: LeagueRules, s: string, e: string) => weekLockAt(db, r, s, e));
    for (const w of (await leagueLockWindows(db, league)).filter((x) => x.endsOn >= from)) {
      const at = await lockAt(rules, w.startsOn, w.endsOn);
      if (at > afterMs) return at;
    }
    return null;
  }
  const firstPitch = deps.firstPitch ?? (async (date: string) => {
    const starts = ((await gamesOn(db, date).catch(() => [])) as any[]).filter((g) => !isCalledOffStatus(g.status)).map((g) => (g.startUtc ? new Date(g.startUtc).getTime() : NaN)).filter((t) => Number.isFinite(t));
    return starts.length ? Math.min(...starts) : null;
  });
  for (let d = from, i = 0; i < NEXT_LOCK_DAYS; d = shiftIsoDay(d, 1), i++) {
    const pitch = await firstPitch(d);
    // A day with no game locks nothing, fixed lock hour or not.
    const at = pitch == null ? null : lockAtMs(rules, d, pitch);
    if (at != null && at > afterMs) return at;
  }
  return null;
}

/** Where the league's week stands right now. */
export async function weekLock(db: HostedDb, league: any, nowMs = clockNow(), deps: WeekLockDeps = {}): Promise<WeekLock> {
  if (!isWeekly(league)) return NOT_WEEKLY;
  const rules = resolveRules(league.settings?.rules);
  const list = await leagueLockWindows(db, league);
  const unit = lockUnit(rules, league.settings);
  const today = etDate(nowMs);
  const current = list.find((w) => w.startsOn <= today && today <= w.endsOn) ?? null;
  const upcoming = list.find((w) => w.startsOn > (current ? current.endsOn : today)) ?? null;
  if (!current) return { ...NOT_WEEKLY, weekly: true, nextStartsOn: upcoming?.startsOn ?? null, unit };
  const lockAt = await (deps.lockAt ?? ((r, s, e) => weekLockAt(db, r, s, e)))(rules, current.startsOn, current.endsOn);
  const locked = nowMs >= lockAt;
  const reopensOn = shiftIsoDay(current.endsOn, 1);
  const nextStartsOn = upcoming?.startsOn ?? reopensOn;
  return { weekly: true, locked, week: current.week, startsOn: current.startsOn, endsOn: current.endsOn, lockAt, reopensOn, nextStartsOn, effectiveAt: locked ? dayBoundaryRunAt(nextStartsOn) : null, unit };
}

export interface LockOpts {
  /** The day on view or being moved (ET, YYYY-MM-DD). Defaults to today. */
  date?: string;
  nowMs?: number;
  /** The week lock, when the caller already loaded it. */
  wl?: WeekLock;
}

/**
 * Each MLB club's lock in a window whose players lock one by one (rules.ts playerWindowLock), by MLB team id: when its
 * first game of the window locks, ms since epoch. A club with no game in the window has no entry and never locks in
 * it. A game locks at its start (dailyPicks.lockTimeFor), or at its weekday's fixed time where Lock Times by Day sets
 * one; a game the feed says has begun counts as begun (freeAgency.gameBegun), as the day's lock reads it.
 */
export type WindowLocks = Map<number, number>;
export async function windowLocks(db: HostedDb, rules: LeagueRules, startsOn: string, endsOn: string, nowMs = clockNow()): Promise<WindowLocks> {
  const out: WindowLocks = new Map();
  for (const g of await gamesBetween(db, startsOn, endsOn)) {
    if (isCalledOffStatus(g.status)) continue; 
    const day = String(g.gameDate);
    let at = lockAtMs(rules, day, lockTimeFor(g).getTime());
    if (at == null) continue;
    if (at > nowMs && lockFor(rules, day) === "first_pitch" && gameBegun(g, nowMs)) at = nowMs;
    for (const t of [Number(g.homeTeamId), Number(g.awayTeamId)]) { const had = out.get(t); if (had == null || at < had) out.set(t, at); }
  }
  return out;
}

/** How a league's lineup locks on a day: the facts the pure rule (shared/hosted/lineupLock.ts) reads, and its answer. */
function lockShape(league: any, wl: WeekLock, date: string, nowMs: number) {
  const bestBall = bestBallOn(league);
  const today = etDate(nowMs);
  const rules = resolveRules(league.settings?.rules);
  // The week as the lineup's lock reads it: none in best ball, and none with Daily Lineup Changes, where the week holds
  // only adds, drops and trades and the lineup locks by the day like a daily league's.
  const week = bestBall || dailyLineupChanges(rules) ? NOT_WEEKLY : wl;
  const windowByPlayer = playerWindowLock(rules);
  const scope = dayLockScope({ date, today, bestBall, week, windowByPlayer });
  // What a lock on this day is, for the words: the week's (whole lineup, or player by player) or the day's own.
  const kind: LockKind | null = bestBall ? null : week.weekly ? (windowByPlayer ? "window_player" : "window") : date === today ? dayLockModeAt(rules, date, nowMs) : dayLockMode(rules, date);
  return { bestBall, today, rules, week, windowByPlayer, scope, kind };
}

/** The one lineup lock's answer for a set of players on a day. */
export interface LineupLockRead {
  /** Who cannot move on the day. */
  locked: Set<string>;
  scope: DayLockScope;
  /** What a lock on this day is (shared/hosted/lineupLock.ts LockKind); null where nothing ever locks (best ball). */
  kind: LockKind | null;
  /** The week lock the answer was read under (NOT_WEEKLY for a daily or best ball league). */
  wl: WeekLock;
  /** A fixed-time lock's hour on the day, "7:05 PM ET" (rules.ts fixedLockWords), for its words; absent otherwise. */
  lockAt?: string | null;
  /** Player-by-player windows only: each club's lock in the current window, and each asked player's club. */
  window: WindowLocks | null;
  clubOf: Map<string, number | null>;
}

/**
 * The one lineup lock (L4, Oct 11 2026): which of these players cannot move on `date`, and what kind of lock it is. The
 * team-day view, the slot move, Start Active Players, Optimize Lineup, the lineups other teams may see and the reserve
 * spot moves all read this, so the page and the move agree. The rule itself is shared/hosted/lineupLock.ts
 * dayLockScope; today's own lock is lockedPlayerIds (first pitch, the day's first game or the league's fixed lock
 * hour), and a weekly league that locks player by player reads each club's first game of the window (windowLocks).
 */
export async function lineupLockRead(db: HostedDb, league: any, playerIds: string[], opts: LockOpts = {}): Promise<LineupLockRead> {
  const nowMs = opts.nowMs ?? clockNow();
  const date = opts.date ?? etDate(nowMs);
  const wl = bestBallOn(league) ? NOT_WEEKLY : (opts.wl ?? (await weekLock(db, league, nowMs)));
  const { rules, scope, kind } = lockShape(league, wl, date, nowMs);
  const lockAt = kind === "time" ? fixedLockWords(rules, date) : null;
  const read = (locked: Set<string>, window: WindowLocks | null = null, clubOf = new Map<string, number | null>()): LineupLockRead => ({ locked, scope, kind, wl, window, clubOf, lockAt });
  if (scope === "none") return read(new Set());
  if (scope === "all") return read(new Set(playerIds));
  if (scope === "per_player") return read(await lockedPlayerIds(db, playerIds, nowMs, rules));
  // Each player at his club's first game of the window (scope "window_player", so the window has both ends).
  const w = await windowLockedIds(db, rules, wl, playerIds, nowMs);
  return read(w.locked, w.window, w.clubOf);
}

/** Who has locked for the current window where players lock one by one: each player whose club's first game of it has begun. */
async function windowLockedIds(db: HostedDb, rules: LeagueRules, wl: WeekLock, playerIds: string[], nowMs: number): Promise<{ locked: Set<string>; window: WindowLocks; clubOf: Map<string, number | null> }> {
  const clubOf = new Map<string, number | null>();
  const locked = new Set<string>();
  if (!wl.startsOn || !wl.endsOn) return { locked, window: new Map(), clubOf };
  const window = await windowLocks(db, rules, wl.startsOn, wl.endsOn, nowMs);
  if (playerIds.length) {
    const rows: { id: string; team: string | null }[] = await (db as any).select({ id: players.id, team: players.team }).from(players).where(inArray(players.id, playerIds));
    for (const r of rows) {
      const tid = teamIdFor(r.team ?? "");
      clubOf.set(r.id, tid ?? null);
      const at = tid != null ? window.get(Number(tid)) : undefined;
      if (at != null && at <= nowMs) locked.add(r.id);
    }
  }
  return { locked, window, clubOf };
}

/**
 * The park route's lock (PUT .../roster/park, a move to or from the IL or the minors made outside the lineup move): the
 * refusal, or null when he can move. The week's lock first, then the player's own. It reads the week and the day
 * directly, best ball included, as it has since Sep 24 2026 (a parked player leaves best ball's pool, so the lock holds
 * there too); a league that locks player by player for the week holds a player from his first game of it.
 */
export async function parkLockRefusal(db: HostedDb, league: any, playerId: string, nowMs = clockNow()): Promise<string | null> {
  const rules = resolveRules(league.settings?.rules);
  const wl = await weekLock(db, league, nowMs);
  const unit = wl.unit ?? "week";
  const reopens = wl.reopensOn ? dayLabel(wl.reopensOn) : `when the ${unit} ends`;
  const byPlayer = playerWindowLock(rules);
  // Daily Lineup Changes: the week holds adds, drops and trades only, so a reserve spot move reads the day's lock.
  if (wl.locked && !byPlayer && !dailyLineupChanges(rules)) return `Lineups are locked for the ${unit}. Roster moves reopen ${reopens}.`;
  if ((await lockedPlayerIds(db, [playerId], nowMs, rules)).has(playerId)) {
    const mode = dayLockModeAt(rules, etDate(nowMs), nowMs);
    if (mode === "time") { const at = fixedLockWords(rules, etDate(nowMs)); return `Today's lock time has passed${at ? ` (${at})` : ""}. Roster moves reopen tomorrow.`; }
    return mode === "first_game" ? "Today's first game has started. Roster moves reopen tomorrow." : "That player's game has started. Roster moves reopen tomorrow.";
  }
  if (byPlayer && (await windowLockedIds(db, rules, wl, [playerId], nowMs)).locked.has(playerId)) return `That player's first game of the ${unit} has started. Roster moves reopen ${reopens}.`;
  return null;
}

/**
 * Does the week hold this player's reserve spot now? The automatic moves (IL auto-park, a
 * forced activation, a minors graduation) ask it, as parkLockRefusal asks it of the manager's own move: the whole lineup
 * is locked for the week, or, player by player, his first game of the week has started. The day's own lock is left to
 * the day snapshot, which keeps a locked player's seat. With Daily Lineup Changes the week holds no lineup.
 */
export async function weekHoldsReserve(db: HostedDb, league: any, playerId: string, nowMs = clockNow(), wl?: WeekLock): Promise<boolean> {
  const rules = resolveRules(league?.settings?.rules);
  if (!isWeekly(league) || dailyLineupChanges(rules)) return false;
  const w = wl ?? (await weekLock(db, league, nowMs));
  if (!w.locked) return false;
  if (!playerWindowLock(rules)) return true;
  return (await windowLockedIds(db, rules, w, [playerId], nowMs)).locked.has(playerId);
}

/** lineupLockRead's locked players alone. */
export async function lockedIdsFor(db: HostedDb, league: any, playerIds: string[], opts: LockOpts = {}): Promise<Set<string>> {
  return (await lineupLockRead(db, league, playerIds, opts)).locked;
}

/**
 * Is the whole lineup locked on `date` (a weekly or per-period league whose window has locked, a day in it)? The slot
 * move and the reserve spot move answer it with one refusal for the whole team; every other lock is a player's own.
 */
export function wholeLineupLocked(league: any, wl: WeekLock, date: string, nowMs = clockNow()): boolean {
  const { week, scope } = lockShape(league, wl, date, nowMs);
  return week.weekly && week.locked && scope === "all";
}

/**
 * The week as a reader of the whole lineup's lock sees it: `locked` only when the whole lineup is. A league that locks
 * player by player never has its whole lineup locked, so its current week stays the one a lineup is set for. With
 * Daily Lineup Changes the lineup has no week at all: it is set by the day.
 */
export function wholeLineupWeek(league: any, wl: WeekLock): WeekLock {
  const rules = resolveRules(league?.settings?.rules);
  if (dailyLineupChanges(rules)) return NOT_WEEKLY;
  return wl.locked && playerWindowLock(rules) ? { ...wl, locked: false } : wl;
}

/**
 * Who a plan saved for today may not move when the day arrives (dayLineups.applyPlannedSeat): today's own lock, and in
 * a league whose players lock one by one for the week, each player's lock in it. In a league whose whole lineup locks
 * for the week, everyone while the week is locked: a plan saved before the lock for a day
 * inside the week used to apply on that day and change the locked lineup mid-week.
 */
export async function plannedSeatLockedIds(db: HostedDb, league: any, playerIds: string[], nowMs = clockNow()): Promise<Set<string>> {
  const rules = resolveRules(league.settings?.rules);
  const day = await lockedPlayerIds(db, playerIds, nowMs, rules);
  if (bestBallOn(league)) return day;
  if (!playerWindowLock(rules)) {
    if (isWeekly(league) && wholeLineupLocked(league, await weekLock(db, league, nowMs), etDate(nowMs), nowMs)) return new Set(playerIds);
    return day;
  }
  for (const id of await lockedIdsFor(db, league, playerIds, { nowMs })) day.add(id);
  return day;
}

/**
 * Where a lineup write for `date` lands: on the roster now (`ahead` false) or as that day's planned lineup (`ahead`
 * true). A daily league: today is live and a day ahead is a plan, as always. A weekly or per-period league keeps one
 * lineup per week, so a write
 * on any day of the current week changes that lineup now, and the only day ahead that takes a plan is the next week's
 * first day (the lineup the week opens with). Any other day ahead is refused with `refusal`: a plan for a day inside a
 * week could change the lineup after the week locked. Daily Lineup Changes sets the lineup by the day (no week here).
 */
export function lineupWriteFor(league: any, wl: WeekLock, date: string, nowMs = clockNow()): { ahead: boolean; refusal: string | null } {
  const { today, week, bestBall } = lockShape(league, wl, date, nowMs);
  const ahead = date > today;
  if (!ahead || bestBall || !week.weekly) return { ahead, refusal: null };
  if (week.startsOn != null && week.endsOn != null && week.startsOn <= date && date <= week.endsOn) return { ahead: false, refusal: null };
  if (!wl.nextStartsOn || date === wl.nextStartsOn) return { ahead: true, refusal: null };
  const unit = wl.unit ?? "week";
  return { ahead: true, refusal: `This league sets one lineup for the whole ${unit}. Set the next ${unit}'s lineup on ${dayLabel(wl.nextStartsOn)}, its first day.` };
}

/**
 * What a move on a day ahead does where lineupWriteFor changes it (a league that sets one lineup per week), for the
 * lineup screen's line beside the day: the refusal, or that the move changes the week's lineup now. Null wherever a day
 * ahead is a plan as always, and on today.
 */
export function dayWriteNote(league: any, wl: WeekLock, date: string, nowMs = clockNow()): string | null {
  if (date <= etDate(nowMs)) return null;
  const write = lineupWriteFor(league, wl, date, nowMs);
  if (write.refusal) return write.refusal;
  return write.ahead ? null : `This league sets one lineup for the whole ${wl.unit ?? "week"}. Moves here change it now.`;
}

/** What the lock's words need (shared/hosted/lineupLock.ts LockWords): the window's unit and the day it reopens. */
export const lockWordsOf = (wl: WeekLock): LockWords => ({ unit: wl.unit ?? "week", reopens: wl.reopensOn ? dayLabel(wl.reopensOn) : null });

/** The words a locked player prints, for the reads and refusals that have a lineupLockRead in hand. */
export function lockLines(read: Pick<LineupLockRead, "kind" | "wl" | "lockAt">, name: string | null | undefined) {
  const kind: LockKind = read.kind ?? "player";
  const w = { ...lockWordsOf(read.wl), at: read.lockAt ?? null };
  return { row: lockedRowNote(kind, w), move: lockedMoveLine(kind, name, w), spot: lockedSpotLine(kind, name, w), held: lockedSpotLine(kind, name, w, true), help: lockHelpLine(kind, w) };
}

/**
 * When a team's players lock on `date` (L10): the first of the team's games to start (dailyPicks.lockTimeFor, noon ET
 * for an untimed game), or the league's fixed lock hour that day when it comes sooner (rules.ts lockAtMs). Null when
 * the team has no game and the day has no fixed hour.
 */
export function teamLockAtMs(rules: LeagueRules, date: string, teamGames: LockGame[]): number | null {
  const starts = teamGames.map((g) => lockTimeFor(g).getTime()).filter((t) => Number.isFinite(t));
  return lockAtMs(rules, date, starts.length ? Math.min(...starts) : null);
}

/** What a row's upcoming lock reads beyond his own club's games on the day. */
export interface RowLockFacts {
  /** Every MLB game on the day: a daily league that locks everyone at the day's first game reads the earliest. */
  dayGames?: LockGame[];
  /** His club's lock in the current window (lineupLockRead's `window`), where players lock one by one for the week. */
  windowLockAt?: number | null;
}

/** When this player's row on `date` will lock, ms since epoch, or null when it is locked already or never locks that day. */
export function playerUpcomingLockAt(league: any, wl: WeekLock, date: string, nowMs: number, teamGames: LockGame[], facts: RowLockFacts = {}): number | null {
  const { bestBall, today, rules, week, windowByPlayer, scope } = lockShape(league, wl, date, nowMs);
  const playerLockAt = scope === "window_player" ? (facts.windowLockAt ?? null)
    : scope === "per_player" ? teamLockAtMs(rules, date, dayLockMode(rules, date) === "first_game" ? (facts.dayGames ?? teamGames) : teamGames)
    : null;
  return upcomingLockAt({ date, today, nowMs, bestBall, week, windowByPlayer, playerLockAt });
}

/** "Mon, Sep 28" for the notes. */
export function dayLabel(iso: string): string {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * The line a manager reads while the week is locked. `byPlayer`: the league locks player by player (rules.ts
 * playerWindowLock), so the week's first game sets the roster for the week but not the whole lineup.
 */
export function weekLockNote(w: WeekLock, byPlayer = false, daily = false): string | null {
  if (!w.weekly || !w.locked || !w.nextStartsOn) return null;
  if (daily) return `Adds, drops and trades you make now take effect ${dayLabel(w.nextStartsOn)}. The lineup can still change each day.`;
  if (byPlayer) return `Each player locks at his first game of the ${w.unit ?? "week"}. Adds, drops and trades you make now take effect ${dayLabel(w.nextStartsOn)}.`;
  return `Lineups are locked for the ${w.unit ?? "week"}. Moves you make now take effect ${dayLabel(w.nextStartsOn)}.`;
}

/** The banner over the lineup once the week's first game has started: a bold lead and the line after it. Null while the week is open. */
export function weekLockBanner(w: WeekLock, byPlayer = false, daily = false): { title: string; body: string } | null {
  const note = weekLockNote(w, byPlayer, daily);
  if (!note) return null;
  const name = `${w.unit && w.unit !== "week" ? "Period" : "Week"} ${w.week ?? ""}`;
  if (byPlayer || daily) return { title: `${name} has started.`, body: note };
  return { title: `${name} is locked.`, body: `${note}${w.reopensOn ? ` Lineups reopen ${dayLabel(w.reopensOn)}.` : ""}` };
}

/**
 * The week lock as the team day sends it. `locked` is the week's own lock (adds, drops and trades wait for the next
 * week); `lineupLocked` says the whole lineup is locked with it, which it is not in a league that locks player by player.
 */
export function weekLockView(league: any, w: WeekLock) {
  const rules = resolveRules(league?.settings?.rules);
  const byPlayer = playerWindowLock(rules), daily = dailyLineupChanges(rules);
  return {
    locked: w.locked, lineupLocked: w.locked && !byPlayer && !daily, week: w.week, unit: w.unit ?? "week", startsOn: w.startsOn, endsOn: w.endsOn,
    lockAt: w.lockAt ? new Date(w.lockAt).toISOString() : null, reopensOn: w.reopensOn, nextStartsOn: w.nextStartsOn,
    note: weekLockNote(w, byPlayer, daily), banner: weekLockBanner(w, byPlayer, daily),
  };
}
