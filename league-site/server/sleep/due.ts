/**
 * What the site has to do by the clock, and when. On a free host the server sleeps when nobody visits, so each piece of
 * clock work says the instant it is next due: the catch-up (catchUp.ts) plays the missed ones back in order, and the
 * wake-up (wake.ts) has the database start the server for the coming ones.
 *
 * An instant is the one a server that never slept would have acted at: the first tick of the job's own schedule at or
 * after the deadline.
 */
import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { hostedDrafts, hostedFranchises, hostedLeagues, hostedNotifications } from "../../../shared/models/hostedLeagues";
import { hostedDailyPicks, hostedDaySchedule } from "../../../shared/models/hostedFun";
import { hostedTrades, hostedWaiverClaims } from "../../../shared/models/hostedTransactions";
import { hostedDraftsV2 } from "../../../shared/models/hostedDraftsV2";
import { isSlowDraft } from "../../../shared/hosted/draftMath";
import { etDate, etWallMs, minutesToHhmm, shiftIsoDay } from "../../../shared/hosted/etTime";
import { contractModeOn } from "../../../shared/hosted/keeperSalaryCap";
import { nextRunAt } from "../../../shared/hosted/waivers";
import { FUN_KINDS } from "../../../shared/hosted/funRules";
import { settingsOf, tickAuctions } from "../../../server/hosted/auctionEngine";
import { tickExpiredDrafts, tickScheduledStarts, type BeforeDraftStart, type PoolRankedResolver } from "../../../server/hosted/clockWorker";
import type { HostedDb } from "../../../server/hosted/core/db";
import type { FactsLookup } from "../../../server/hosted/draftLegality";
import { scoresByDay, sweepDaySnapshots } from "../../../server/hosted/dayLineups";
import { draftStartErrorFor } from "../../../server/hosted/draftStart";
import { runFunTick, type FunWorkerDeps } from "../../../server/hosted/fun/funWorker";
import { AUTO_START_FROM_HOUR_ET } from "../../../server/hosted/fun/startActive";
import { DRAFT_REMINDER_LEAD_MS } from "../../../server/hosted/fun/onboarding";
import { inSeasonLive } from "../../../server/hosted/leagueScope";
import { waiverSettingsOf } from "../../../server/hosted/waiverEngine";
import { tableExists } from "../../../server/hosted/schemaProbe";
import { nextFire, previousFire } from "../../../server/jobs/cronMath";
import { isFinalStatus, isVoidStatus } from "../../../server/hosted/fun/daySchedule";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** One piece of clock work. */
export interface ClockWork {
  name: string;
  /** The next instant after `afterMs` it acts at, as the league stands now; null when nothing is coming. */
  next(afterMs: number, nowMs: number): Promise<number | null>;
  /** Act at `atMs`. The caller sets the clock (runWithClock). */
  run(atMs: number): Promise<unknown>;
  /** False: it waits for the server to be up for something else, and is caught up then. */
  wakes: boolean;
}

export interface ClockWorkDeps {
  db: HostedDb;
  /** A registered job's cron, or null when the site does not run it. */
  cronOf(job: string): string | null;
  runJob(job: string, atMs: number): Promise<unknown>;
  rankedPool: PoolRankedResolver;
  beforeDraftStart?: BeforeDraftStart;
  lookup: FactsLookup;
  fun: FunWorkerDeps;
}

const least = (times: readonly (number | null | undefined)[]): number | null => {
  const real = times.filter((t): t is number => t != null && Number.isFinite(t));
  return real.length ? Math.min(...real) : null;
};
const ms = (v: Date | string | number | null | undefined): number | null => (v == null ? null : new Date(v).getTime());

/** The first of these Eastern wall times (minutes after midnight) past `afterMs`, in daylight or standard time. */
export function nextEtTime(afterMs: number, minutes: readonly number[]): number {
  const day = etDate(afterMs);
  return least([day, shiftIsoDay(day, 1)].flatMap((d) => minutes.map((m) => etWallMs(d, minutesToHhmm(m)))).filter((t) => t > afterMs))!;
}

/** The job tick that handles each deadline; the earliest one past `afterMs`. */
export const nextTickFor = (cron: string, deadlines: readonly (number | null)[], afterMs: number): number | null =>
  least(deadlines.map((d) => (d == null ? null : nextFire(cron, d))).filter((t) => t != null && t > afterMs));

// ── Drafts ───────────────────────────────────────────────────────────────────

const notSampleSql = sql`${hostedDraftsV2.leagueId} not in (select id from hosted_leagues where visibility = 'sample')`;

/** A pick clock longer than 15 minutes: nobody has to be in the room, so the server may sleep through it. */
const runsSlow = (d: { format?: string | null; pickClockSeconds: number | null }): boolean =>
  isSlowDraft(d.format === "auction" ? { pickClockSeconds: settingsOf(d).bidClockSeconds } : d);

type DraftRow = typeof hostedDraftsV2.$inferSelect;
const clockedDrafts = (db: HostedDb): Promise<DraftRow[]> => db.select().from(hostedDraftsV2).where(and(
  ne(hostedDraftsV2.mode, "offline"), notSampleSql,
  or(and(eq(hostedDraftsV2.status, "active"), isNotNull(hostedDraftsV2.currentPickDeadline)), and(eq(hostedDraftsV2.status, "scheduled"), isNotNull(hostedDraftsV2.scheduledAt))),
));

/**
 * A slow draft's start, picks and auction lots, each made at the moment it was due, so the next manager's clock runs
 * from then and not from when the server woke.
 *
 * A live draft is left to the clock worker, which starts it or picks up its clock now: a live draft keeps the server
 * awake, so a gap in one is an outage, and no manager should lose picks to a server they could not reach.
 */
function slowDrafts(deps: ClockWorkDeps): ClockWork {
  const { db } = deps;
  // The engine acts on a deadline that has passed, never on the instant itself.
  const dueAt = (d: DraftRow) => ms(d.status === "active" ? d.currentPickDeadline : d.scheduledAt)! + 1;
  const tried = new Set<string>();
  const key = (d: DraftRow) => `${d.id}:${d.status}:${dueAt(d)}`;
  const open = async () => {
    const rows = (await clockedDrafts(db)).filter((d) => runsSlow(d) && !tried.has(key(d)));
    const scheduled = rows.filter((d) => d.status === "scheduled");
    if (!scheduled.length) return rows;
    const leagues: { id: string; settings: unknown }[] = await db.select({ id: hostedLeagues.id, settings: hostedLeagues.settings }).from(hostedLeagues).where(inArray(hostedLeagues.id, scheduled.map((d) => d.leagueId)));
    const settings = new Map(leagues.map((l) => [l.id, l.settings]));
    // A start that failed waits for the commissioner to move it.
    return rows.filter((d) => d.status === "active" || !draftStartErrorFor(settings.get(d.leagueId), d.id, d.scheduledAt));
  };
  return {
    name: "slow drafts",
    wakes: true,
    next: async () => least((await open()).map(dueAt)),
    run: async (atMs) => {
      for (const d of (await open()).filter((x) => dueAt(x) <= atMs)) {
        tried.add(key(d)); // One that fails is left to the clock worker, which tries again and logs it.
        if (d.status === "scheduled") await tickScheduledStarts(db, atMs, deps.beforeDraftStart, 1, d.id);
        else if (d.format === "auction") await tickAuctions(db, deps.rankedPool, atMs, d.id);
        else await tickExpiredDrafts(db, deps.rankedPool, atMs, deps.lookup, 1, d.id);
      }
    },
  };
}

// ── Waivers, trades, the blind auction, contract years ───────────────────────

/** When each accepted trade's review ends. */
async function reviewEnds(db: HostedDb): Promise<number[]> {
  const r = await db.execute(sql`select t.review->>'windowEndsAt' as ends from hosted_transactions t
    join hosted_trades d on d.id::text = t.ref->>'tradeId' where d.status = 'accepted' and t.review->>'windowEndsAt' is not null`);
  return rowsOf(r).map((x) => Date.parse(String(x.ends))).filter(Number.isFinite);
}

export const rowsOf = (r: unknown): Record<string, unknown>[] => (Array.isArray(r) ? r : (r as { rows?: Record<string, unknown>[] })?.rows ?? []);

/** Moves held for "tomorrow", the trade deadline and a blocked trade's retry all turn on the Eastern day. */
const DAY_TURNS = [5];

/** A moment that comes round, before `afterMs` too: its job's tick can still be ahead (due 12:05, tick 12:15, now 12:10). */
const around = <T>(afterMs: number, next: (fromMs: number) => T): T[] => [next(afterMs - HOUR), next(afterMs)];

function job(deps: ClockWorkDeps, name: string, wakes: boolean, next: (cron: string, afterMs: number, nowMs: number) => Promise<number | null>): ClockWork {
  return {
    name, wakes,
    next: async (afterMs, nowMs) => { const cron = deps.cronOf(name); return cron ? next(cron, afterMs, nowMs) : null; },
    run: (atMs) => deps.runJob(name, atMs),
  };
}

function waivers(deps: ClockWorkDeps): ClockWork {
  return job(deps, "hosted-waivers", true, async (cron, after) => {
    const claims: { at: Date; leagueId: string }[] = await deps.db.selectDistinct({ at: hostedWaiverClaims.processAfter, leagueId: hostedWaiverClaims.leagueId }).from(hostedWaiverClaims).where(eq(hostedWaiverClaims.status, "pending"));
    const reviews = await reviewEnds(deps.db);
    if (!claims.length && !reviews.length) return null;
    // A league with claims in has a run at each of its scheduled times, whichever claims are ready by then.
    const leagues: { settings: unknown; kind: string }[] = claims.length ? await deps.db.select({ settings: hostedLeagues.settings, kind: hostedLeagues.kind }).from(hostedLeagues).where(inArray(hostedLeagues.id, claims.map((c) => c.leagueId))) : [];
    const runs = leagues.flatMap((l) => around(after, (from) => nextRunAt(waiverSettingsOf(l), from)));
    return nextTickFor(cron, [...claims.map((c) => ms(c.at)), ...runs, ...reviews, ...around(after, (from) => nextEtTime(from, DAY_TURNS))], after);
  });
}

/** Hours before an offer or a review ends that its reminder goes out (remindExpiringTrades, remindReviewClosing). */
const REMINDERS_BEFORE = { offer: [12], review: [6, 24] };

function trades(deps: ClockWorkDeps): ClockWork {
  return job(deps, "hosted-trades", true, async (cron, after) => {
    const open: { status: string; expiresAt: Date | null }[] = await deps.db.select({ status: hostedTrades.status, expiresAt: hostedTrades.expiresAt }).from(hostedTrades).where(inArray(hostedTrades.status, ["offered", "accepted"]));
    if (!open.length) return null;
    const withReminders = (end: number, hours: number[]) => [end, ...hours.map((h) => end - h * HOUR)];
    const offers = open.flatMap((t) => (t.status === "offered" && t.expiresAt ? withReminders(ms(t.expiresAt)!, REMINDERS_BEFORE.offer) : []));
    const reviews = (await reviewEnds(deps.db)).flatMap((end) => withReminders(end, REMINDERS_BEFORE.review));
    return nextTickFor(cron, [...offers, ...reviews, ...around(after, (from) => nextEtTime(from, DAY_TURNS))], after);
  });
}

function blindAuction(deps: ClockWorkDeps): ClockWork {
  return job(deps, "hosted-blind-auction", true, async (cron, after) => {
    if (!(await tableExists(deps.db, "hosted_blind_lots"))) return null;
    const lots = rowsOf(await deps.db.execute(sql`select distinct closes_at from hosted_blind_lots where status = 'open'`));
    return nextTickFor(cron, lots.map((l) => ms(l.closes_at as Date | string)), after);
  });
}

/** Contract windows open and close with the Eastern day, so one run just after each midnight is every run that acts. */
function contractYears(deps: ClockWorkDeps): ClockWork {
  return job(deps, "hosted-contract-years", true, async (cron, after) => {
    const leagues: { settings: unknown }[] = await deps.db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(ne(hostedLeagues.visibility, "sample"));
    return leagues.some((l) => contractModeOn(l.settings)) ? nextTickFor(cron, around(after, (from) => nextEtTime(from, [0])), after) : null;
  });
}

// ── Daily jobs ───────────────────────────────────────────────────────────────

/** Each missed day matters: a week that ended, a deadline that passed, a recap that is owed. In time order. */
export const EVERY_DAY_JOBS = ["hosted-legality", "hosted-keeper-cuts", "hosted-score-weeks", "hosted-weekly-recap"] as const;
/** Only the last run matters: a snapshot of now, a cleanup, a check. They never wake the server by themselves. */
export const LATEST_ONLY_JOBS = [
  "keeper-lock-reminder", "hosted-room-fill-deadline", "hosted-value-snapshots", "hosted-notification-retention", "hosted-backfill-actives",
  "hosted-league-backups", "hosted-ledger-gaps", "hosted-discord-matchups", "hosted-discord-events",
] as const;

const daily = (deps: ClockWorkDeps, name: string): ClockWork => job(deps, name, true, async (cron, after) => nextFire(cron, after + 1));
const latestOnly = (deps: ClockWorkDeps, name: string): ClockWork => job(deps, name, false, async (cron, after, now) => {
  const last = previousFire(cron, now);
  return last != null && last > after ? last : nextFire(cron, Math.max(after, now) + 1);
});

// ── Lineups and picks ────────────────────────────────────────────────────────

/**
 * The day's seats, taken just after midnight (a planned lineup goes in), when auto-start runs, and before midnight. A
 * never-sleeping server takes them every five minutes; between these, only a move changes them, and the catch-up takes
 * them again after each step it plays.
 */
const SEAT_TIMES = [5, AUTO_START_FROM_HOUR_ET * 60 + 5, 23 * 60 + 55];
export const seatsNeeded = async (db: HostedDb): Promise<boolean> => (await db.select().from(hostedLeagues).where(inSeasonLive())).some(scoresByDay);

function daySeats(deps: ClockWorkDeps): ClockWork {
  return {
    name: "day seats",
    wakes: false, // Nobody can move while the server sleeps, so the catch-up takes the same seats.
    next: async (after) => ((await seatsNeeded(deps.db)) ? nextEtTime(after, SEAT_TIMES) : null),
    run: (atMs) => sweepDaySnapshots(deps.db, atMs),
  };
}

const AUTO_PICK_LEAD_MS = 30 * MINUTE;

/** The fun formats: picks lock at first pitch, auto-picks go in half an hour before, days and seasons settle overnight. */
function funPicks(deps: ClockWorkDeps): ClockWork {
  const { db } = deps;
  return {
    name: "picks and polls",
    wakes: true,
    next: async (after) => {
      const leagues: { kind: string; settings: unknown }[] = await db.select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues)
        .where(and(inArray(hostedLeagues.state, ["setup", "predraft", "drafting", "in_season"]), ne(hostedLeagues.visibility, "sample")));
      const polls = leagues.map((l) => (l.settings as { draftPoll?: { closesAt?: string; closedAt?: string | null } } | null)?.draftPoll)
        .map((p) => (p?.closesAt && !p.closedAt ? Date.parse(p.closesAt) : null));
      if (!leagues.some((l) => (FUN_KINDS as string[]).includes(l.kind))) return least(polls.filter((t) => t != null && t > after));
      const locks: { at: Date | null }[] = await db.selectDistinct({ at: hostedDailyPicks.lockAt }).from(hostedDailyPicks).where(eq(hostedDailyPicks.status, "pending"));
      const leads = (await firstPitches(db, etDate(after), etDate(after + 48 * HOUR))).map((t) => t - AUTO_PICK_LEAD_MS);
      return least([...polls, ...locks.map((l) => ms(l.at)), ...leads, nextEtTime(after, [2 * 60 + 35])].filter((t) => t != null && t > after));
    },
    run: (atMs) => runFunTick(db, deps.fun, atMs, { refreshSchedule: false }),
  };
}

type Game = { gameDate: string; startUtc: Date | null; status: string };
const gamesOver = (db: HostedDb, from: string, to: string): Promise<Game[]> => db.select({ gameDate: hostedDaySchedule.gameDate, startUtc: hostedDaySchedule.startUtc, status: hostedDaySchedule.status }).from(hostedDaySchedule)
  .where(and(sql`${hostedDaySchedule.gameDate} between ${from} and ${to}`, isNotNull(hostedDaySchedule.startUtc)));

/** Each day's first pitch. */
async function firstPitches(db: HostedDb, from: string, to: string): Promise<number[]> {
  const first = new Map<string, number>();
  for (const g of await gamesOver(db, from, to)) {
    if (isVoidStatus(g.status)) continue;
    const at = ms(g.startUtc)!;
    first.set(String(g.gameDate), Math.min(first.get(String(g.gameDate)) ?? Infinity, at));
  }
  return Array.from(first.values());
}

// ── Together ─────────────────────────────────────────────────────────────────

/** Everything the site does by the clock. Where two are due at one instant, the earlier in this list goes first. */
export function clockWork(deps: ClockWorkDeps): ClockWork[] {
  return [
    slowDrafts(deps), daySeats(deps), funPicks(deps), waivers(deps), trades(deps), blindAuction(deps), contractYears(deps),
    ...EVERY_DAY_JOBS.map((name) => daily(deps, name)), ...LATEST_ONLY_JOBS.map((name) => latestOnly(deps, name)),
  ];
}

export interface NextDue { at: number; what: string }

/** Lock alerts go out in the two hours before a lock, and a game is over well within six hours of its first pitch. */
const BEFORE_GAMES_MS = 2 * HOUR;
const GAME_MAX_MS = 6 * HOUR;
/** A live room opens ahead of its draft, so the server is up when managers arrive. */
const BEFORE_LIVE_DRAFT_MS = 15 * MINUTE;
/** The server wakes at least this often, so the free database, which pauses after a quiet week, always sees real use. */
export const MAX_SLEEP_MS = 12 * HOUR;

/**
 * What must not be slept through while it goes on: a live draft (now, or the time it starts), and the games of a day
 * some league is scoring. `at` is `nowMs` while one is on.
 */
async function liveMoments(db: HostedDb, nowMs: number): Promise<NextDue[]> {
  const out: NextDue[] = [];
  for (const d of await clockedDrafts(db)) {
    if (d.status === "scheduled") {
      const start = ms(d.scheduledAt)!;
      if (start - DRAFT_REMINDER_LEAD_MS > nowMs) out.push({ at: start - DRAFT_REMINDER_LEAD_MS, what: "a draft reminder" });
      // A start that failed stays scheduled in the past; it holds nothing awake.
      if (!runsSlow(d) && start > nowMs - HOUR) out.push({ at: Math.max(nowMs, start - BEFORE_LIVE_DRAFT_MS), what: "a live draft" });
    } else if (!runsSlow(d)) out.push({ at: nowMs, what: "a live draft" });
  }
  const scoring = await db.select({ id: hostedLeagues.id }).from(hostedLeagues).where(inSeasonLive()).limit(1);
  if (scoring.length) {
    for (const g of await gamesOver(db, etDate(nowMs - 24 * HOUR), etDate(nowMs + 48 * HOUR))) {
      const start = ms(g.startUtc)!;
      if (isFinalStatus(g.status) || isVoidStatus(g.status) || start + GAME_MAX_MS < nowMs) continue;
      out.push({ at: Math.max(nowMs, start - BEFORE_GAMES_MS), what: "live games" });
    }
  }
  return out;
}

/** The next instant the server has to be up for, and why. Never further off than MAX_SLEEP_MS. */
export async function nextDue(db: HostedDb, works: readonly ClockWork[], nowMs: number): Promise<NextDue> {
  const due = await liveMoments(db, nowMs);
  for (const w of works) {
    if (!w.wakes) continue;
    const at = await w.next(nowMs, nowMs);
    if (at != null) due.push({ at: Math.max(at, nowMs), what: w.name });
  }
  const [notice]: { at: Date | string | null }[] = await db.select({ at: sql<Date | string | null>`min(${hostedNotifications.scheduledAt})` }).from(hostedNotifications).where(eq(hostedNotifications.status, "pending"));
  if (notice?.at) due.push({ at: Math.max(ms(notice.at)!, nowMs), what: "a notice" });
  due.push({ at: nowMs + MAX_SLEEP_MS, what: "a check" });
  return due.reduce((first, d) => (d.at < first.at ? d : first));
}
