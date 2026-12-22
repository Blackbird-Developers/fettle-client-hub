-- Switch on the app's 24-hour and 1-hour session reminders (last step of
-- MA-6, needed by MA-52).
--
-- Every 15 minutes pg_cron calls session-reminders with { "mode": "upcoming" }.
-- The function pushes each (appointment, 24h | 1h) reminder once
-- (public.push_sends) to clients who have the app, sends no email, and reads
-- Expo's receipts for earlier pushes (public.push_tickets).
--
-- In pg_cron, not GitHub Actions, for the reason given in
-- 20261213190000_schedule_jobs_in_pg_cron.sql: GitHub starts scheduled runs
-- hours late or not at all, which a 1-hour reminder can't survive.
--
-- BEFORE RUNNING THIS: deploy the current session-reminders function, then
-- run it once by hand (Actions > Session push reminders > Run workflow) and
-- check it returns 200. The function on main answers 400 to a call without
-- "mode" and has no email code left, so it cannot email anyone.
--
-- To switch it off again: select cron.unschedule('session-push-reminders');

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run this migration as postgres, not %: pg_cron runs each job as the role that scheduled it', current_user;
  END IF;
END
$$;

SELECT cron.schedule(
  'session-push-reminders',
  '*/15 * * * *', -- every 15 minutes
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/session-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{"mode": "upcoming"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
