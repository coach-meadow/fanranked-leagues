/**
 * Stat sync (task #23, FR-SCR-2/3/4): keeps the scoring ledger current with
 * the real MLB feed. Three cadences off one code path:
 *
 *  - live: today + yesterday, refreshed every ~25 min (in-day scoring for
 *    matchup pages);
 *  - correction sweep: days 2..7 back, refreshed daily — MLB stat
 *    corrections land up to a week after the fact;
 *  - catch-up: an older date the sync never covered after its games were
 *    final, a few per run (F3).
 *
 * When it runs: a tick runs
 * while a league that reads the feed is in season, or while the schedule
 * mirror lists an MLB game (regular season or postseason; never spring
 * training) from today back through the sweep. Otherwise it skips with
 * "no_mlb_games" after two indexed reads, so the off-season costs nothing.
 * It used to need an in-season league, which left the July 19-20 2026 gap.
 *
 * syncDay is the whole algorithm: append events with unseen keys, apply
 * reverse-and-reapply corrections where a key's fetched value drifted from
 * the ledger's effective value, and zero out stats that vanished from a
 * boxscore (only when the player still appears in that game's fetch, so a
 * partial/failed fetch can never wipe real stats). Non-feed keys (manual or
 * demo events) have gamePks the feed never returns and are untouchable by
 * construction.
 *
 * Corrections change the LEDGER only. A week still being played reads the
 * corrected ledger; a finalized week keeps its result. The
 * one exception is a suspended game's resumed innings, filed under the date it
 * started: the final weeks over that date are re-scored once (SC1). The
 * commissioner's re-score button still recomputes a week on request.
 *
 * All scheduling state lives in hosted_ingest_log — restarts lose nothing.
 */
import { and, eq, gte, inArray, lte, notInArray, sql, type SQL } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { inSeasonLive } from "../leagueScope";

import { everyMs, workerTick } from "../tick";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { hostedIngestLog } from "../../../shared/models/hostedIngest";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import type { HostedDb } from "../core/db";
import { appendStatEvents, correctStatEvents, type StatEvent } from "./ledger";
import { foldedDay, ledgerRows } from "./foldedLedger";
import { asDayFetch, createStatsapiAdapter, mlbamResolver, type DayFetch, type FetchDayOptions, type MlbamResolver, type StatFeedAdapter, type StatsapiOptions } from "./ingest";
import { STATCAST_STATS } from "./statcastAdapter";
import { players } from "../../../shared/models/players";
import { anyGameBetween, anyGameLive } from "../fun/daySchedule";
import { addOnGames } from "../addOnGames";
import { noteLedgerChange } from "../liveBus";
import { clearUnmappedPlayers, markResynced, unmappedGeneration, unmappedPlayerIds, unmappedResyncDates } from "./unmappedPlayers";

export interface DaySyncResult {
  date: string;
  fetched: number;
  inserted: number;
  corrected: number;
  zeroed: number;
  /** Games whose box score did not load this run (WP6 6.3); the next tick for the date fetches them again. */
  failedGames: number[];
  /**
   * ING-1: other dates whose ledger this run changed. A suspended game resumed on a later date keeps its stats on
   * the date it started (MLB credits the original game date), so syncing the resumption date writes there.
   */
  otherDates?: string[];
}

/**
 * The MLBAM id resolver over the players table (mlbamResolver: two-way players by side, shared ids to the lowest
 * player id). Football rows are left out: an MLB feed never credits one (two football namesakes carry a baseball
 * player's MLBAM id). The one loader for the live syncs and the operator scripts.
 */
export async function loadMlbamResolver(db: HostedDb): Promise<MlbamResolver> {
  const rows: { id: string; mlbamId: unknown }[] = await db
    .select({ id: players.id, mlbamId: players.mlbamId })
    .from(players)
    .where(sql`${players.mlbamId} is not null and ${players.sport} is distinct from 'football'`);
  return mlbamResolver(rows);
}

/**
 * The live syncs' shared resolver (server/index.ts): loaded on the first refresh, kept an hour, so new players appear
 * on the next refresh. `resolve` reads the latest load; `refreshIfStale` reloads when the hour is up, or as soon as an
 * id left the unmapped list (a backfill created the player: F17). After a load, every listed id that now maps leaves
 * the list, which queues the dates he was skipped on for the sync (unmappedResyncDates).
 */
export interface MlbamIdMap { resolve: MlbamResolver; refreshIfStale: () => Promise<void> }
export function mlbamIdMap(db: HostedDb, maxAgeMs = 3_600_000): MlbamIdMap {
  let current: MlbamResolver = () => null;
  let loadedAt = 0;
  let seen = -1;
  return {
    resolve: (mlbamId, side) => current(mlbamId, side),
    refreshIfStale: async () => {
      if (Date.now() - loadedAt <= maxAgeMs && seen === unmappedGeneration()) return;
      const next = await loadMlbamResolver(db);
      current = next;
      loadedAt = Date.now();
      clearUnmappedPlayers(unmappedPlayerIds().filter((id) => next(id, "hitter") != null));
      seen = unmappedGeneration();
    },
  };
}

/**
 * The box-score feed as the server's stat sync runs it (server/index.ts): statsapi, MLBAM ids mapped to player ids
 * from the players table once (loadMlbamResolver), Statcast's HR stats left to their own feed. Operator scripts
 * (backfillLedgerDay.ts, rescoreAfterBackfill.ts) use this so a re-ingested day writes exactly what the live sync
 * would have written.
 */
export async function statsapiLedgerFeed(db: HostedDb, opts: StatsapiOptions = {}): Promise<StatFeedAdapter> {
  const adapter = createStatsapiAdapter(await loadMlbamResolver(db), opts);
  return { name: adapter.name, excludeStats: STATCAST_STATS, fetchDayEvents: (date) => adapter.fetchDayEvents(date) };
}

const baseKey = (k: string) => k.replace(/:(rev|cor):\d+$/, "");

// ── Ledger reads ────────────────
// syncDay used to read every ledger row for the date on every run: 7.2K runs had returned 16M rows in
// prod. Two changes keep the diff identical while reading far less:
// - the adapter's stat filter runs in SQL, so the Statcast sync reads only its HR_* rows;
// - the effective value per key is kept per (db, feed, date) between runs. The ledger is append-only
// (corrections add rev/cor rows, nothing updates or deletes), so a run first counts the date's rows
// and reads only rows newer than the last one it saw when the count moved. When the rows seen do not
// add up to the count (a slow transaction committed an older created_at), or the copy is older than
// FULL_RELOAD_MS, it reads the whole date again, as before.

/** watermark: the newest created_at seen, in microseconds since the epoch (a batch shares one created_at, so it must be exact). */
interface DayLedger { effective: Map<string, number>; seen: Set<string>; watermark: bigint; loadedAt: number }
const FULL_RELOAD_MS = 6 * 3_600_000;
let ledgerCache = new WeakMap<object, Map<string, DayLedger>>();

/** Games known to live on the date they were synced for, per (db, feed, date): see gameHomes. */
let homeCache = new WeakMap<object, Map<string, Set<number>>>();

/** Test hook: forget every cached day. */
export function resetStatSyncCache(): void { ledgerCache = new WeakMap(); homeCache = new WeakMap(); }

function statFilter(adapter: StatFeedAdapter): SQL[] {
  const out: SQL[] = [];
  if (adapter.stats) out.push(inArray(hostedScoringEvents.stat, Array.from(adapter.stats)));
  if (adapter.excludeStats && adapter.excludeStats.size > 0) out.push(notInArray(hostedScoringEvents.stat, Array.from(adapter.excludeStats)));
  return out;
}

const createdMicros = sql<string>`(extract(epoch from ${hostedScoringEvents.createdAt}) * 1000000)::bigint`;

function fold(day: DayLedger, rows: { sourceEventKey: string; value: unknown; micros: string | number | null }[]): void {
  for (const r of rows) {
    if (day.seen.has(r.sourceEventKey)) continue;
    day.seen.add(r.sourceEventKey);
    const k = baseKey(r.sourceEventKey);
    day.effective.set(k, (day.effective.get(k) ?? 0) + Number(r.value));
    const t = r.micros != null ? BigInt(r.micros) : BigInt(0);
    if (t > day.watermark) day.watermark = t;
  }
}

/**
 * Effective ledger value per base key for a date (rev/cor rows fold in), limited to the stats the feed
 * owns. Adapters that own a subset of stats (Statcast: HR_DIST/HR_MAX/HR_N) only ever see their own
 * keys, so a lagging feed can never zero another feed's.
 */
export async function effectiveLedger(db: HostedDb, adapter: StatFeedAdapter, date: string): Promise<Map<string, number>> {
  const rows = await effectiveRows(db, adapter, date);
  const folded = await foldedDay(db, date, statFilter(adapter));
  if (folded.size === 0) return rows;
  // A copy: the rows' map is the cached one.
  const out = new Map(rows);
  for (const [k, v] of Array.from(folded.entries())) out.set(k, (out.get(k) ?? 0) + v);
  return out;
}

/** The same over the ledger's own rows, folded games left out. */
async function effectiveRows(db: HostedDb, adapter: StatFeedAdapter, date: string): Promise<Map<string, number>> {
  const where = and(eq(hostedScoringEvents.gameDate, date), ...statFilter(adapter));
  const cols = { sourceEventKey: hostedScoringEvents.sourceEventKey, value: hostedScoringEvents.value, micros: createdMicros };
  let byDate = ledgerCache.get(db as object);
  if (!byDate) { byDate = new Map(); ledgerCache.set(db as object, byDate); }
  const key = `${adapter.name}|${date}`;
  const cached = byDate.get(key);
  if (cached && Date.now() - cached.loadedAt < FULL_RELOAD_MS) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(hostedScoringEvents).where(where);
    const count = Number(n);
    if (count === cached.seen.size) return cached.effective;
    if (count > cached.seen.size) {
      const delta = await db.select(cols).from(hostedScoringEvents)
        .where(and(where, sql`${createdMicros} > ${cached.watermark.toString()}::bigint`));
      fold(cached, delta);
      if (cached.seen.size === count) return cached.effective;
    }
    // The rows seen do not add up: read the whole date again.
  }
  // A copy past its age would be read again anyway: drop them so dates the sweep has left behind do not pile up.
  for (const [k, d] of Array.from(byDate.entries())) if (Date.now() - d.loadedAt >= FULL_RELOAD_MS) byDate.delete(k);
  const rows = await db.select(cols).from(hostedScoringEvents).where(where);
  const day: DayLedger = { effective: new Map(), seen: new Set(), watermark: BigInt(0), loadedAt: Date.now() };
  fold(day, rows);
  byDate.set(key, day);
  return day.effective;
}

/** The gamePk a feed key starts with ("<gamePk>:<playerId>:<stat>"). */
const keyGamePk = (key: string): number => Number(key.slice(0, key.indexOf(":")));

/**
 * ING-1: the games in a fetch whose stats already live under another date, with the date they live on.
 *
 * A game's stats live on one date. A suspended game resumed days later is listed again on the resumption date with
 * its cumulative box score, under the same gamePk and so the same keys; MLB credits the whole game to the original
 * date. Such a game has nonzero rows under the earlier date, and its home is the earliest date holding them (or this
 * date when the game also has rows here and this date is earlier, so a split left by an older sync folds back to the
 * earliest of the two). Zeroed rows (a game voided on its date, ING-4) give no home.
 *
 * A game with no nonzero rows elsewhere is remembered as living here: this run writes its rows here, and any other
 * date's later sync finds them and writes here too, so it never gains rows elsewhere (syncs never run concurrently).
 */
async function gameHomes(db: HostedDb, adapter: StatFeedAdapter, date: string, pks: number[], effective: Map<string, number>): Promise<Map<number, string>> {
  const homes = new Map<number, string>();
  let byDate = homeCache.get(db as object);
  if (!byDate) { byDate = new Map(); homeCache.set(db as object, byDate); }
  const cacheKey = `${adapter.name}|${date}`;
  const clean = byDate.get(cacheKey) ?? new Set<number>();
  byDate.set(cacheKey, clean);
  const todo = pks.filter((pk) => !clean.has(pk));
  if (todo.length === 0) return homes;
  const rows: { gamePk: number | null; gameDate: string }[] = await db
    .select({ gamePk: hostedScoringEvents.gamePk, gameDate: hostedScoringEvents.gameDate })
    .from(ledgerRows())
    .where(and(inArray(hostedScoringEvents.gamePk, todo), sql`${hostedScoringEvents.gameDate} <> ${date}`, ...statFilter(adapter)))
    .groupBy(hostedScoringEvents.gamePk, hostedScoringEvents.gameDate, hostedScoringEvents.playerId, hostedScoringEvents.stat)
    .having(sql`abs(sum(${hostedScoringEvents.value})) > 1e-9`);
  const elsewhere = new Map<number, string>();
  for (const r of rows) {
    const pk = Number(r.gamePk);
    const d = String(r.gameDate);
    const cur = elsewhere.get(pk);
    if (cur == null || d < cur) elsewhere.set(pk, d);
  }
  const here = new Set<number>();
  for (const [key, v] of Array.from(effective.entries())) if (Math.abs(v) > 1e-9) here.add(keyGamePk(key));
  for (const pk of todo) {
    const other = elsewhere.get(pk);
    if (other == null) { clean.add(pk); continue; }
    homes.set(pk, here.has(pk) && date < other ? date : other);
  }
  return homes;
}

/** Effective value per base key of every row the feed owns for these games, whatever their date (ING-1). */
async function gamesLedger(db: HostedDb, adapter: StatFeedAdapter, pks: number[]): Promise<Map<string, number>> {
  const rows: { sourceEventKey: string; value: unknown }[] = await db
    .select({ sourceEventKey: hostedScoringEvents.sourceEventKey, value: hostedScoringEvents.value })
    .from(ledgerRows())
    .where(and(inArray(hostedScoringEvents.gamePk, pks), ...statFilter(adapter)));
  const out = new Map<string, number>();
  for (const r of rows) { const k = baseKey(r.sourceEventKey); out.set(k, (out.get(k) ?? 0) + Number(r.value)); }
  return out;
}

export interface SyncDayPlan {
  plan: ReturnType<typeof planDaySync>;
  /** The effective values the plan was made against: the date's own, with each relocated game's rows from every date. */
  effective: Map<string, number>;
  /** Games whose stats live under another date (ING-1), with that date; their fresh rows are written there. */
  homes: Map<number, string>;
}

/**
 * What syncDay writes for a fetched day (the backfill script's dry run prints it): reads the date's ledger, sends
 * each game that already lives under another date (ING-1) to that date and diffs it against its rows there, and
 * plans against the box scores' full player lists (ING-2) and the voided games (ING-4).
 */
export async function planSyncDay(db: HostedDb, adapter: StatFeedAdapter, date: string, fetch: DayFetch): Promise<SyncDayPlan> {
  const dayEffective = await effectiveLedger(db, adapter, date);
  const pks = Array.from(new Set(fetch.events.map((e) => e.gamePk).filter((pk): pk is number => pk != null && Number.isFinite(pk))));
  const homes = pks.length ? await gameHomes(db, adapter, date, pks, dayEffective) : new Map<number, string>();
  let effective = dayEffective;
  let events = fetch.events;
  if (homes.size > 0) {
    // A copy: the date's map is the cached one.
    effective = new Map(Array.from(dayEffective.entries()).filter(([k]) => !homes.has(keyGamePk(k))));
    for (const [k, v] of Array.from((await gamesLedger(db, adapter, Array.from(homes.keys()))).entries())) effective.set(k, v);
    events = events.map((e) => (e.gamePk != null && homes.has(e.gamePk) ? { ...e, gameDate: homes.get(e.gamePk)! } : e));
  }
  const plan = planDaySync(events, effective, { presentPlayers: fetch.presentPlayers, voidedGames: fetch.voidedGames, unreadStats: fetch.unreadStats });
  return { plan, effective, homes };
}

/**
 * What syncDay will write for a fetched day against the ledger's effective values (pure; the backfill script's dry
 * run prints it): the events with unseen keys, the keys whose value drifted (reverse and reapply), and the keys that
 * vanished from a game the player still appears in (zeroed). A player missing from the fetch is never zeroed, so a
 * partial or failed fetch can never wipe real stats. A player counts as in the game when the box score lists him
 * (`presentPlayers`, ING-2) or he has an event; every stat of a voided game (`voidedGames`, ING-4) is zeroed. A stat the
 * fetch did not read (`unreadStats`: a 2026 game's extended box score, which a backfill may have written) is never
 * zeroed in a game that was played.
 */
export function planDaySync(
  events: StatEvent[],
  effective: Map<string, number>,
  opts: { presentPlayers?: Iterable<string>; voidedGames?: Iterable<number>; unreadStats?: Iterable<string> } = {},
): { fresh: StatEvent[]; corrections: { key: string; value: number }[]; zeroes: string[] } {
  const fetchedByKey = new Map(events.map((e) => [e.sourceEventKey, e.value]));
  const fresh = events.filter((e) => !effective.has(e.sourceEventKey));
  const corrections: { key: string; value: number }[] = [];
  for (const [key, value] of Array.from(fetchedByKey.entries())) {
    const eff = effective.get(key);
    if (eff != null && Math.abs(eff - value) > 1e-9) corrections.push({ key, value });
  }
  const playerPresent = new Set(events.map((e) => `${e.gamePk}:${e.playerId}`));
  for (const gp of Array.from(opts.presentPlayers ?? [])) playerPresent.add(gp);
  const voided = new Set(Array.from(opts.voidedGames ?? []).map(String));
  const unread = new Set(opts.unreadStats ?? []);
  const zeroes: string[] = [];
  for (const [key, eff] of Array.from(effective.entries())) {
    if (fetchedByKey.has(key) || Math.abs(eff) < 1e-9) continue;
    const gamePlayer = key.split(":").slice(0, -1).join(":");
    const isVoided = voided.has(key.slice(0, key.indexOf(":")));
    if (!playerPresent.has(gamePlayer) && !isVoided) continue;
    if (!isVoided && unread.has(key.slice(key.lastIndexOf(":") + 1))) continue;
    zeroes.push(key);
  }
  return { fresh, corrections, zeroes };
}

export async function syncDay(
  db: HostedDb,
  adapter: StatFeedAdapter,
  date: string,
  nowMs: number = clockNow(),
  opts: FetchDayOptions = {},
): Promise<DaySyncResult> {
  const fetch = asDayFetch(await adapter.fetchDayEvents(date, opts));
  const { events, failedGames } = fetch;
  const { plan, homes } = await planSyncDay(db, adapter, date, fetch);
  // ING-1: a relocated game's keys live under its home date.
  const dateOfKey = (key: string) => homes.get(keyGamePk(key)) ?? date;
  const playerOfKey = (key: string) => key.split(":").slice(1, -1).join(":");
  // Live scoring push: the players whose ledger moved, per date.
  const changed = new Map<string, Set<string>>();
  const note = (d: string, playerId: string) => { const s = changed.get(d) ?? new Set<string>(); s.add(playerId); changed.set(d, s); };

  // 1) Brand-new keys append (idempotent on conflict anyway).
  const { inserted } = await appendStatEvents(db, plan.fresh);
  if (inserted > 0) for (const e of plan.fresh) note(e.gameDate, e.playerId);

  // 2) Known keys whose live value drifted -> reverse-and-reapply.
  // 3) Stats that vanished from the boxscore (e.g. an overturned SB) -> zero,
  //    but only when the same game+player still appears in this fetch, or the game was voided (ING-4).
  const applied = await correctStatEvents(db, [...plan.corrections, ...plan.zeroes.map((key) => ({ key, value: 0 }))]);
  fetch.onApplied?.();
  for (const key of Array.from(applied)) note(dateOfKey(key), playerOfKey(key));
  const corrected = plan.corrections.filter((c) => applied.has(c.key)).length;
  const zeroed = plan.zeroes.filter((key) => applied.has(key)).length;
  noteLedgerChange({ date, playerIds: Array.from(changed.get(date) ?? []) });
  const otherDates = Array.from(changed.keys()).filter((d) => d !== date).sort();
  for (const d of otherDates) noteLedgerChange({ date: d, playerIds: Array.from(changed.get(d)!) });

  // Bookkeeping row for the scheduler.
  await db
    .insert(hostedIngestLog)
    .values({
      gameDate: date, source: adapter.name, eventsInserted: inserted, corrections: corrected + zeroed,
      firstSyncedAt: new Date(nowMs), lastSyncedAt: new Date(nowMs),
    })
    .onConflictDoUpdate({
      target: [hostedIngestLog.gameDate, hostedIngestLog.source],
      set: {
        lastSyncedAt: new Date(nowMs),
        syncCount: sql`${hostedIngestLog.syncCount} + 1`,
        eventsInserted: sql`${hostedIngestLog.eventsInserted} + ${inserted}`,
        corrections: sql`${hostedIngestLog.corrections} + ${corrected + zeroed}`,
      },
    });

  return { date, fetched: events.length, inserted, corrected, zeroed, failedGames, ...(otherDates.length ? { otherDates } : {}) };
}

// ── Scheduling ───────────────────────────────────────────────────────────────

/** Game dates run on US/Eastern; a 9pm PT game on the 16th is the 16th's slate. One clock for the platform (hardening plan 0.7). */
import { etDate, etMidnightMs, shiftIsoDay } from "../../../shared/hosted/etTime";
export { etDate };

export interface SyncPlanConfig {
  /**
   * Extra predicate on hosted_leagues for the "is a league in season" half of the gate (Statcast: Long Ball leagues).
   * The other half, MLB games in the window, wakes every feed (syncSkipReason).
   */
  activeWhere?: SQL;
  liveMaxAgeMs: number;   // refresh window for today + yesterday
  sweepMaxAgeMs: number;  // refresh window for the correction sweep
  sweepDays: number;      // how far back corrections are chased
  /** Plan 5.2: today's window while a game is in progress (unset = no in-game cadence, e.g. Statcast). */
  inGameMaxAgeMs?: number;
  /** Is any game on the date being played right now? Defaults to the schedule mirror. */
  liveCheck?: (db: HostedDb, date: string) => Promise<boolean>;
  /**
   * F3 catch-up: how far back (days, never before Jan 1 of this year) the sync looks for dates older than the sweep
   * that it never synced after their games were final (catchUpPlan). Unset = no catch-up.
   */
  catchUpDays?: number;
  /** Catch-up dates synced per run, oldest first, so a long hole fills over a few ticks instead of one long one. */
  catchUpPerTick?: number;
  /**
   * F17: dates to sync again whatever their age (a player the feed skipped there now maps), and the call that marks
   * one done. The statsapi feed's are the unmapped players' (DEFAULT_SYNC_CONFIG). Up to catchUpPerTick per run.
   */
  resync?: { dates: () => string[]; done: (date: string) => void };
}

export const DEFAULT_SYNC_CONFIG: SyncPlanConfig = {
  liveMaxAgeMs: 25 * 60_000,
  sweepMaxAgeMs: 20 * 3_600_000,
  sweepDays: 7,
  catchUpDays: 200,
  catchUpPerTick: 3,
  resync: { dates: unmappedResyncDates, done: markResynced },
  // Every 20 seconds (every minute before that). MLB caches a box score for 10 seconds, so faster
  // buys little. The in-game tick (IN_GAME_TICK_MS) re-syncs a live day; 15s leaves room for tick jitter so every
  // tick finds the day due.
  inGameMaxAgeMs: 15_000,
};

export interface StatSyncRunResult {
  /** no_mlb_games: no league reading the feed is in season and no MLB game is mirrored in the window (syncSkipReason). */
  skipped?: "no_mlb_games" | "nothing_due";
  synced: DaySyncResult[];
  /** Dates whose ledger changed under a finished day (P0, Sep 26 2026): a correction, a zero, or a late event on a day before today. Finalized weeks over these dates are re-scored. */
  changed: string[];
}

/**
 * Which synced dates count as a correction a finalized week has to hear about. A date another day's sync wrote to
 * (a resumed suspended game's original date, ING-1) always does.
 */
export function changedDates(synced: DaySyncResult[], today: string): string[] {
  const out = synced.filter((s) => s.corrected + s.zeroed > 0 || (s.inserted > 0 && s.date < today)).map((s) => s.date);
  for (const s of synced) for (const d of s.otherDates ?? []) out.push(d);
  return Array.from(new Set(out));
}

/**
 * SC1: the one case where a final week is re-scored on its own. A suspended game finished on a later
 * date files its resumed innings under the date it started (ING-1), often inside a week that already went final, and
 * no later week covers that date, so those innings would count nowhere. An ordinary stat correction still never
 * re-scores a final week.
 *
 * The resumed game is synced every 20 seconds while it is played, so the re-score waits until no game on the
 * resumption date is live, then runs once for the original dates. `note` takes each run's synced days (a day's
 * `otherDates` are exactly the original dates a resumed game wrote to); `flush` re-scores the dates whose
 * resumption day is quiet. Kept in memory: a restart before the flush drops the pending dates (the commissioner's
 * Re-score a Week still covers that).
 */
export function resumedGameRescorer(deps: { live: (date: string) => Promise<boolean>; rescore: (dates: string[]) => Promise<unknown> }) {
  /** Resumption date to the original dates its resumed games wrote to. */
  const pending = new Map<string, Set<string>>();
  return {
    pending,
    note(synced: readonly DaySyncResult[]) {
      for (const s of synced) {
        if (!s.otherDates?.length) continue;
        const set = pending.get(s.date) ?? new Set<string>();
        for (const d of s.otherDates) set.add(d);
        pending.set(s.date, set);
      }
    },
    async flush(): Promise<string[]> {
      const due = new Set<string>();
      for (const [resumedOn, originals] of Array.from(pending.entries())) {
        if (await deps.live(resumedOn)) continue;
        for (const d of Array.from(originals)) due.add(d);
        pending.delete(resumedOn);
      }
      const dates = Array.from(due).sort();
      if (dates.length > 0) await deps.rescore(dates);
      return dates;
    },
  };
}

/**
 * When the box-score sync last started a run over each date (hosted_ingest_log; a run stamps the moment it began, before
 * it reads the feed), ms since epoch. A date it never ran over is absent. Week scoring reads it (TM-04).
 */
export async function boxScoreSyncTimes(db: HostedDb, dates: readonly string[]): Promise<Map<string, number>> {
  if (dates.length === 0) return new Map();
  const rows: { gameDate: string; lastSyncedAt: Date | string }[] = await db
    .select({ gameDate: hostedIngestLog.gameDate, lastSyncedAt: hostedIngestLog.lastSyncedAt })
    .from(hostedIngestLog)
    .where(and(eq(hostedIngestLog.source, "statsapi"), inArray(hostedIngestLog.gameDate, Array.from(new Set(dates)))));
  return new Map(rows.map((r) => [String(r.gameDate).slice(0, 10), new Date(r.lastSyncedAt).getTime()]));
}

// ── Catch-up (FINDINGS F3, Oct 17 2026) ──────────────────────────────────────
// The sync used to run only while a (non-sample) hosted league was in season (since Oct 19 2026 MLB games in the
// window wake it too: syncSkipReason), and each run only looks at today and the seven days before it. In 2026 the
// last such league left the season on Jul 20 at 09:10 UTC and the next arrived on Aug 29: Jul 20 had been synced
// 13 times between midnight and 5 AM ET, before any first pitch, and Jul 21 to Aug 20 not at all, and when the sync
// came back it swept only Aug 21 on. Nothing marks a date done; a date simply aged out of the window, final or not.
// Now a date is settled only once a sync ran after its games were over (finalPassMs): an older date the log shows was
// never synced that late, or never synced at all after the sync first ran, is caught up.

/** When a date's games are surely over: 6 AM ET the next morning (a late West Coast game ends by about 2 AM ET). */
export const finalPassMs = (date: string): number => etMidnightMs(shiftIsoDay(date, 1)) + 6 * 3_600_000;

/**
 * Pure: the dates from the first logged date through `to` that never had a sync after their games were final, oldest
 * first. `logs` are the feed's ingest log rows over the catch-up range. Before the first logged date nothing is owed
 * (the sync had not started there; the season's first backfill is an operator script).
 */
export function catchUpPlan(logs: readonly { gameDate: string; lastSyncedAt: Date | string | number }[], to: string): string[] {
  if (logs.length === 0) return [];
  const last = new Map(logs.map((l) => [String(l.gameDate).slice(0, 10), new Date(l.lastSyncedAt).getTime()]));
  const first = Array.from(last.keys()).sort()[0];
  const out: string[] = [];
  for (let d = first; d <= to; d = shiftIsoDay(d, 1)) {
    const at = last.get(d);
    if (at == null || at < finalPassMs(d)) out.push(d);
  }
  return out;
}

/** The catch-up dates for one run: catchUpPlan over this year's log rows older than the sweep window. */
async function catchUpDates(db: HostedDb, source: string, nowMs: number, cfg: SyncPlanConfig): Promise<string[]> {
  if (!cfg.catchUpDays || !cfg.catchUpPerTick) return [];
  const today = etDate(nowMs);
  const to = shiftIsoDay(today, -(cfg.sweepDays + 1));
  const back = shiftIsoDay(today, -cfg.catchUpDays);
  const from = back > `${today.slice(0, 4)}-01-01` ? back : `${today.slice(0, 4)}-01-01`;
  if (from > to) return [];
  const logs = await db
    .select({ gameDate: hostedIngestLog.gameDate, lastSyncedAt: hostedIngestLog.lastSyncedAt })
    .from(hostedIngestLog)
    .where(and(eq(hostedIngestLog.source, source), gte(hostedIngestLog.gameDate, from), lte(hostedIngestLog.gameDate, to)));
  return catchUpPlan(logs, to).slice(0, cfg.catchUpPerTick);
}

/**
 * The gate. A tick runs while a league that reads
 * the feed is in season (inSeasonLive plus cfg.activeWhere), or while the schedule mirror lists an MLB game from today
 * back through the sweep (anyGameBetween: regular season and postseason only, so spring training never wakes it; hosted
 * scoring counts neither). The window is the live and sweep dates, not the catch-up range: catch-up runs on any tick
 * that passes, and a 200-day range would keep the sync awake all winter. Null = run.
 */
export async function syncSkipReason(db: HostedDb, nowMs: number, cfg: SyncPlanConfig): Promise<"no_mlb_games" | null> {
  const active = await db
    .select({ id: hostedLeagues.id })
    .from(hostedLeagues)
    .where(cfg.activeWhere ? and(inSeasonLive(), cfg.activeWhere) : inSeasonLive())
    .limit(1);
  if (active.length > 0) return null;
  return (await anyGameBetween(db, etDate(nowMs, -cfg.sweepDays), etDate(nowMs))) ? null : "no_mlb_games";
}

/** One worker tick: figure out which dates are due and sync them. */
export async function runStatSync(
  db: HostedDb,
  adapter: StatFeedAdapter,
  nowMs: number,
  cfg: SyncPlanConfig = DEFAULT_SYNC_CONFIG,
): Promise<StatSyncRunResult> {
  const skip = await syncSkipReason(db, nowMs, cfg);
  if (skip) return { skipped: skip, synced: [], changed: [] };

  // In-game cadence (plan 5.2): while a game is being played, today's box scores refresh every tick.
  const today = etDate(nowMs);
  // A late game (10 PM ET first pitch) runs past midnight ET under yesterday's date: it keeps the in-game cadence too.
  const liveCheck = cfg.liveCheck ?? anyGameLive;
  const live = cfg.inGameMaxAgeMs != null ? await liveCheck(db, today) : false;
  const liveYesterday = cfg.inGameMaxAgeMs != null ? await liveCheck(db, etDate(nowMs, -1)) : false;
  const inGame = (i: number) => (i === 0 && live) || (i === 1 && liveYesterday);
  const candidates = Array.from({ length: cfg.sweepDays + 1 }, (_, i) => ({
    date: etDate(nowMs, -i),
    inGame: inGame(i),
    maxAgeMs: inGame(i) ? Math.min(cfg.inGameMaxAgeMs as number, cfg.liveMaxAgeMs) : i <= 1 ? cfg.liveMaxAgeMs : cfg.sweepMaxAgeMs,
  }));
  const logs = await db
    .select()
    .from(hostedIngestLog)
    .where(and(
      inArray(hostedIngestLog.gameDate, candidates.map((c) => c.date)),
      eq(hostedIngestLog.source, adapter.name),
    ));
  const lastByDate = new Map(logs.map((l: any) => [l.gameDate, new Date(l.lastSyncedAt).getTime()]));

  const due: { date: string; maxAgeMs: number; inGame?: boolean }[] = candidates.filter((c) => {
    const last = lastByDate.get(c.date);
    return last == null || nowMs - (last as number) >= c.maxAgeMs;
  });
  // F3: older dates the sync never covered after their games were over.
  for (const date of await catchUpDates(db, adapter.name, nowMs, cfg)) due.push({ date, maxAgeMs: cfg.sweepMaxAgeMs });
  // F17: dates a since-mapped player was skipped on, whatever their age (a date already due counts once).
  const resync = (cfg.resync?.dates() ?? []).filter((d) => d <= today).slice(0, cfg.catchUpPerTick ?? 3);
  for (const date of resync) if (!due.some((c) => c.date === date)) due.push({ date, maxAgeMs: cfg.sweepMaxAgeMs });
  if (due.length === 0) return { skipped: "nothing_due", synced: [], changed: [] };

  const synced: DaySyncResult[] = [];
  for (const c of due) {
    // A date with a newly mapped player reads every game again, finished ones too.
    synced.push(await syncDay(db, adapter, c.date, nowMs, { inGame: c.inGame === true && !resync.includes(c.date) }));
    if (resync.includes(c.date)) cfg.resync!.done(c.date);
  }
  return { synced, changed: changedDates(synced, today) };
}

// ── Worker registration ──────────────────────────────────────────────────────

const TICK_MS = 5 * 60_000;
/** While a game is under way (today, or yesterday's late game), a second tick re-syncs the live day. */
export const IN_GAME_TICK_MS = 20_000;
/** The in-game tick's heartbeat: a minute, so one slow run is not reported as a stale worker. */
const IN_GAME_HEARTBEAT_MS = 60_000;
/** Side games that keep their own scores hear about ledger changes at most this often (a minute, less tick jitter). */
export const SIDE_GAME_RESCORE_MS = 50_000;

/**
 * Collects the dates whose ledger changed and hands them over at most once per `everyMs`, the first at once. `take`
 * runs on every tick, so dates held back go out on a later one even when that run changed nothing.
 */
export function changedDatesGate(everyMs: number) {
  const pending = new Set<string>();
  let last = -Infinity;
  return {
    take(changed: readonly string[], nowMs: number): string[] {
      for (const d of changed) pending.add(d);
      if (pending.size === 0 || nowMs - last < everyMs) return [];
      const dates = Array.from(pending).sort();
      pending.clear();
      last = nowMs;
      return dates;
    },
  };
}

/** Wire the sync to the real db + feed. While migration 0035 (or 0030) is unapplied the tick backs off
 *  15 minutes and tries again (WP5; it used to switch itself off for good). Returns the tick and a stop. */
export function registerHostedStatSync(
  db: HostedDb,
  adapter: StatFeedAdapter,
  cfg: SyncPlanConfig = DEFAULT_SYNC_CONFIG,
  /** SC1: re-scores the final weeks over a finished suspended game's original dates (resumedGameRescorer). */
  opts: { onResumedGames?: (dates: string[]) => Promise<unknown> } = {},
) {
  const name = `statSync:${adapter.name}`;
  const label = `hosted-stats:${adapter.name}`;
  // The 5-minute tick and the in-game tick share one run: never two syncs at once.
  let running = false;
  // SC1: final weeks holding a suspended game's original date are re-scored once its resumed innings are in.
  const onResumed = opts.onResumedGames;
  const resumed = onResumed ? resumedGameRescorer({
    live: (date) => (cfg.liveCheck ?? anyGameLive)(db, date),
    rescore: async (dates) => {
      await onResumed(dates);
      console.log(`[${label}] suspended game finished: re-scored final weeks over ${dates.join(", ")}`);
    },
  }) : null;
  const sideGameDates = changedDatesGate(SIDE_GAME_RESCORE_MS);
  const run = workerTick(name, TICK_MS, async () => {
    if (running) return;
    running = true;
    try {
      const r = await runStatSync(db, adapter, clockNow(), cfg);
      for (const s of r.synced) {
        console.log(`[hosted-stats:${adapter.name}] ${s.date}: fetched=${s.fetched} inserted=${s.inserted} corrected=${s.corrected} zeroed=${s.zeroed}${s.failedGames.length ? ` failedGames=${s.failedGames.join(",")}` : ""}`);
      }
      // A correction never re-scores a final week: the week stays as it was scored, and a week
      // still being played reads the corrected ledger anyway. The one exception is a suspended game's resumed
      // innings, filed under the date it started (SC1, resumedGameRescorer).
      if (resumed) {
        resumed.note(r.synced);
        try { await resumed.flush(); } catch (e) { console.warn(`[${label}] re-score after a suspended game:`, e); }
      }
      const rescore = sideGameDates.take(r.changed, clockNow());
      if (rescore.length > 0) {
        // A side game that keeps its own scores takes the correction too (One and Done's scored picks).
        for (const game of addOnGames()) {
          const line = await game.statsCorrected?.(db, rescore);
          if (line) console.log(`[hosted-stats:${adapter.name}] ${line}`);
        }
      }
    } finally {
      running = false;
    }
  }, { label });
  const timers = [everyMs(TICK_MS, run, "statSync")];
  if (cfg.inGameMaxAgeMs != null) {
    // One cheap schedule read a tick; the sync itself runs only while a game is being played.
    const liveCheck = cfg.liveCheck ?? anyGameLive;
    timers.push(everyMs(IN_GAME_TICK_MS, workerTick(`${name}:inGame`, IN_GAME_HEARTBEAT_MS, async () => {
      if (running) return;
      const now = clockNow();
      if ((await liveCheck(db, etDate(now))) || (await liveCheck(db, etDate(now, -1)))) await run();
    }, { label }), "statSync:inGame"));
  }
  const booted = run(); // first pass at boot so a restart never waits 5 minutes
  console.log(`[${label}] registered (5m tick${cfg.inGameMaxAgeMs != null ? `, ${IN_GAME_TICK_MS / 1000}s while a game is on` : ""}; live ${Math.round(cfg.liveMaxAgeMs / 60000)}m${cfg.inGameMaxAgeMs ? `, in-game ${Math.round(cfg.inGameMaxAgeMs / 1000)}s` : ""}, sweep ${Math.round(cfg.sweepMaxAgeMs / 3600000)}h/${cfg.sweepDays}d)`);
  return { tick: run, booted, stop: () => { for (const t of timers) t.stop(); } };
}

/** Gate helper: only leagues of one kind count as in season for a feed (MLB games in the window still wake it). */
export const activeKind = (kind: string): SQL => eq(hostedLeagues.kind, kind);
