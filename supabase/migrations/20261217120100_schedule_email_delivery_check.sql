-- Run email-delivery-check every day at 10:30 UTC from pg_cron.
--
-- 10:30 is after the day's scheduled email jobs (sales-tasks 05:30,
-- unpaid-session-reminders and portal-adoption-emails 08:30, checkin-emails
-- 10:00), and pg_net keeps the replies to those calls for about 6 hours, so
-- the check can still see them.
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
  'email-delivery-check',
  '30 10 * * *', -- every day 10:30 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/email-delivery-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
