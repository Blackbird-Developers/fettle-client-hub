-- Refresh the admin's copy of recent Stripe payments (public.stripe_payments)
-- every 30 minutes through the day from pg_cron (18 Dec 2026).
--
-- Why: the Reconciliation page marks a session red when it isn't paid 48
-- hours before it starts. The copy is otherwise kept up to date by the
-- admin-snapshots GitHub Actions workflow, which in December ran only about
-- twice a day, so a client who paid this morning could still show as unpaid.
--
-- What runs: stripe-payments-mirror's "refresh" step (added with this
-- change), which re-copies the last 3 days of payments in one call (a few
-- Stripe requests, a few seconds) and records recent_refreshed_at. The
-- GitHub workflow keeps the full 90-day re-read that picks up refunds, and
-- the history steps.
--
-- When: at 7 and 37 minutes past each hour from 06:07 to 20:37 UTC, clear of
-- the Acuity copy's refresh at 22 and 52 and of the jobs that run every 5
-- minutes. The Live page checks Stripe itself for sessions starting in the
-- next 3 hours, so it doesn't wait for this.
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
  'stripe-copy-refresh',
  '7,37 6-20 * * *', -- every 30 minutes, 06:07 to 20:37 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/stripe-payments-mirror',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{"step": "refresh"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
