-- 0160: every ad we run, on every platform.
-- One row per ad: what it says, where it links and whether it is running. The Paid Ads report (Admin > Growth > Paid
-- Ads) joins it to ad_spend_daily (0149) and to our own counts by platform, campaign and ad id, the three values every
-- ad's link carries as utm_source, utm_campaign and utm_content. Owned by server/ads/creativeStore.ts; the rules are
-- shared/ads/adCatalog.ts.
-- platform   meta | reddit | tiktok | google | bing (shared/ads/adReport.ts AD_SPEND_PLATFORMS)
-- format     search | image | video | text
-- status     active | paused | ended
-- New table, no ALTER, no foreign keys, cannot fail on existing data. Row level security is on with no policy, so only
-- the server's own connection reads it. The code works before this file is applied (tableExists).
-- Idempotent: safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS ad_creatives (
  id bigserial PRIMARY KEY,
  platform varchar(16) NOT NULL,
  -- The utm_campaign in the ad's link.
  campaign varchar(200) NOT NULL,
  -- The ad id at the start of utm_content (S1, K2), capitals.
  ad_id varchar(64) NOT NULL,
  ad_group varchar(200),
  -- What we call the ad: "Trade Calculator".
  name varchar(200) NOT NULL,
  format varchar(16) NOT NULL,
  headlines jsonb NOT NULL DEFAULT '[]'::jsonb,
  descriptions jsonb NOT NULL DEFAULT '[]'::jsonb,
  image_url text,
  landing_url text,
  status varchar(16) NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ad_creatives_key ON ad_creatives (platform, lower(campaign), ad_id);
ALTER TABLE ad_creatives ENABLE ROW LEVEL SECURITY;

COMMIT;
