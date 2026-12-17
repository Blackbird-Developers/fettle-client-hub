-- Refresh the admin's copy of Acuity appointments (public.acuity_appointments)
-- every 30 minutes through the day from pg_cron (17 Dec 2026).
--
-- Why: the copy is kept up to date by the admin-snapshots GitHub Actions
-- workflow, which is scheduled hourly but in December ran only about twice a
-- day, never in the morning. Emails that act soon after a session (the
-- first-session email, every 30 minutes) and the admin pages (Not booked
-- back, Live sessions) need bookings made today to be in the copy.
--
-- What runs: acuity-appointments-mirror's existing "refresh" step, the same
-- one the admin area's "Refresh from Acuity" button runs. In one call it
-- re-copies every appointment from 60 days back to 180 days ahead (about
-- 1,650 rows and 70 Acuity requests, 20 to 30 seconds), removes ones deleted
-- in Acuity, and moves "Data last updated" on. It already accepts the cron
-- secret, so the function needs no change. The GitHub workflow keeps its
-- slower steps (history, who booked, booking source), which this doesn't do.
--
-- When: at 22 and 52 minutes past each hour from 06:22 to 20:52 UTC, so the
-- copy is at most 8 minutes old when first-session-emails runs on the hour
-- and half hour (and when checkin-emails runs at 10:00). Those minutes also
-- stay clear of the jobs that run every 5 minutes. Nothing overnight: no
-- email acts then, and the GitHub workflow's 02:15 run still covers it. A
-- refresh within 2 minutes of another (say, an admin's click) is skipped by
-- the function.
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
  'acuity-copy-refresh',
  '22,52 6-20 * * *', -- every 30 minutes, 06:22 to 20:52 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/acuity-appointments-mirror',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{"step": "refresh"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
