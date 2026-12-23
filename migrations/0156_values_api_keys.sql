-- 0156: keys for the player values a self-hosted league site reads.
-- One row per key. The key is shown once, when it is made; only its SHA-256 is kept, so this table cannot give one back.
-- `key_end` is the last four characters, so a member can tell two keys apart. A revoked key stays, with the day.
-- Owned by server/valuesApi/keys.ts.
-- New table, no ALTER, cannot fail on existing data. Code reads it behind tableExists, and GET /api/values/v1 answers
-- 404 until VALUES_API is set, whether or not this is applied.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS values_api_keys (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash varchar(64) NOT NULL UNIQUE,
  key_end varchar(4) NOT NULL,
  label varchar(80) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS values_api_keys_user_idx ON values_api_keys (user_id);
