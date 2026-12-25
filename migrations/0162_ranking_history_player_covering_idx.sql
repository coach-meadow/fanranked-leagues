-- 0162: one player's rank history answered from the index alone (speed work, Dec 24 2026).
--
-- getSourceHistory (server/storage/sourceHistory.storage.ts) and getPlayerRankingHistory (history.storage.ts) read one
-- player's rows. Each scrape writes his row on a different page of the table, so every row costs a page read: 2,505
-- rows took 2,512 pages and 1.2 s in production, a third of all recorded query time. This index holds every column
-- those reads use, his rows side by side.
--
-- INCLUDE, not more key columns: rows with the same player, mode and time stay in the order they were written, as
-- idx_ranking_history_player_mode_scraped returns them today.
--
-- Index and table settings only: no code depends on this file. Run the steps in order, one at a time, outside a
-- transaction, on a session with no statement timeout.
--
-- STEP 1. Build. CONCURRENTLY keeps scrapes writing. A failed build leaves an INVALID index behind; drop it
-- (DROP INDEX CONCURRENTLY idx_ranking_history_player_covering) and run this again.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ranking_history_player_covering
  ON ranking_history (player_id, mode, scraped_at) INCLUDE (source_id, rank);

-- STEP 2. A read skips the table only for pages a vacuum has marked, and the default vacuums an insert-only table once
-- it grows 20% (about 690,000 rows here). This is every 10,000 rows; each run reads only the pages added since.

ALTER TABLE ranking_history SET (autovacuum_vacuum_insert_scale_factor = 0, autovacuum_vacuum_insert_threshold = 10000);

-- STEP 3. The index does little until this has run once. Not a statement here because a new league site runs this
-- file in a transaction, where VACUUM is refused (and its table is empty). By hand, blocking neither reads nor writes:
--
--   VACUUM (ANALYZE) ranking_history;
--
-- Verify: indisvalid is true, and relallvisible is close to relpages.
--
--   select c.relpages, c.relallvisible, c.reloptions, i.indisvalid from pg_class c
--     join pg_index i on i.indexrelid = 'idx_ranking_history_player_covering'::regclass
--     where c.oid = 'ranking_history'::regclass;
