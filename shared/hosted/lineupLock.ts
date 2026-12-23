/**
 * The lineup lock rule (L4, Oct 11 2026): which players on a roster are locked on a given day.
 * The team-day view, the slot move and Start Active Players all ask this one rule (through
 * server/hosted/weeklyRoster.ts `lineupLockRead` and `lockedIdsFor`), so a row that reads locked is a row the move refuses.
 *
 * - Best ball: the engine seats the day's best lineup, so nothing ever locks.
 * - Weekly or per-period leagues: every day of a locked window is locked, the days ahead in it
 *   included; a past day is over, so it is locked; otherwise nothing is.
 * - Weekly or per-period leagues that lock player by player (rules.ts lockScopeOf "player", Nov 17 2026): inside the
 *   current window each player locks at his own club's first game of it and stays locked to its end.
 * - Daily leagues: a past day is locked, a day ahead is open, and today locks by the day's own lock (each player's
 *   first pitch, the day's first game for everyone, or the league's fixed lock hour: rules.ts dayLockMode).
 */

/** The parts of the week lock (server/hosted/weeklyRoster.ts WeekLock) this rule reads. */
export interface WeekLockState {
  weekly: boolean;
  locked: boolean;
  endsOn: string | null;
  /** When the current window's lock closes, ms since epoch. */
  lockAt?: number | null;
  startsOn?: string | null;
}

/**
 * "none": nobody is locked; "all": everyone is; "per_player": today's own lock decides (lockedPlayerIds);
 * "window_player": each player's first game of the current window decides.
 */
export type DayLockScope = "none" | "all" | "per_player" | "window_player";

/** `windowByPlayer`: a weekly or per-period league whose players lock one by one (rules.ts playerWindowLock). */
export function dayLockScope(o: { date: string; today: string; bestBall?: boolean; week: WeekLockState; windowByPlayer?: boolean }): DayLockScope {
  if (o.bestBall) return "none";
  if (o.date < o.today) return "all";
  if (o.week.weekly && o.windowByPlayer) return inWindow(o.week, o.date) ? "window_player" : "none";
  if (o.week.weekly) return o.week.locked && o.week.endsOn != null && o.date <= o.week.endsOn ? "all" : "none";
  return o.date > o.today ? "none" : "per_player";
}

const inWindow = (week: WeekLockState, date: string): boolean => week.startsOn != null && week.endsOn != null && week.startsOn <= date && date <= week.endsOn;

/**
 * When the lock still ahead on this day closes for one window or player, ms since epoch, or null when
 * nothing on the day is going to lock (already locked, nothing locks, or the day is not today).
 * `playerLockAt` is the player's own lock: today's (his first pitch, the day's first game or the fixed hour) for
 * "per_player", his club's first game of the window for "window_player".
 */
export function upcomingLockAt(o: { date: string; today: string; nowMs: number; bestBall?: boolean; week: WeekLockState; windowByPlayer?: boolean; playerLockAt?: number | null }): number | null {
  const scope = dayLockScope(o);
  if (scope === "all") return null;
  if (o.bestBall || o.date < o.today) return null;
  if (scope === "window_player") {
    const at = o.playerLockAt ?? null;
    return at != null && at > o.nowMs ? at : null;
  }
  if (o.week.weekly) {
    if (o.windowByPlayer) return null;
    // An open window whose lock is still ahead locks every day in it at once.
    const at = o.week.lockAt ?? null;
    return at != null && inWindow(o.week, o.date) && at > o.nowMs ? at : null;
  }
  if (scope !== "per_player") return null;
  const at = o.playerLockAt ?? null;
  return at != null && at > o.nowMs ? at : null;
}

/** The earliest of these lock times, or null. */
export function nextLockAt(times: (number | null | undefined)[]): number | null {
  let best: number | null = null;
  for (const t of times) if (t != null && Number.isFinite(t) && (best == null || t < best)) best = t;
  return best;
}

// ── What a lock is, in words ───────────────────────────────────
// One place for every sentence a locked player prints: the lock glyph on the lineup screen, the move's refusal, the
// line under the tables. The server works out the kind and sends the words; the pages print them.

/**
 * What locks a lineup on the day in question.
 *  - player: each player at his own game that day (a daily lineup at first pitch);
 *  - first_game: every spot when the day's first game starts;
 *  - time: every spot at the day's fixed Eastern time;
 *  - window: the whole lineup, for the week or period;
 *  - window_player: each player at his club's first game of the week or period, until it ends.
 */
export type LockKind = "player" | "first_game" | "time" | "window" | "window_player";

/**
 * What the words need beyond the kind: the window's unit ("week", "month", "period") and the day it reopens, ready to
 * print ("Mon, Sep 28"), and for a fixed-time lock the time it locks at ("7:05 PM ET", rules.ts fixedLockWords).
 */
export interface LockWords { unit?: string | null; reopens?: string | null; at?: string | null }

const unitOf = (w: LockWords) => w.unit ?? "week";
const untilOf = (w: LockWords) => (w.reopens ? `until ${w.reopens}` : `until the ${unitOf(w)} ends`);
/** A fixed-time lock's lead: the hour passed, not a game, so it never says a game started. */
const lockTimePassed = (w: LockWords) => `Today's lock time has passed${w.at ? ` (${w.at})` : ""}`;

/** Why a locked row is locked and when it opens again: the lock glyph's line on the lineup screen. */
export function lockedRowNote(kind: LockKind, w: LockWords = {}): string {
  if (kind === "window") return `Locked for the ${unitOf(w)}.${w.reopens ? ` Unlocks ${w.reopens}.` : ""}`;
  if (kind === "window_player") return `Locked: his first game of the ${unitOf(w)} has started.${w.reopens ? ` Unlocks ${w.reopens}.` : ""}`;
  if (kind === "first_game") return "Locked: today's first game has started. Unlocks tomorrow.";
  if (kind === "time") return "Locked for today. Unlocks tomorrow.";
  return "Locked: game started. Unlocks tomorrow.";
}

/** The lineup move's refusal for a locked player. A league that locks player by player at his game says the game started. */
export function lockedMoveLine(kind: LockKind, name: string | null | undefined, w: LockWords = {}): string {
  const who = name ?? "That player";
  if (kind === "window") return `Lineups are locked for the ${unitOf(w)}. ${who} stays where he is ${untilOf(w)}.`;
  if (kind === "window_player") return `${who}'s first game of the ${unitOf(w)} has started. He stays where he is ${untilOf(w)}.`;
  if (kind === "first_game") return "Today's first game has started, so every spot is locked. Lineup changes reopen tomorrow.";
  if (kind === "time") return `${lockTimePassed(w)}, so every spot is locked. Lineup changes reopen tomorrow.`;
  return `${who}'s game has started. Lineup changes reopen tomorrow.`;
}

/** The refusal for a move onto, or through, a locked player's spot. `held`: the move would have shifted him out of the spot he holds. */
export function lockedSpotLine(kind: LockKind, name: string | null | undefined, w: LockWords = {}, held = false): string {
  const who = name ?? (held ? "A player" : "That player");
  const spot = held ? "the spot he holds" : "that spot";
  if (kind === "window") return `Lineups are locked for the ${unitOf(w)}, so ${spot} is locked ${untilOf(w)}.`;
  if (kind === "window_player") return `${who}'s first game of the ${unitOf(w)} has started, so ${spot} is locked ${untilOf(w)}.`;
  if (kind === "first_game") return `Today's first game has started, so ${spot} is locked for today.`;
  if (kind === "time") return `${lockTimePassed(w)}, so ${spot} is locked for today.`;
  return `${who}'s game has started, so ${spot} is locked for today.`;
}

/** The line under the lineup tables that says what a lock is. */
export function lockHelpLine(kind: LockKind, w: LockWords = {}): string {
  if (kind === "window") return `A lock means the ${unitOf(w)}'s lineup is set; players stay put until the next ${unitOf(w)}.`;
  if (kind === "window_player") return `A lock means the player's first game of the ${unitOf(w)} has started; he stays put until the next ${unitOf(w)}.`;
  if (kind === "first_game") return "A lock means the day's first game has started; every player stays put until tomorrow.";
  if (kind === "time") return "A lock means the day's lock time has passed; every player stays put until tomorrow.";
  return "A lock means the game has started; that player stays put until tomorrow.";
}

/** An add's refusal while the day is locked for the player (a move that would run now). */
export function addLockedLine(kind: LockKind, name: string | null | undefined, w: LockWords = {}): string {
  if (kind === "first_game") return "Today's first game has started. Adds reopen tomorrow.";
  if (kind === "time") return `${lockTimePassed(w)}. Adds reopen tomorrow.`;
  return `${name ?? "That player"}'s game has started. Adds reopen tomorrow.`;
}

/** A drop's refusal while the day is locked for the player (a move that would run now); the drop can still go effective tomorrow. */
export function dropLockedLine(kind: LockKind, name: string | null | undefined, w: LockWords = {}): string {
  if (kind === "first_game") return "Today's first game has started. Drop him effective tomorrow, or wait for tomorrow.";
  if (kind === "time") return `${lockTimePassed(w)}. Drop him effective tomorrow, or wait for tomorrow.`;
  return `${name ?? "That player"}'s game has started. Drop him effective tomorrow, or wait for tomorrow.`;
}
