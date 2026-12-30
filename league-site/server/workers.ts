/**
 * The league's always-on workers: the draft clock, notices, lineup days, live stats, picks and the Discord bot. Each starts on its own, so one that fails does not take the rest down with it. They start once the
 * site has caught up on what it slept through (sleep/catchUp.ts), which uses the same lookups and feeds as they do.
 */
import { startDiscordBot } from "../../server/discord/bot";
import { db } from "../../server/db";
import { registerHostedClockWorker, type BeforeDraftStart, type PoolRankedResolver } from "../../server/hosted/clockWorker";
import { registerDaySnapshots } from "../../server/hosted/dayLineups";
import { refreshDraftPool } from "../../server/hosted/draftCommish";
import { registerFunWorker, type FunWorkerDeps } from "../../server/hosted/fun/funWorker";
import { refreshDaySchedule } from "../../server/hosted/fun/daySchedule";
import { toBoard } from "../../server/hosted/fun/gaps";
import { lookupLineup, lookupPlayerFacts } from "../../server/hosted/fun/playerFacts";
import { projectedRankedIds } from "../../server/hosted/fun/projectedOrder";
import { registerLineupReminders } from "../../server/hosted/lineupReminders";
import { registerLiveActivityWorker } from "../../server/hosted/liveActivityPush";
import { registerHostedNotifySender } from "../../server/hosted/notifySender";
import { resolveDraftPool } from "../../server/hosted/pool";
import { registerLedgerFold } from "../../server/hosted/scoring/ledgerFold";
import { createStatsapiAdapter, type StatFeedAdapter } from "../../server/hosted/scoring/ingest";
import { createStatcastAdapter, STATCAST_STATS } from "../../server/hosted/scoring/statcastAdapter";
import { activeKind, etDate, mlbamIdMap, registerHostedStatSync, runStatSync, type MlbamIdMap } from "../../server/hosted/scoring/statSync";
import { rescoreWeeksForDates } from "../../server/hosted/weekFinalize";
import { installJobLock } from "../../server/jobs/registry";
import { getPlayersWithRankings } from "../../server/storage/players.storage";

const seasonBoard = async () => toBoard(await getPlayersWithRankings("season_long"));

export const rankedPool: PoolRankedResolver = async (filter, ctx) => projectedRankedIds(db, ctx?.leagueId, (await resolveDraftPool(filter, ctx)).rankedIds);
export const beforeDraftStart: BeforeDraftStart = (draftId) => refreshDraftPool(db, draftId);
export const funDeps: FunWorkerDeps = { lookup: lookupPlayerFacts, lineups: lookupLineup, board: seasonBoard };

/** The box scores, their ids mapped to players. */
function boxScores(): { feed: StatFeedAdapter; ids: MlbamIdMap } {
  const ids = mlbamIdMap(db);
  const box = createStatsapiAdapter(ids.resolve);
  return {
    ids,
    feed: {
      name: box.name,
      excludeStats: STATCAST_STATS,
      fetchDayEvents: async (date, opts) => { await ids.refreshIfStale(); return box.fetchDayEvents(date, opts); },
    },
  };
}

/** Reads every game day since `sinceMs` that the site missed: the schedule and how each game stands, then the box scores. */
export async function loadMissedResults(sinceMs: number): Promise<void> {
  const now = Date.now();
  await refreshDaySchedule(db, etDate(sinceMs, -1), etDate(now, 8));
  const { feed } = boxScores();
  // A run reads the last week, and a few older days at a time.
  for (let run = 0; run < 15; run++) if ((await runStatSync(db, feed, Date.now())).skipped) return;
}

const WORKERS: readonly [name: string, start: () => unknown][] = [
  // Only a live draft gets a minute's grace after a restart: a slow one is why the server woke, and is settled by now.
  ["draft clock", () => registerHostedClockWorker(db, rankedPool, { beforeStart: beforeDraftStart, restartGrace: { liveOnly: true } })],
  ["notify sender", () => registerHostedNotifySender(db)],
  ["live activity", () => registerLiveActivityWorker(db)],
  ["discord bot", () => startDiscordBot(db)],
  ["lineup reminders", () => registerLineupReminders(db)],
  ["day snapshots", () => registerDaySnapshots(db)],
  ["ledger fold", () => registerLedgerFold(db)],
  ["stat sync", () => {
    const { feed, ids } = boxScores();
    registerHostedStatSync(db, feed, undefined, { onResumedGames: (dates) => rescoreWeeksForDates(db, dates, { reason: "after a suspended game was finished", regularOnly: true }) });
    // Savant lags the box scores by hours and corrects overnight, so Statcast runs on its own slower cadence.
    const statcast = createStatcastAdapter(ids.resolve);
    registerHostedStatSync(db, {
      name: statcast.name,
      stats: statcast.stats,
      fetchDayEvents: async (date) => { await ids.refreshIfStale(); return statcast.fetchDayEvents(date); },
    }, { liveMaxAgeMs: 60 * 60_000, sweepMaxAgeMs: 20 * 3_600_000, sweepDays: 4, catchUpDays: 200, catchUpPerTick: 3, activeWhere: activeKind("long_ball") });
  }],
  ["fun worker", () => registerFunWorker(db, funDeps)],
];

export async function startLeagueWorkers(): Promise<void> {
  // Before the first tick, so two copies of the site never run the same worker twice.
  await installJobLock();
  for (const [name, start] of WORKERS) {
    try { start(); }
    catch (e) { console.error(`[workers] ${name} failed to start:`, e); }
  }
}
