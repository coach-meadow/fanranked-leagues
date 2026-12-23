-- 0157: where a self-hosted league site gets its player values.
-- league_site_value_settings   one row: the source the host picked, their FanRanked key (AES-GCM ciphertext from
-- server/crypto.ts, never in plain text) and why the last refresh failed, if it did.
-- league_site_values           the last good answer of each kind, so values keep showing while FanRanked cannot be
-- reached. `asked` is what it answers: "sheet", or the query sent to GET /api/values/v1.
-- `players` is [[MLB id, rank, dollars or null], ...].
-- Owned by league-site/server/values/store.ts.
-- Only a league site reads these. On FanRanked's own database they stay empty; they are here because a new site is built
-- from this folder. New tables, no ALTER, cannot fail on existing data.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS league_site_value_settings (
  id varchar(8) PRIMARY KEY DEFAULT 'site' CHECK (id = 'site'),
  source varchar(16) NOT NULL DEFAULT 'none' CHECK (source IN ('none', 'fanranked', 'sheet')),
  api_key text,
  problem text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS league_site_values (
  source varchar(16) NOT NULL,
  asked varchar(300) NOT NULL,
  season integer NOT NULL,
  players jsonb NOT NULL,
  etag varchar(80),
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, asked)
);
