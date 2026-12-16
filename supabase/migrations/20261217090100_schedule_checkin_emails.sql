-- Run checkin-emails every weekday morning from pg_cron, like the hub's
-- other scheduled jobs (see 20261213190000_schedule_jobs_in_pg_cron.sql for
-- why pg_cron and not GitHub Actions).
--
-- The function decides everything, including its own dry-run switch: until
-- CHECKIN_EMAILS_LIVE is "true" in the function's secrets it only logs what
-- it would have done and sends nothing. Weekdays only, so replies reach the
-- care team while they're working. A check-in can go on day 7, 8 or 9 after
-- a session, so a session on a Saturday or Sunday is still covered on Monday.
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
  'checkin-emails',
  '0 10 * * 1-5', -- weekdays 10:00 UTC (11:00 Irish summer / 10:00 winter)
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/checkin-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);
