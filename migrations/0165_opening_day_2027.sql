-- 0165: 2027 Opening Day is Mar 24, not Mar 25.
-- MLB's own feed (statsapi /api/v1/seasons/2027?sportId=1) gives regularSeasonStartDate 2027-03-24 (Red Sox at
-- Mariners). shared/hosted/calendar.ts MLB_SEASON_DATES said 2027-03-25, and the setup wizard's season plan saves that
-- day into each league's settings.calendar.openingDay and starts the first matchup on it, so leagues already made for
-- 2027 hold Mar 25. The default Cut-Down Day is now the day before Opening Day, so a league moved here gets that too.
-- REWRITES DATA. Only season-mode hosted leagues whose season is 2027 and whose saved
-- Opening Day is exactly the old default '2027-03-25':
-- 1. hosted_matchups: the first regular-season matchup of those leagues that starts on Mar 25 and is still scheduled
-- starts on Mar 24 instead, in a league on Monday weeks (the default scoring period) only. With Monday weeks the
-- new plan is the old one with Mar 24 added to week 1 (the opening days Wed to Sun, alone or joined to the next
-- week), so moving the start is exactly what a rebuild gives. Other periods (daily, semi-weekly, other start days)
-- cut their first periods differently: a league on one of them that already has a matchup starting Mar 25 is
-- left whole, Opening Day included, for the commissioner to save the Season Calendar again.
-- 2. settings.calendar.cutDown '2027-03-25' becomes '2027-03-23' (a Cut-Down Day after Opening Day would leave
-- offseason roster limits on the first scored day). Another saved date stands.
-- 3. settings.calendar.openingDay '2027-03-25' becomes '2027-03-24'.
-- Every other date, and any league whose commissioner chose another Opening Day, is left alone. So is a league whose
-- startup draft is set to start on Mar 24 (Eastern) or later: moving its Opening Day would put scoring on or before the
-- draft (draftStartProblem); it keeps Mar 25 until the commissioner moves the draft and the Season Calendar.
-- Idempotent: a re-run finds no league still on '2027-03-25'. Self-hosted league sites run it on their next update.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The leagues this moves: season-mode, 2027, still on the old default, no startup draft set for Mar 24 or later, and
-- either on Monday weeks or with no matchup starting Mar 25 (a roto league, or one with no schedule yet).
CREATE TEMP TABLE opening_day_2027 ON COMMIT DROP AS
SELECT l.id
  FROM hosted_leagues l
 WHERE l.season_year = 2027
   AND l.mode = 'season'
   AND l.settings #>> '{calendar,openingDay}' = '2027-03-25'
   AND (
     (COALESCE(l.settings #>> '{schedule,period,kind}', 'weekly') = 'weekly'
      AND COALESCE(l.settings #>> '{schedule,period,startDay}', '1') = '1')
     OR NOT EXISTS (
       SELECT 1 FROM hosted_matchups m
        WHERE m.league_id = l.id AND m.starts_on = DATE '2027-03-25'
          AND (m.season_year = 2027 OR m.season_year IS NULL)
     )
   )
   AND NOT EXISTS (
     SELECT 1 FROM hosted_drafts d
      WHERE d.league_id = l.id
        AND d.type = 'startup'
        AND d.status = 'scheduled'
        AND (d.scheduled_at AT TIME ZONE 'America/New_York')::date >= DATE '2027-03-24'
   );

UPDATE hosted_matchups m
   SET starts_on = DATE '2027-03-24'
  FROM hosted_leagues l
 WHERE m.league_id = l.id
   AND l.id IN (SELECT id FROM opening_day_2027)
   AND (m.season_year = 2027 OR m.season_year IS NULL)
   AND m.playoff_round IS NULL
   AND m.status = 'scheduled'
   AND m.starts_on = DATE '2027-03-25'
   AND m.ends_on > DATE '2027-03-25';

UPDATE hosted_leagues
   SET settings = jsonb_set(settings, '{calendar,cutDown}', '"2027-03-23"')
 WHERE id IN (SELECT id FROM opening_day_2027)
   AND settings #>> '{calendar,cutDown}' = '2027-03-25';

UPDATE hosted_leagues
   SET settings = jsonb_set(settings, '{calendar,openingDay}', '"2027-03-24"'),
       updated_at = now()
 WHERE id IN (SELECT id FROM opening_day_2027);

COMMIT;
