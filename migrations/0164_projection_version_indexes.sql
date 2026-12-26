-- 0164: which projection boards are stored, answered from two small indexes (speed work, Dec 25 2026).
--
-- projection_snapshots (season, week, system): loadFrozenWeekBoard (server/football/projections/accuracy/snapshots.ts)
-- looks up the boards frozen for one week. With no index holding the week it read the whole table, about 130 MB, on
-- every call: 29% of every page the database read from Dec 12 to 25.
--
-- player_projections (model_version, season) with the player, the dates and the week: the football board's list of versions
-- (server/football/projections/readModel.ts) and the seven-year board's "has it changed" check
-- (server/projections/sevenYearStore.ts) read the rows of one model version. model_version was only ever the last
-- column of an index.
--
-- Additive, no code depends on it, cannot fail on existing data. CONCURRENTLY keeps writes going: run each statement on
-- its own, outside a transaction. A failed build leaves an INVALID index: DROP INDEX CONCURRENTLY it and run it again.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_psnap_season_week_system
  ON projection_snapshots (season, week, system);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_projections_version_season
  ON player_projections (model_version, season) INCLUDE (player_id, week, updated_at, created_at);
