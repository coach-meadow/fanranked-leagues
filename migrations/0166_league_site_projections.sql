-- 0166: the projected stats a self-hosted league site's host uploaded.
-- league_site_projections   one row a side, hitters and pitchers: the season they are for and
-- [{ "mlbamId": 592450, "stats": { "pa": 650, ... } }, ...]. A new upload replaces its side.
-- Owned by league-site/server/values/projections.ts.
-- Only a league site reads it, and a new site is built from this folder, so FanRanked's database never needs it.
-- New table, no ALTER, cannot fail on existing data.
-- Idempotent: safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS league_site_projections (
  side varchar(8) PRIMARY KEY CHECK (side IN ('hitters', 'pitchers')),
  season integer NOT NULL,
  players jsonb NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
