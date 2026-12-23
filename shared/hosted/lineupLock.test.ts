import { test } from "node:test";
import assert from "node:assert/strict";
import { dayLockScope, upcomingLockAt, nextLockAt, lockedRowNote, lockedMoveLine, lockedSpotLine, lockHelpLine, addLockedLine, dropLockedLine, type WeekLockState } from "./lineupLock";

const TODAY = "2026-09-23";
const DAILY: WeekLockState = { weekly: false, locked: false, endsOn: null };
const WEEK_OPEN: WeekLockState = { weekly: true, locked: false, startsOn: "2026-09-21", endsOn: "2026-09-27", lockAt: Date.parse("2026-09-23T23:05:00Z") };
const WEEK_LOCKED: WeekLockState = { ...WEEK_OPEN, locked: true, lockAt: Date.parse("2026-09-21T17:05:00Z") };

// The rule the team-day view used inline before L4, kept here so the move of the rule changes nothing on the page.
function oldViewRule(date: string, today: string, bestBall: boolean, wl: WeekLockState): "none" | "all" | "per_player" {
  if (bestBall) return "none";
  if (wl.weekly) return date < today || (wl.locked && wl.endsOn != null && date <= wl.endsOn) ? "all" : "none";
  return date > today ? "none" : date < today ? "all" : "per_player";
}

test("lineup lock: the shared rule reads exactly as the team-day view did, for daily, weekly and best ball leagues", () => {
  for (const date of ["2026-09-20", "2026-09-22", TODAY, "2026-09-25", "2026-09-27", "2026-09-29"]) {
    for (const wl of [DAILY, WEEK_OPEN, WEEK_LOCKED]) {
      for (const bestBall of [false, true]) {
        assert.equal(dayLockScope({ date, today: TODAY, bestBall, week: wl }), oldViewRule(date, TODAY, bestBall, wl), `${date} weekly=${wl.weekly} locked=${wl.locked} bb=${bestBall}`);
      }
    }
  }
});

test("lineup lock: a daily league locks player by player today, everyone on a past day, nobody ahead", () => {
  assert.equal(dayLockScope({ date: TODAY, today: TODAY, week: DAILY }), "per_player");
  assert.equal(dayLockScope({ date: "2026-09-22", today: TODAY, week: DAILY }), "all");
  assert.equal(dayLockScope({ date: "2026-09-24", today: TODAY, week: DAILY }), "none");
});

test("lineup lock: a weekly league never uses the per-player lock; a locked week locks its days ahead too", () => {
  assert.equal(dayLockScope({ date: TODAY, today: TODAY, week: WEEK_OPEN }), "none");
  assert.equal(dayLockScope({ date: TODAY, today: TODAY, week: WEEK_LOCKED }), "all");
  assert.equal(dayLockScope({ date: "2026-09-26", today: TODAY, week: WEEK_LOCKED }), "all");
  assert.equal(dayLockScope({ date: "2026-09-28", today: TODAY, week: WEEK_LOCKED }), "none", "the next week is open");
});

test("lineup lock: the next lock time on the day, for a page to refresh at", () => {
  const now = Date.parse("2026-09-23T20:00:00Z");
  const firstPitch = Date.parse("2026-09-23T23:10:00Z");
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: now, week: DAILY, playerLockAt: firstPitch }), firstPitch);
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: firstPitch + 1, week: DAILY, playerLockAt: firstPitch }), null, "already past");
  assert.equal(upcomingLockAt({ date: "2026-09-24", today: TODAY, nowMs: now, week: DAILY, playerLockAt: firstPitch }), null, "a day ahead locks on its own day");
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: now, bestBall: true, week: DAILY, playerLockAt: firstPitch }), null);
  // Weekly: an open week locks every day in it at the week's lock, today and the days ahead in the window.
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: now, week: WEEK_OPEN }), WEEK_OPEN.lockAt);
  assert.equal(upcomingLockAt({ date: "2026-09-26", today: TODAY, nowMs: now, week: WEEK_OPEN }), WEEK_OPEN.lockAt);
  assert.equal(upcomingLockAt({ date: "2026-09-29", today: TODAY, nowMs: now, week: WEEK_OPEN }), null, "outside the window");
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: now, week: WEEK_LOCKED }), null, "locked already");
  assert.equal(nextLockAt([null, 5, 3, undefined, 9]), 3);
  assert.equal(nextLockAt([null]), null);
});

// First Pitch Locks: a weekly league whose players lock one by one.
test("lineup lock: a weekly league that locks player by player asks each player inside the current week, and nobody outside it", () => {
  for (const wl of [WEEK_OPEN, WEEK_LOCKED]) {
    assert.equal(dayLockScope({ date: TODAY, today: TODAY, week: wl, windowByPlayer: true }), "window_player");
    assert.equal(dayLockScope({ date: "2026-09-26", today: TODAY, week: wl, windowByPlayer: true }), "window_player", "a day ahead in the week");
    assert.equal(dayLockScope({ date: "2026-09-28", today: TODAY, week: wl, windowByPlayer: true }), "none", "next week is open");
    assert.equal(dayLockScope({ date: "2026-09-22", today: TODAY, week: wl, windowByPlayer: true }), "all", "a finished day is over");
    assert.equal(dayLockScope({ date: TODAY, today: TODAY, bestBall: true, week: wl, windowByPlayer: true }), "none");
  }
  // Between weeks there is no window to lock in.
  assert.equal(dayLockScope({ date: TODAY, today: TODAY, week: { weekly: true, locked: false, endsOn: null, startsOn: null }, windowByPlayer: true }), "none");
  // The flag means nothing to a daily league.
  assert.equal(dayLockScope({ date: TODAY, today: TODAY, week: DAILY, windowByPlayer: true }), "per_player");
});

test("lineup lock: a player-by-player week tells the page each player's own lock, never the week's", () => {
  const now = Date.parse("2026-09-23T20:00:00Z");
  const his = Date.parse("2026-09-24T23:10:00Z");
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: now, week: WEEK_LOCKED, windowByPlayer: true, playerLockAt: his }), his);
  assert.equal(upcomingLockAt({ date: "2026-09-26", today: TODAY, nowMs: now, week: WEEK_LOCKED, windowByPlayer: true, playerLockAt: his }), his, "a day ahead in the week reads the same lock");
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: his + 1, week: WEEK_LOCKED, windowByPlayer: true, playerLockAt: his }), null, "already locked");
  assert.equal(upcomingLockAt({ date: TODAY, today: TODAY, nowMs: now, week: WEEK_OPEN, windowByPlayer: true, playerLockAt: null }), null, "a club with no game this week never locks, and the week's own lock is not his");
  assert.equal(upcomingLockAt({ date: "2026-09-29", today: TODAY, nowMs: now, week: WEEK_OPEN, windowByPlayer: true, playerLockAt: his }), null, "outside the week");
});

test("lineup lock: every lock says what it is and when it opens, and a daily league keeps the words it had", () => {
  const w = { unit: "week", reopens: "Mon, Sep 28" };
  assert.equal(lockedRowNote("player"), "Locked: game started. Unlocks tomorrow.");
  assert.equal(lockedRowNote("first_game"), "Locked: today's first game has started. Unlocks tomorrow.");
  assert.equal(lockedRowNote("time"), "Locked for today. Unlocks tomorrow.");
  assert.equal(lockedRowNote("window", w), "Locked for the week. Unlocks Mon, Sep 28.");
  assert.equal(lockedRowNote("window_player", { unit: "month", reopens: "Thu, Oct 1" }), "Locked: his first game of the month has started. Unlocks Thu, Oct 1.");
  // A league that locks each player at his game says the game started.
  assert.equal(lockedMoveLine("player", "Bobby Witt Jr."), "Bobby Witt Jr.'s game has started. Lineup changes reopen tomorrow.");
  assert.equal(lockedMoveLine("player", null), "That player's game has started. Lineup changes reopen tomorrow.");
  assert.equal(lockedSpotLine("player", "Bobby Witt Jr."), "Bobby Witt Jr.'s game has started, so that spot is locked for today.");
  assert.equal(lockedSpotLine("player", undefined, {}, true), "A player's game has started, so the spot he holds is locked for today.");
  assert.equal(addLockedLine("player", "Free Bat"), "Free Bat's game has started. Adds reopen tomorrow.");
  assert.equal(dropLockedLine("player", null), "That player's game has started. Drop him effective tomorrow, or wait for tomorrow.");
  // A league that locks at a set hour says the hour passed, with the hour, never that a game started.
  const at = { at: "7:05 PM ET" };
  assert.equal(lockedMoveLine("time", "Bobby Witt Jr.", at), "Today's lock time has passed (7:05 PM ET), so every spot is locked. Lineup changes reopen tomorrow.");
  assert.equal(lockedSpotLine("time", "Bobby Witt Jr.", at), "Today's lock time has passed (7:05 PM ET), so that spot is locked for today.");
  assert.equal(lockedSpotLine("time", undefined, at, true), "Today's lock time has passed (7:05 PM ET), so the spot he holds is locked for today.");
  assert.equal(addLockedLine("time", "Free Bat", at), "Today's lock time has passed (7:05 PM ET). Adds reopen tomorrow.");
  assert.equal(dropLockedLine("time", null, at), "Today's lock time has passed (7:05 PM ET). Drop him effective tomorrow, or wait for tomorrow.");
  assert.equal(addLockedLine("time", "Free Bat"), "Today's lock time has passed. Adds reopen tomorrow.", "no hour known: the sentence still reads");
  assert.equal(lockHelpLine("player"), "A lock means the game has started; that player stays put until tomorrow.");
  assert.equal(lockedMoveLine("window_player", "Bobby Witt Jr.", {}), "Bobby Witt Jr.'s first game of the week has started. He stays where he is until the week ends.");
  assert.equal(addLockedLine("first_game", "Free Bat"), "Today's first game has started. Adds reopen tomorrow.");
  for (const line of [lockedRowNote("window_player", w), lockedMoveLine("first_game", "A"), lockedSpotLine("window_player", "A", w), lockHelpLine("window", w), lockHelpLine("time")]) assert.ok(!/[—–]/.test(line), line);
});
