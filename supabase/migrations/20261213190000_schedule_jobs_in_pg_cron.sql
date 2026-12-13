-- Run the hub's single-call scheduled jobs from pg_cron instead of GitHub
-- Actions (13 Dec 2026).
--
-- GitHub starts scheduled workflows hours late or not at all, and promises
-- no timing for them. In December sales-tasks (05:30 UTC) ran between 17:00
-- and 22:00, unpaid-session-reminders (08:30) after midnight and once not at
-- all, portal-adoption-emails (08:30 on weekdays) between 17:00 and 02:00,
-- and marketing-sync (every 4 hours) about once a day. pg_cron on this
-- project is reliable: the chat-reply-emails job, set up by hand on 30 Nov
-- and left as it is here, ran 2,016 of 2,016 times in the week to 13 Dec.
--
-- Same pattern as that job: pg_net POSTs to the edge function with the
-- x-cron-secret header read from Vault ("reminder_cron_secret", the same
-- value as the REMINDER_CRON_SECRET GitHub secret). The functions still
-- decide everything, including their own dry-run switches. Times stay as
-- they were, in UTC. Timeouts match what the workflows allowed. The
-- workflows keep "Run workflow" for manual runs but lose their schedules, so
-- nothing also runs late from GitHub.
--
-- Not moved: admin-snapshots and availability-snapshots. Their Node scripts
-- pass data from one step to the next, so they can't be a single call.
--
-- pg_cron runs each job as the role that scheduled it, so this must run as
-- postgres, like the chat-reply-emails job. cron.schedule replaces a job of
-- the same name, so this is safe to re-run.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run this migration as postgres, not %: pg_cron runs each job as the role that scheduled it', current_user;
  END IF;
END
$$;

-- Today's admin Sales Tasks list (was .github/workflows/sales-tasks.yml).
SELECT cron.schedule(
  'sales-tasks',
  '30 5 * * *', -- daily 05:30 UTC (06:30 Irish summer / 05:30 winter)
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/sales-tasks',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 180000
  );
  $$
);

-- Payment reminders 4/3/2/1 days before an unpaid session
-- (was .github/workflows/unpaid-session-reminders.yml).
SELECT cron.schedule(
  'unpaid-session-reminders',
  '30 8 * * *', -- daily 08:30 UTC (09:30 Irish summer / 08:30 winter)
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/unpaid-session-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

-- Portal-adoption emails (was .github/workflows/portal-adoption-emails.yml).
SELECT cron.schedule(
  'portal-adoption-emails',
  '30 8 * * 1-5', -- weekdays 08:30 UTC (09:30 Irish summer / 08:30 winter)
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/portal-adoption-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

-- Ad spend and results for the Marketing tab, one job per channel, two
-- minutes apart (was .github/workflows/marketing-sync.yml, which called the
-- channels one after another). A channel without its secrets comes back
-- "skipped".
SELECT cron.schedule(
  'marketing-sync-meta',
  '40 */4 * * *', -- every 4 hours at :40 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/marketing-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{"channel": "meta"}'::jsonb,
    timeout_milliseconds := 180000
  );
  $$
);

SELECT cron.schedule(
  'marketing-sync-google',
  '42 */4 * * *', -- every 4 hours at :42 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/marketing-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{"channel": "google"}'::jsonb,
    timeout_milliseconds := 180000
  );
  $$
);

SELECT cron.schedule(
  'marketing-sync-tiktok',
  '44 */4 * * *', -- every 4 hours at :44 UTC
  $$
  select net.http_post(
    url := 'https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/marketing-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{"channel": "tiktok"}'::jsonb,
    timeout_milliseconds := 180000
  );
  $$
);
