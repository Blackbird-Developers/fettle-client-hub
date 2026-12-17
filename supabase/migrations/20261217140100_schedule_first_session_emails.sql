-- Run first-session-emails every 30 minutes through the day from pg_cron,
-- like the hub's other scheduled jobs (see
-- 20261213190000_schedule_jobs_in_pg_cron.sql for why pg_cron and not GitHub
-- Actions).
--
-- The function decides everything, including its own dry-run switch: until
-- FIRST_SESSION_EMAILS_LIVE is "true" in the function's secrets it only logs
-- what it would have done and sends nothing. It also does nothing outside
-- 08:00 to 21:00 Irish time, so the UTC hours below cover both winter and
-- summer time; a session that ends late in the evening is followed up the
-- next morning.
--
-- Must run as postgres: pg_cron runs each job as the role that scheduled it.
-- cron.schedule replaces a job of the same name, so this is safe to re-run.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run this migration as postgres, not %: pg_cron runs each job as the role that scheduled it', current_user;
  END IF;
END
$$;

SELECT cron.schedule(
  'first-session-emails',
  '*/30 7-20 * * *', -- every 30 minutes, 07:00 to 20:30 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/first-session-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);
