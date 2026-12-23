// Barrel for the synced-league schema (cleanup C2). The 27 tables that used to
// live in this one file are split by concern under shared/models/leagues/;
// every existing import path (`@shared/schema`, `@shared/models/leagues`,
// `./leagues`) keeps working unchanged.
//
//   secrets.ts      yahoo_oauth_tokens + the four *_user_secrets tables
//   connections.ts  league_groups, league_connections, league_rosters,
//                   roster_players + LeagueType / ScoringFormat / ScoringSettings
//   trades.ts       league_trades, league_trade_votes, trade_players, trade_draft_picks
//   groups.ts       managers, league_group_teams, team_season_links,
//                   team_manager_history + LeagueGroupWithConnections
//   activity.ts     league_transactions, transaction_players, league_standings,
//                   draft_results, weekly_matchups, player_season_stats
//   snapshots.ts    roster_snapshots, snapshot_players, power_ranking_snapshots, sync_jobs
//   draftResults.ts league_draft_results (provider draft results, migration 0052)
//   draftProfiles.ts league_draft_profiles (leaguemate priors, migration 0053)
//   members.ts      league_members, league_invites (shared league access, migration 0054)
export * from "./leagues/secrets";
export * from "./leagues/connections";
export * from "./leagues/trades";
export * from "./leagues/groups";
export * from "./leagues/activity";
export * from "./leagues/snapshots";
export * from "./leagues/draftResults";
export * from "./leagues/draftProfiles";
export * from "./leagues/members";
