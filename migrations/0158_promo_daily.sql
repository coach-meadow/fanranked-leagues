-- 0158: every ad on the site, counted by day.
-- One row per day, ad and device: how many times it was on screen, clicked, closed and otherwise pressed. Totals only,
-- no visitor. Owned by server/activity/promoCounts.ts; read by Admin > Growth > On-Site Ads.
-- New table, no ALTER, no foreign keys, cannot fail on existing data. Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS promo_daily (
  day date NOT NULL,
  kind varchar(20) NOT NULL,
  placement varchar(80) NOT NULL,
  device varchar(10) NOT NULL,
  views integer NOT NULL DEFAULT 0,
  clicks integer NOT NULL DEFAULT 0,
  closes integer NOT NULL DEFAULT 0,
  taps integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, placement, device)
);
ALTER TABLE promo_daily ENABLE ROW LEVEL SECURITY;
