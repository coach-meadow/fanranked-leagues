/**
 * Fun-league worker (spec §1.4): keeps the day-schedule mirror fresh, runs each
 * side game's own steps (addOnGames.ts: One and Done locks and scores its picks
 * there), closes finished seasons and takes the nightly snapshots. 5-minute tick;
 * backs off 15 minutes at a time while migration 0058 is unapplied (WP5; it used
 * to switch itself off for good).
 */
import { logTickFailure } from "../../lib/dbPoolConfig";
import { and, eq, inArray } from "drizzle-orm";
import { clockNow } from "../../lib/clock";

import { everyMs, workerTick } from "../tick";
import { isMissingTableError } from "../workerStatus";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import type { HostedDb } from "../core/db";
import { etDate } from "../scoring/statSync";
import { snapshotDue } from "./snapshots";
import { ensureRostersFromDraft } from "../draftRosters";
import { isDraftKind, FUN_KINDS } from "./kinds";
import { enqueueDraftReminders } from "./onboarding";
import { refreshDaySchedule } from "./daySchedule";
import type { PlayerLookup, LineupLookup } from "./playerFacts";
import { closeDuePolls } from "./draftSchedule";
import { type BoardLookup } from "./gaps";
import { sweepIlAlertsAll } from "../newsFeed";
import { sweepLineupAlerts, sendDailyRecaps } from "../lineupIntel";
import { autoCloseDue } from "./seasonClose";
import { addOnGames, type GameTick, type TickCounts } from "../addOnGames";
import { jobLeagues, type JobScope } from "../jobScope";

export interface FunWorkerDeps {
  lookup: PlayerLookup;
  lineups: LineupLookup;
  /** Season board in rank order (auto-pick candidates, bomb-alert names). */
  board?: BoardLookup;
  scheduleFetcher?: (from: string, to: string) => Promise<any>;
}

/** WP8: a league reads `drafting` from the draft's start to its hand-off; the worker keeps serving it. */
const ACTIVE_STATES = ["predraft", "drafting", "in_season"];

export async function activeFunLeagues(db: HostedDb, scope: JobScope = {}) {
  return (db as any).select().from(hostedLeagues)
    .where(and(inArray(hostedLeagues.kind, [...FUN_KINDS]), inArray(hostedLeagues.state, ACTIVE_STATES), jobLeagues(scope)));
}

/**
 * WP8 8.1 fallback for dynasty: a league left in `drafting` after its draft completed (the server went down between
 * the last pick and the hand-off) gets its rosters and its season here, the same way the fun kinds do below.
 * ensureRostersFromDraft does nothing while a draft is still open, so a league mid-draft is untouched.
 */
export async function handOffStalledDynastyDrafts(db: HostedDb, scope: JobScope = {}): Promise<number> {
  const leagues = await (db as any).select().from(hostedLeagues).where(and(eq(hostedLeagues.kind, "dynasty"), eq(hostedLeagues.state, "drafting"), jobLeagues(scope)));
  let filled = 0;
  for (const league of leagues) {
    try { if ((await ensureRostersFromDraft(db, league)).populated) filled++; } catch (e) { console.warn("[hosted-fun] dynasty roster hand-off:", e); }
  }
  return filled;
}

/**
 * Run one tick step in isolation: a failure is logged and the step's fallback
 * returned, so the steps after it still run. A missing table ("does not
 * exist") still propagates, so the worker backs off (workerTick) while a
 * migration is unapplied. Failed step names are collected on `failed`.
 */
export async function tickStep<T>(name: string, failed: string[], fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    if (isMissingTableError(e)) throw e;
    failed.push(name);
    logTickFailure("[hosted-fun]", e, `step ${name} failed`);
    return fallback;
  }
}

/**
 * One tick. Returns what it did, for logs and tests. `leagueId`: one league's tick (the demo advance,
 * server/hosted/seasonDay.ts): the dynasty hand-off and that league only; the steps that walk every draft or every
 * pick (reminders, polls, auto picks, locks) never run scoped, and no demo league is a fun kind.
 */
export async function runFunTick(db: HostedDb, deps: FunWorkerDeps, nowMs: number, opts: { refreshSchedule?: boolean; leagueId?: string } = {}) {
  const failed: string[] = [];
  const scope: JobScope = { leagueId: opts.leagueId };
  const scoped = !!opts.leagueId;
  const reminders = scoped ? { notified: 0 } : await tickStep("draft reminders", failed, () => enqueueDraftReminders(db, nowMs), { notified: 0 } as Awaited<ReturnType<typeof enqueueDraftReminders>>);
  // WP4 4.5: a draft-time poll past its close closes (and moves the draft when the commissioner asked), every kind.
  const polls = scoped ? { closed: 0, applied: 0 } : await tickStep("draft polls", failed, () => closeDuePolls(db, nowMs), { closed: 0, applied: 0 });
  if (polls.closed) console.log(`[hosted-fun] draft polls closed=${polls.closed} applied=${polls.applied}`);
  // WP8 8.1: before the fun-kind gate, since dynasty is not a fun kind and the tick returns early without one.
  let rostersFilled = await tickStep("dynasty roster hand-off", failed, () => handOffStalledDynastyDrafts(db, scope), 0);
  const leagues = await activeFunLeagues(db, scope);
  if (leagues.length === 0 || scoped) {
    // The schedule mirror stays fresh with no league at all: dynasty leagues (plan 5.2) read game statuses for the live
    // marker, lineup locks and the in-game sync cadence, and the stat syncs run whenever it lists MLB games. Off-season the fetch returns no games, one small request every SCHEDULE_EVERY_MS.
    let scheduleRows = 0;
    if (opts.refreshSchedule !== false) {
      scheduleRows = await tickStep("schedule", failed, () => refreshDaySchedule(db, etDate(nowMs, -1), etDate(nowMs, 8), deps.scheduleFetcher), 0);
    }
    return { skipped: "no_active_leagues" as const, reminders: reminders.notified, scheduleRows, rostersFilled, failed };
  }
  let scheduleRows = 0;
  if (opts.refreshSchedule !== false) {
    scheduleRows = await tickStep("schedule", failed, () => refreshDaySchedule(db, etDate(nowMs, -1), etDate(nowMs, 8), deps.scheduleFetcher), 0);
  }
  const tick: GameTick = { db, nowMs, leagues, lookup: deps.lookup, lineups: deps.lineups, board: deps.board ?? (async () => []), step: (name, run, fallback) => tickStep(name, failed, run, fallback) };
  // Each side game's own steps (addOnGames.ts): its reminders, picks and alerts.
  const did: TickCounts = {};
  for (const game of addOnGames()) Object.assign(did, await game.beforeClose?.(tick));
  // Oct 2 2026: a league whose season is over closes itself (history, archive, champion notices).
  const closed = await tickStep("season close", failed, () => autoCloseDue(db, leagues, nowMs, deps.lookup), { closed: 0, leagueIds: [] as string[] });
  // What a game sets up before its season: the Playoff Draft's field, the Box Pool's boxes.
  for (const game of addOnGames()) {
    try { Object.assign(did, await game.afterClose?.(tick)); } catch (e) { console.warn(`[hosted-fun] ${game.kind} setup step failed:`, e); }
  }
  for (const league of leagues) {
    if (isDraftKind(league.kind) && league.state !== "in_season") {
      try { if ((await ensureRostersFromDraft(db, league)).populated) rostersFilled++; } catch (e) { console.warn("[hosted-fun] roster hand-off:", e); }
    }
  }
  let snapshots = 0;
  try { snapshots = (await snapshotDue(db, leagues, nowMs, deps.lookup)).written; }
  catch (e: any) {
    if (isMissingTableError(e)) { /* migration 0059 pending */ }
    else { failed.push("snapshots"); logTickFailure("[hosted-fun]", e, "step snapshots failed"); }
  }
  return { scheduleRows, did, leagues: leagues.length, reminders: reminders.notified, snapshots, rostersFilled, seasonsClosed: closed.closed, failed };
}

const TICK_MS = 5 * 60_000;
/** The side games' minute steps: a One and Done pick locks within a minute of first pitch. */
const LOCK_TICK_MS = 60_000;
const SCHEDULE_EVERY_MS = 10 * 60_000;
const IL_SWEEP_EVERY_MS = 30 * 60_000;

/**
 * Wire the worker. Returns the two ticks (for tests and a boot pass) and a stop. A tick that fails because a
 * table is missing (migration 0058 unapplied) backs off 15 minutes and tries again (WP5; it used to switch
 * the worker off for good).
 */
export function registerFunWorker(db: HostedDb, deps: FunWorkerDeps) {
  let lastSchedule = 0;
  let lastIl = 0;
  // The full tick and the minute lock tick never run at once: the lock tick sits out a full tick, and a full
  // tick waits for a lock tick already in flight (it is one read when nothing is due) instead of skipping.
  let running = false;
  let lockRun: Promise<void> | null = null;
  const run = workerTick("funWorker", TICK_MS, async () => {
    if (running) return;
    running = true;
    try {
      if (lockRun) await lockRun;
      const now = clockNow();
      const refresh = now - lastSchedule >= SCHEDULE_EVERY_MS;
      const r = await runFunTick(db, deps, now, { refreshSchedule: refresh });
      if (refresh && !r.failed.includes("schedule")) lastSchedule = now;
      // IL alerts (plan 5.3) for every in-season league, twice an hour.
      if (now - lastIl >= IL_SWEEP_EVERY_MS) {
        lastIl = now;
        try { const il = await sweepIlAlertsAll(db, now); if (il.alerted || il.parked) console.log(`[hosted-news] IL alerts=${il.alerted} parked=${il.parked} leagues=${il.leagues}`); }
        catch (e) { console.warn("[hosted-news] IL sweep failed:", e); }
        // Lineup intelligence (plan 6.6): lock alerts inside the two-hour window, promotions, the morning recap.
        try { const la = await sweepLineupAlerts(db, now); if (la.alerted || la.promotions) console.log(`[hosted-lineup] lock alerts=${la.alerted} promotions=${la.promotions}`); }
        catch (e) { console.warn("[hosted-lineup] sweep failed:", e); }
        try { const rc = await sendDailyRecaps(db, now); if (rc.sent) console.log(`[hosted-lineup] recaps=${rc.sent}`); }
        catch (e) { console.warn("[hosted-lineup] recaps failed:", e); }
        for (const game of addOnGames()) {
          try { await game.halfHourly?.(db, now); } catch (e) { console.warn(`[hosted-fun] ${game.kind} half-hour step failed:`, e); }
        }
      }
      if (!("skipped" in r) && Object.values(r.did).some((n) => (n ?? 0) > 0)) {
        console.log(`[hosted-fun] schedule=${r.scheduleRows} ${Object.entries(r.did).map(([what, n]) => `${what}=${n}`).join(" ")}`);
      }
    } finally {
      running = false;
    }
  }, { label: "hosted-fun" });
  const main = everyMs(TICK_MS, run, "funWorker");
  const lockTick = workerTick("funWorker:locks", LOCK_TICK_MS, async () => {
    if (running || lockRun) return;
    lockRun = (async () => {
      for (const game of addOnGames()) await game.everyMinute?.({ db, nowMs: clockNow(), lookup: deps.lookup, lineups: deps.lineups });
    })();
    try { await lockRun; } finally { lockRun = null; }
  }, { label: "hosted-fun" });
  const locks = everyMs(LOCK_TICK_MS, lockTick, "funWorker:locks");
  const booted = run();
  console.log("[hosted-fun] registered (5m tick; picks lock on a 1m tick; schedule refresh 10m)");
  return { tick: run, lockTick, booted, stop: () => { main.stop(); locks.stop(); } };
}
