-- Run review-sms every weekday from pg_cron, like the hub's other scheduled
-- jobs (see 20261213190000_schedule_jobs_in_pg_cron.sql for why pg_cron and
-- not GitHub Actions).
--
-- The function decides everything, including its own dry-run switch: until
-- REVIEW_SMS_LIVE is "true" in the function's secrets it only logs what it
-- would have done and sends nothing. Weekdays only, at 11:00 UTC (11:00 Irish
-- winter / 12:00 summer), so nobody is texted in the evening or at the
-- weekend. A text can go 1 to 3 days after the session, so a session on a
-- Friday, Saturday or Sunday is still covered on Monday.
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
  'review-sms',
  '0 11 * * 1-5', -- weekdays 11:00 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/review-sms',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);
