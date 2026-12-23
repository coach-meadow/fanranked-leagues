/** The jobs a league site runs: hosted leagues alone, none of FanRanked's own feeds, sync, email or billing. */
import type { JobModule } from "./registry";

export const LEAGUE_JOB_MODULES: readonly JobModule[] = [
  ["keeper lock reminder", () => import("./keeperLockReminder.jobs").then((m) => m.registerKeeperLockReminderJobs())],
  ["hosted waivers", () => import("./hostedWaivers.jobs").then((m) => m.registerHostedWaiverJobs())],
  ["hosted trades", () => import("./hostedTrades.jobs").then((m) => m.registerHostedTradeJobs())],
  ["hosted legality", () => import("./hostedLegality.jobs").then((m) => m.registerHostedLegalityJobs())],
  ["hosted keeper cuts", () => import("./hostedKeeperCuts.jobs").then((m) => m.registerHostedKeeperCutsJobs())],
  ["hosted contract years", () => import("./hostedContractYears.jobs").then((m) => m.registerHostedContractYearsJobs())],
  ["hosted blind auction", () => import("./hostedBlindAuction.jobs").then((m) => m.registerHostedBlindAuctionJobs())],
  ["hosted rooms", () => import("./hostedRooms.jobs").then((m) => m.registerHostedRoomsJobs())],
  ["hosted settings notices", () => import("./hostedSettingsNotices.jobs").then((m) => m.registerHostedSettingsNoticeJobs())],
  ["hosted score weeks", () => import("./hostedScoreWeeks.jobs").then((m) => m.registerHostedScoreWeeksJobs())],
  ["hosted backfill actives", () => import("./hostedBackfillActives.jobs").then((m) => m.registerHostedBackfillActivesJobs())],
  ["hosted value snapshots", () => import("./hostedValueSnapshots.jobs").then((m) => m.registerHostedValueSnapshotsJobs())],
  ["hosted league backups", () => import("./hostedLeagueBackups.jobs").then((m) => m.registerHostedLeagueBackupJobs())],
  ["hosted ledger gaps", () => import("./hostedLedgerGaps.jobs").then((m) => m.registerHostedLedgerGapJobs())],
  ["hosted weekly recap", () => import("./hostedWeeklyRecap.jobs").then((m) => m.registerHostedWeeklyRecapJobs())],
  ["hosted discord", () => import("./hostedDiscord.jobs").then((m) => m.registerHostedDiscordJobs())],
  ["trade history team log", () => import("./tradeHistoryTeamLog.jobs").then((m) => m.registerTradeHistoryTeamLogJobs())],
  ["trade summary warm", () => import("./tradeSummaryWarm.jobs").then((m) => m.registerTradeSummaryWarmJobs())],
  ["hosted notification retention", () => import("./hostedNotificationRetention.jobs").then((m) => m.registerHostedNotificationRetentionJobs())],
];
