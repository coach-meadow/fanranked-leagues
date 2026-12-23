-- 0159: what a self-hosted league site remembers about itself.
-- league_site_settings      one row: the site's name, color and logo (a data: address), its admins' email addresses, the
-- choices made in setup, and the host's keys for other services (AES-GCM ciphertext from
-- server/crypto.ts, never in plain text).
-- league_site_migrations    the files of this folder that have run on the site, so an update runs only the new ones.
-- league_site_reset_links   one-time links to choose a new password. Only a link's SHA-256 is kept.
-- Owned by league-site/server/settings.ts, server/setup/newDatabase.ts and league-site/server/accounts.
-- Only a league site reads these. On FanRanked's own database they stay empty; they are here because a new site is built
-- from this folder. New tables, no ALTER, cannot fail on existing data.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS league_site_settings (
  id varchar(8) PRIMARY KEY DEFAULT 'site' CHECK (id = 'site'),
  name varchar(60),
  color varchar(7),
  logo text,
  admin_emails text NOT NULL DEFAULT '',
  choices jsonb NOT NULL DEFAULT '{}',
  secrets text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS league_site_migrations (
  file varchar(200) PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS league_site_reset_links (
  token_hash varchar(64) PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
