/**
 * Draft clock worker — the server-authoritative timer (FR-DFT-1/7).
 * Scans active drafts whose pick deadline has passed and resolves them via
 * the engine's expireCurrentPick (autopick). Deadlines live in the DB, so a
 * restart loses nothing: the next tick recomputes from persisted state.
 *
 * tickExpiredDrafts is pure-ish (db + pool resolver injected) and tested on
 * pglite; registerHostedClockWorker wires it to the real db on an interval.
 */
import { dbPoolBudgetFromEnv, isTransientDbError, logTickFailure } from "../lib/dbPoolConfig";
import { mapLimit } from "../lib/mapLimit";
import { and, eq, lt, isNotNull, ne } from "drizzle-orm";
import { clockNow } from "../lib/clock";

import { everyMs, workerTick } from "./tick";
import { tableExistsOrThrow } from "./schemaProbe";
import { hostedDrafts } from "../../shared/models/hostedLeagues";
import { expireCurrentPick, extendClocksAfterRestart, type DraftLegality } from "./draftEngine";
import { type RestartGrace } from "./draftClockTools";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { tickAuctions } from "./auctionEngine";
import { launchDraft } from "./draftLaunch";
import { draftStartErrorFor, recordDraftStartError } from "./draftStart";
import { notifyDraftStartFailed } from "./notifyEvents";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { isSample } from "./leagueViewer";
import { notSampleLeague } from "./leagueScope";
import { notDemoLeague } from "./demoLeagues";
import { franchiseForDraftPick } from "../../shared/hosted/draftMath";
import { autopickIdsFor, type FactsLookup } from "./draftLegality";
import { leagueById } from "./rows";

/**
 * Runs right before a scheduled draft starts. A failure
 * never blocks the start. "deferred" holds the start for a later tick with no error recorded and no failed-start
 * notice (football playoff spec EN1: Waiting for the Field, when the field is not confirmed yet).
 */
export type BeforeDraftStart = (draftId: string) => Promise<unknown>;
export const START_DEFERRED = "deferred";
/**
 * Playoff Draft position limits as a draft legality check: the players a team may still
 * draft given what it has, in the order an autopick takes them (a room's counted slots first, E6), or null
 * when the league sets no pick rule. The engine runs every autopick's queue and ranked list through it
 * (clock expiry, pick-from-queue on the clock, automated draft).
 */
export function makeLegalFilter(lookup: FactsLookup): DraftLegality {
  return async (tx, draft, franchiseId, ids, opts) => {
    // The league's id too: Max Players From One MLB Team reads the team's roster by it, and is off without it (AU6).
    const [league] = await tx.select({ id: hostedLeagues.id, kind: hostedLeagues.kind, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
    // Setup tiers: Medium's hitter/pitcher counts, Advanced's slot fit, nothing for Simple; a room's draft caps (F7).
    return autopickIdsFor(tx, league, draft.id, franchiseId, ids, lookup, ids, opts);
  };
}

/**
 * Drafts the clock works on at once (football playoff spec SC2): the main pool less the job-lock client and two
 * connections kept for requests, so 3 at the default DB_POOL_MAX of 6, and never fewer than 1. Each draft's pick runs
 * in its own transaction on its own connection, so a slow draft no longer holds up every other draft's clock.
 */
export function clockConcurrency(poolMax: number): number {
  return Math.max(1, poolMax - 1 - 2);
}
export const EXPIRY_CONCURRENCY = clockConcurrency(dbPoolBudgetFromEnv().main.max);
/** Scheduled starts at once: a start can rebuild a pool first (beforeStart), so fewer than the expiry pass. */
export const START_CONCURRENCY = Math.min(2, EXPIRY_CONCURRENCY);

/**
 * Drafts whose scheduled start has passed begin on their own (Yahoo/ESPN behavior). An offline draft never does
 *. A start that throws (WP4 4.2: too few claimed seats, for one) is recorded under the league's
 * settings.draftStart.error, told to the commissioner and co-commissioners once, and skipped on later ticks until
 * its start time changes (rescheduleDraft clears the record), instead of failing again every five seconds. A passing
 * database error (isTransientDbError) is not recorded: the next tick tries again. `only`: this draft alone.
 */
export async function tickScheduledStarts(db: HostedDb, nowMs: number, beforeStart?: BeforeDraftStart, concurrency = START_CONCURRENCY, only?: string): Promise<{ started: number; skipped: number; errors: { draftId: string; code: string; message: string }[] }> {
  const due = await db
    .select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, scheduledAt: hostedDrafts.scheduledAt })
    .from(hostedDrafts)
    .where(and(eq(hostedDrafts.status, "scheduled"), ne(hostedDrafts.mode, "offline"), isNotNull(hostedDrafts.scheduledAt), lt(hostedDrafts.scheduledAt, new Date(nowMs)), notDemoLeague(hostedDrafts.leagueId), only ? eq(hostedDrafts.id, only) : undefined));
  const out = { started: 0, skipped: 0, errors: [] as { draftId: string; code: string; message: string }[] };
  // The query keeps only drafts with a start time (isNotNull above).
  await mapLimit(due as { id: string; leagueId: string; scheduledAt: Date }[], concurrency, async (d) => {
    const league = await leagueById(db, d.leagueId);
    // A sample's clock is frozen (server/hosted/sample.ts): its scheduled draft is part of the picture and never starts.
    if (league && isSample(league)) { out.skipped++; return; }
    if (league && draftStartErrorFor(league.settings, d.id, d.scheduledAt)) { out.skipped++; return; }
    const before = beforeStart ? await beforeStart(d.id).catch((e) => { console.warn(`[hosted-clock] draft ${d.id} pre-start hook failed:`, e); }) : undefined;
    if (before === START_DEFERRED) { out.skipped++; return; }
    try { await launchDraft(db, d.id, league?.commissionerUserId ?? "system", nowMs); out.started++; }
    catch (err) {
      // A passing database hiccup is not a
      // failed start. Recording it would hold the draft until the commissioner moved it and tell them it failed; instead
      // nothing is recorded or sent, and the next tick, five seconds on, starts it.
      if (isTransientDbError(err)) {
        out.skipped++;
        console.warn(`[hosted-clock] draft ${d.id}: start hit a passing database error, trying again next tick: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      const code = err instanceof DraftEngineError ? err.code : "error";
      const message = err instanceof Error ? err.message : String(err);
      out.errors.push({ draftId: d.id, code, message });
      await recordDraftStartError(db, d.leagueId, { draftId: d.id, scheduledAt: d.scheduledAt, code, message }, nowMs)
        .catch((e) => console.error(`[hosted-clock] draft ${d.id}: could not record the failed start:`, e));
      if (league) await notifyDraftStartFailed(db, league, d, { code, message }, nowMs);
    }
  });
  return out;
}

/** Playoff Draft position limits apply to autopick too: drop players the on-clock team may not take (and a room orders its counted slots first, E6). */
export async function legalPoolForOnClock(db: HostedDb, draft: any, rankedPool: string[], lookup: FactsLookup): Promise<string[]> {
  const [league] = await db.select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (draft.currentPickNo == null) return rankedPool;
  const fid = franchiseForDraftPick(draft.currentPickNo, draft);
  // Positions for the top 400 only, as before; a player past them is checked with none.
  return (await autopickIdsFor(db, league, draft.id, fid, rankedPool, lookup, rankedPool.slice(0, 400))) ?? rankedPool;
}

import type { PoolFilter } from "./pool";

export type PoolRankedResolver = (filter: PoolFilter, ctx?: { leagueId?: string | null }) => Promise<string[]>;

export interface TickResult {
  scanned: number;
  expired: number;
  completed: number;
  errors: { draftId: string; message: string }[];
}

export async function tickExpiredDrafts(
  db: HostedDb,
  resolveRankedPool: PoolRankedResolver,
  nowMs: number,
  lookup?: FactsLookup,
  concurrency = EXPIRY_CONCURRENCY,
  /** This draft alone, when given. */
  only?: string,
): Promise<TickResult> {
  const due = await db
    .select()
    .from(hostedDrafts)
    .where(and(
      eq(hostedDrafts.status, "active"),
      isNotNull(hostedDrafts.currentPickDeadline),
      lt(hostedDrafts.currentPickDeadline, new Date(nowMs)),
      notSampleLeague(hostedDrafts.leagueId),
      notDemoLeague(hostedDrafts.leagueId),
      only ? eq(hostedDrafts.id, only) : undefined,
    ));
  const result: TickResult = { scanned: due.length, expired: 0, completed: 0, errors: [] };
  // SC2: a few drafts at once, each draft's failure its own.
  await mapLimit(due, concurrency, async (draft: any) => {
    try {
      const rankedPool = await resolveRankedPool(draft.poolFilter as PoolFilter, { leagueId: draft.leagueId });
      // Legality is checked inside the pick's transaction for the team actually on the clock (a traded pick's owner),
      // and covers the queue too, not only the ranked list.
      const r: any = await expireCurrentPick(db, draft.id, rankedPool, nowMs, lookup ? { legal: makeLegalFilter(lookup) } : {});
      if (!r.skipped) result.expired++;
      if (r.completed) result.completed++;
    } catch (err) {
      result.errors.push({ draftId: draft.id, message: err instanceof Error ? err.message : String(err) });
    }
  });
  return result;
}

/**
 * True while any draft is live (status active). One indexed read. A sample league's draft is left out: it is frozen
 * (sampleDrafts.ts) and both expiry passes skip it, so it must not hold the fast tick on for good.
 */
export async function anyLiveDraft(db: HostedDb): Promise<boolean> {
  const rows = await db.select({ id: hostedDrafts.id }).from(hostedDrafts).where(and(eq(hostedDrafts.status, "active"), notSampleLeague(hostedDrafts.leagueId), notDemoLeague(hostedDrafts.leagueId))).limit(1);
  return rows.length > 0;
}

/**
 * Drafts on a clock of their own, which the passes above leave out: the site hands its pass for them to the worker
 * (server/index.ts gives FanRanked's demo leagues, demo/draftClock.ts). `live` keeps the fast tick on while one is going.
 */
export type OwnClockDrafts = (db: HostedDb, resolveRankedPool: PoolRankedResolver) => Promise<{ live: boolean; errors: { draftId: string; message: string }[] }>;

export interface ClockTickDeps {
  beforeStart?: BeforeDraftStart;
  /** Player facts for Playoff Draft position limits; loaded only when a draft is live. */
  lookup?: () => Promise<FactsLookup>;
  ownClockDrafts?: OwnClockDrafts;
  now?: () => number;
}

/**
 * One 5-second clock tick. Scheduled starts go first, so a draft that starts on this tick counts as live in the
 * same tick. With no live draft there is no pick or auction lot to expire (both live in hosted_drafts with status
 * active), so those reads are skipped. `live` feeds the 1-second fast tick's gate. A failed start pass is handed
 * back as `startError` after the expiry passes ran, so one bad start never holds up a live draft's clock.
 */
export async function runClockTick(db: HostedDb, resolveRankedPool: PoolRankedResolver, deps: ClockTickDeps = {}): Promise<{ live: boolean; startError: unknown }> {
  const now = deps.now ?? clockNow;
  let startError: unknown = null;
  try {
    const st = await tickScheduledStarts(db, now(), deps.beforeStart);
    if (st.started || st.errors.length) {
      console.log(`[hosted-clock] auto-started ${st.started} draft(s), failed ${st.errors.length}`);
      for (const e of st.errors) console.error(`[hosted-clock] draft ${e.draftId} did not start (${e.code}): ${e.message}`);
    }
  } catch (e) { startError = e; }
  // A demo league's draft keeps its own clock (ownClockDrafts); it holds the fast tick on like any live draft.
  const demo = await deps.ownClockDrafts?.(db, resolveRankedPool).catch((e) => { console.error("[hosted-clock] demo drafts:", e); return null; });
  for (const e of demo?.errors ?? []) console.error(`[hosted-clock] demo draft ${e.draftId}: ${e.message}`);
  const live = (await anyLiveDraft(db)) || !!demo?.live;
  if (!live) return { live, startError };
  const lookup = deps.lookup ? await deps.lookup() : undefined;
  const r = await tickExpiredDrafts(db, resolveRankedPool, now(), lookup);
  if (r.expired > 0 || r.errors.length > 0) {
    console.log(`[hosted-clock] expired=${r.expired} completed=${r.completed} errors=${r.errors.length}`);
    for (const e of r.errors) console.error(`[hosted-clock] draft ${e.draftId}: ${e.message}`);
  }
  const a = await tickAuctions(db, resolveRankedPool, now());
  if (a.settled > 0 || a.nominated > 0 || a.errors.length > 0) {
    console.log(`[hosted-clock] auction settled=${a.settled} nominated=${a.nominated} completed=${a.completed} errors=${a.errors.length}`);
    for (const e of a.errors) console.error(`[hosted-clock] auction ${e.draftId}: ${e.message}`);
  }
  return { live, startError };
}

// Five seconds: a live 60-second pick no longer sits at 0:00 for up to 15 s before the
// autopick. Each tick is two small reads while no draft is live (scheduled starts, any live draft) and four
// while one is (plus expired picks and expired auction lots); perf, Oct 3 2026: the live check used to be its
// own 5-second worker with its own lock, and the two expiry reads ran on every tick.
export const TICK_MS = 5_000;
/** The expired-pick pass while a draft is live, so a two-second auto-draft countdown lands on time. */
export const FAST_TICK_MS = 1_000;
/**
 * The worker's gate. It used to switch itself off for good on any error whose message said
 * "does not exist", so one bad query (a missing column in a new feature, a dropped temp table) stopped
 * every draft clock until the next deploy. Now only the startup check turns it off, and only when the
 * hosted_drafts table is really missing (migration 0029 unapplied); while off it looks again every
 * `recheckEvery` ticks and comes back on its own. Any error inside a tick is logged and the next tick runs.
 * A probe that cannot reach the database is not a missing table: the clock
 * pauses the same way, but the log says the database is unreachable, and the boot step (the restart
 * grace that keeps a manager from being autopicked because the server was down) runs once it is back.
 */
export function createClockGate(deps: {
  probe: () => Promise<boolean>;
  boot?: () => Promise<void>;
  tick: () => Promise<void>;
  recheckEvery?: number;
  log?: (msg: string, err?: unknown) => void;
}) {
  const log = deps.log ?? ((msg: string, err?: unknown) => (err ? console.error(msg, err) : console.warn(msg)));
  const recheckEvery = deps.recheckEvery ?? 12; // a minute at 5-second ticks
  const state = { ready: false, disabled: false, skipped: 0, bootPending: false };
  const runBoot = async () => {
    if (!deps.boot) return;
    try { await deps.boot(); } catch (e) { log("[hosted-clock] boot step failed:", e); }
  };
  /** "unreachable" when the database could not be asked; any other probe error reads as missing, as before. */
  const probe = async (): Promise<boolean | "unreachable"> => {
    try { return await deps.probe(); } catch (e) { return isTransientDbError(e) ? "unreachable" : false; }
  };
  const booted = (async () => {
    const found = await probe();
    if (found !== true) {
      state.disabled = true;
      state.bootPending = found === "unreachable";
      log(found === "unreachable"
        ? "[hosted-clock] database unreachable at startup; clock paused, checking again every minute"
        : "[hosted-clock] hosted_drafts missing (migration 0029 unapplied); clock paused, checking again every minute");
    } else {
      await runBoot();
    }
    state.ready = true;
  })();
  const run = async () => {
    if (!state.ready) return;
    if (state.disabled) {
      if (++state.skipped % recheckEvery !== 0) return;
      if ((await probe()) !== true) return;
      state.disabled = false;
      log("[hosted-clock] hosted_drafts found; clock running");
      if (state.bootPending) { state.bootPending = false; await runBoot(); }
    }
    try { await deps.tick(); }
    catch (e) {
      // A full pooler (deploy overlap) logs one short warning; the next tick, 5 seconds on, tries again.
      if (isTransientDbError(e)) logTickFailure("[hosted-clock]", e);
      else log("[hosted-clock] tick failed:", e);
    }
  };
  return { run, state, booted };
}

/** Wire the worker to the real database. Called once from server startup. */
export function registerHostedClockWorker(db: HostedDb, resolveRankedPool: PoolRankedResolver, opts: Pick<ClockTickDeps, "beforeStart" | "ownClockDrafts"> & { restartGrace?: RestartGrace } = {}) {
  /** Any draft live as of the last 5-second tick: gates the 1-second tick. */
  let live = false;
  const gate = createClockGate({
    probe: () => tableExistsOrThrow(db, "hosted_drafts"),
    // Restart grace: before the first tick, give the pick on the clock in each live draft another
    // minute, so a deploy never burns a manager's pick while they could not reach the server.
    boot: async () => {
      const g = await extendClocksAfterRestart(db, clockNow(), opts.restartGrace);
      if (g.extended) console.log(`[hosted-clock] extended ${g.extended} clock(s) after the restart`);
    },
    // Worker health (WP5): the heartbeat, cross-instance lock and error record wrap the tick inside the gate, so a
    // paused clock (table missing at boot) still counts as alive and a tick error shows on the admin Jobs page.
    tick: workerTick("clockWorker", TICK_MS, async () => {
      const r = await runClockTick(db, resolveRankedPool, {
        beforeStart: opts.beforeStart,
        ownClockDrafts: opts.ownClockDrafts,
        lookup: async () => (await import("./fun/playerFacts")).lookupPlayerFacts as any,
      });
      live = r.live;
      if (r.startError) throw r.startError;
    }, { label: "hosted-clock" }),
  });
  const run = gate.run;
  const timers = [everyMs(TICK_MS, run, "clockWorker")];
  // Auto-draft countdowns run two seconds, shorter than the 5-second tick: while any draft is live,
  // a one-second pass settles just the expired picks. The main tick keeps the live flag current (it used to be a
  // separate 5-second clockWorker:live worker), and the flag gates the fast tick before its lock, so with no live
  // draft the 1-second tick costs no query at all. A draft that goes live is seen by the next
  // 5-second tick, as before.
  timers.push(everyMs(FAST_TICK_MS, workerTick("clockWorker:fast", FAST_TICK_MS, async () => {
    if (!live || !gate.state.ready || gate.state.disabled) return;
    const { lookupPlayerFacts } = await import("./fun/playerFacts");
    const r = await tickExpiredDrafts(db, resolveRankedPool, clockNow(), lookupPlayerFacts as any);
    if (r.expired > 0 || r.errors.length > 0) {
      console.log(`[hosted-clock] fast expired=${r.expired} completed=${r.completed} errors=${r.errors.length}`);
      for (const e of r.errors) console.error(`[hosted-clock] draft ${e.draftId}: ${e.message}`);
    }
  }, { label: "hosted-clock", shouldRun: () => live && gate.state.ready && !gate.state.disabled }), "clockWorker-fast"));
  console.log(`[hosted-clock] registered (${TICK_MS / 1000}s tick, ${FAST_TICK_MS / 1000}s while a draft is live)`);
  return { tick: run, stop: () => { for (const t of timers) t.stop(); } };
}
