/**
 * The trade summary warmer: rebuild the stored League History summaries that an import,
 * a pick answer, a rollover, a version change or the daily in-season reprice left out of date, so the next
 * viewer reads a current one. One league at a time, at most WARM_MAX_BUILDS a tick, and only while no member's
 * own build is running or queued: members come first. The candidates and the "worth warming" rule live in
 * tradeSummaryStore.ts; the build is hosted/tradeHistory.ts warmBuild, which shares the process's build slots.
 */
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { sleep as registrySleep } from "../jobs/registry";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import type { WarmReason } from "../../shared/hosted/tradeSummaryCache";
import { warmCandidates, loadTradeSummaryStartedAt, loadWarmLeague } from "./tradeSummaryStore";
import { warmBuild, activeTradeHistoryBuilds, queuedTradeHistoryBuilds, tradeHistoryProgress, tradeHistoryFailedAt } from "./tradeHistory";

/** Builds a tick. */
export const WARM_MAX_BUILDS = 6;
/** No build starts after this (the first always may). */
export const WARM_BUDGET_MS = 5 * 60_000;
/** Wait this long for member builds to clear before each warm build. */
export const WARM_IDLE_WAIT_MS = 30_000;
/** A league whose last build failed, or whose warm build stored nothing, is skipped this long. */
export const WARM_RETRY_MS = 60 * 60_000;
/** Reprices start only from this UTC hour: after stats-ingestion-daily (09:00 UTC) and position-games-daily (11:30 UTC). */
export const REPRICE_FROM_UTC_HOUR = 12;

export interface WarmOptions {
  maxBuilds?: number;
  budgetMs?: number;
  idleWaitMs?: number;
  /** Default Date.now. */
  clock?: () => number;
  /** Default the registry's sleep. */
  sleep?: (ms: number) => Promise<void>;
  /** Default (l) => warmBuild(db, l). */
  build?: (league: any) => Promise<void>;
  log?: (line: string) => void;
}

export interface WarmResult { candidates: number; built: number; failed: number; skipped: number; yielded: boolean; reasons: Partial<Record<WarmReason, number>> }

const IDLE_POLL_MS = 1_000;

/**
 * Leagues whose warm build threw here, on the wall clock. withBuildSlot records a failed build too
 * (tradeHistoryFailedAt), but not a build that ran and stored nothing (warmBuild rejects after its slot), which
 * would otherwise take a slot on every tick.
 */
const warmFailures = new Map<string, number>();
const MAX_WARM_FAILURES = 1_000;

/** Test hook. */
export function _resetTradeSummaryWarm(): void { warmFailures.clear(); }

/**
 * One tick: the due leagues in order (tradeSummaryStore warmCandidates), built one at a time. A failure never stops
 * the tick. A full page of candidates is followed by the next one, past every league already looked at, so
 * skipped leagues (failing, being built, rebuilt or gone) never hold the head of the list.
 */
export async function warmTradeSummaries(db: HostedDb, opts: WarmOptions = {}): Promise<WarmResult> {
  const out: WarmResult = { candidates: 0, built: 0, failed: 0, skipped: 0, yielded: false, reasons: {} };
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return out;
  const maxBuilds = opts.maxBuilds ?? WARM_MAX_BUILDS;
  const budgetMs = opts.budgetMs ?? WARM_BUDGET_MS;
  const idleWaitMs = opts.idleWaitMs ?? WARM_IDLE_WAIT_MS;
  const clock = opts.clock ?? Date.now;
  const sleep = opts.sleep ?? registrySleep;
  const build = opts.build ?? ((l: any) => warmBuild(db, l));
  const log = opts.log ?? ((line: string) => console.warn(line));
  const t0 = clock();
  const now = new Date(clock());
  const query = { nowIso: now.toISOString(), repriceOpen: now.getUTCHours() >= REPRICE_FROM_UTC_HOUR, limit: maxBuilds * 3 };
  const seen: string[] = [];
  const done = () => out.built + out.failed >= maxBuilds;
  const overBudget = () => clock() - t0 > budgetMs;
  let more = true;
  while (more && !done() && !out.yielded) {
    // A further page only within the budget: past it, the tick ends.
    if (seen.length && overBudget()) { out.yielded = true; break; }
    const list = await warmCandidates(db, { ...query, exclude: seen });
    out.candidates += list.length;
    more = list.length === query.limit;
    for (const c of list) {
      if (done()) break;
      if (out.built + out.failed > 0 && overBudget()) { out.yielded = true; break; }
      const busy = () => activeTradeHistoryBuilds() + queuedTradeHistoryBuilds() > 0;
      for (let waited = 0; busy() && waited < idleWaitMs; waited += IDLE_POLL_MS) await sleep(IDLE_POLL_MS);
      if (busy()) { out.yielded = true; break; }
      seen.push(c.leagueId);
      // Failures are recorded on the wall clock, so they are aged on it too.
      const failedAt = Math.max(tradeHistoryFailedAt(c.leagueId) ?? -Infinity, warmFailures.get(c.leagueId) ?? -Infinity);
      if (Date.now() - failedAt < WARM_RETRY_MS) { out.skipped++; continue; }
      // Someone rebuilt it since the query: the raw stamp the query read, so an old-version meta still matches.
      if ((await loadTradeSummaryStartedAt(db, c.leagueId)) !== c.metaStartedAt) { out.skipped++; continue; }
      // Gone, a sample, or an import started since the query.
      const league = await loadWarmLeague(db, c.leagueId);
      if (!league) { out.skipped++; continue; }
      // A member's read started this league's build during the reads above: it stores the summary itself.
      if (tradeHistoryProgress(c.leagueId) != null) { out.skipped++; continue; }
      try {
        await build(league);
        warmFailures.delete(c.leagueId);
        out.built++;
        out.reasons[c.reason] = (out.reasons[c.reason] ?? 0) + 1;
      } catch (e: any) {
        warmFailures.delete(c.leagueId);
        warmFailures.set(c.leagueId, Date.now());
        while (warmFailures.size > MAX_WARM_FAILURES) warmFailures.delete(warmFailures.keys().next().value as string);
        out.failed++;
        log(`[trade-summary-warm] ${c.leagueId} (${c.reason}): ${e?.message ?? e}`);
      }
    }
  }
  return out;
}
