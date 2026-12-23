-- 0155: hosted_scoring_games, the scoring ledger's small form (server/hosted/scoring/foldedLedger.ts).
--
-- One row per player per game with every stat, in place of the ledger's row per stat per change. Only a self-hosted
-- league site fills it, to keep a season inside a free 500 MB database. FanRanked keeps every ledger row and leaves
-- this empty. New table, no ALTER, no foreign keys, cannot fail on existing data.
--
-- No primary key: a game folded again after a late correction adds a second row, and reads add the two up.
-- stats is json, not jsonb: it is only ever read whole, and as text it is about half the size.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS hosted_scoring_games (
  -- When the last stat row folded in was written: a closed season leaves out what was written after its close.
  written_at timestamptz NOT NULL,
  game_date date NOT NULL,
  game_pk integer NOT NULL,
  player_id varchar NOT NULL,
  stats json NOT NULL -- {"AB":4,"H":2,...}
);

CREATE INDEX IF NOT EXISTS hosted_scoring_games_player_date_idx ON hosted_scoring_games (player_id, game_date);
CREATE INDEX IF NOT EXISTS hosted_scoring_games_date_idx ON hosted_scoring_games (game_date);
CREATE INDEX IF NOT EXISTS hosted_scoring_games_game_idx ON hosted_scoring_games (game_pk);

ALTER TABLE hosted_scoring_games ENABLE ROW LEVEL SECURITY;

COMMIT;
