-- Lets the free Supabase database wake the league site when something is due, and look in at least twice a day so the
-- database itself sees regular use. Safe to run again: a second run only changes the address and the secret.
--
-- Two values to fill in, both also settings of the league site: its address (PUBLIC_SITE_URL) and WAKE_SECRET, a long
-- random string (openssl rand -hex 32). league-site/setup/wakeSql.ts fills them in for the setup.
--
-- To stop it: select cron.unschedule('league-site-wake'); select cron.unschedule('league-site-wake-tidy');

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Its own schema, which the Supabase API does not serve, and no rights for the API's roles: it holds the secret.
create schema if not exists league_wake;
revoke all on schema league_wake from public, anon, authenticated;

create table if not exists league_wake.state (
  only_row   boolean     primary key default true check (only_row),
  site_url   text        not null,
  secret     text        not null,
  next_at    timestamptz not null default now(),
  what       text,
  told_at    timestamptz,
  called_at  timestamptz
);
alter table league_wake.state enable row level security;
revoke all on league_wake.state from public, anon, authenticated;

insert into league_wake.state (site_url, secret)
values (rtrim('__SITE_URL__', '/'), '__WAKE_SECRET__')
on conflict (only_row) do update set site_url = excluded.site_url, secret = excluded.secret;

-- Calls the site from two minutes before it is needed (a sleeping server takes about a minute to start), once a minute
-- until the server is up and writes a later time. Also calls when the site was last called twelve hours ago, whatever
-- the row says.
create or replace function league_wake.call_site() returns void
language sql security definer set search_path = ''
as $$
  with due as (
    update league_wake.state set called_at = now()
    where next_at <= now() + interval '2 minutes' or called_at is null or called_at < now() - interval '12 hours'
    returning site_url, secret
  )
  select net.http_post(
    url := due.site_url || '/api/wake',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || due.secret),
    timeout_milliseconds := 55000
  ) from due;
$$;
revoke all on function league_wake.call_site() from public, anon, authenticated;

select cron.schedule('league-site-wake', '* * * * *', 'select league_wake.call_site()');
-- pg_cron keeps a row for every run and never clears them. A day of them is enough to look into a problem.
select cron.schedule('league-site-wake-tidy', '17 4 * * *', 'delete from cron.job_run_details where end_time < now() - interval ''1 day''');
