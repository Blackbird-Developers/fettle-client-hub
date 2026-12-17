-- Daily email delivery check (Admin > Email > Delivery check).
--
-- supabase/functions/email-delivery-check runs every morning (and when staff
-- press "Run check now"). It checks that the hub's emails went out and were
-- delivered, that the scheduled email jobs ran, that Resend accepts a test
-- email and that the sending domain is verified, and saves one row here per
-- run.
--
-- PRIVACY: counts and short codes only. No addresses, names, subjects or
-- email content.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.email_delivery_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ran_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  -- schedule: the daily pg_cron run. manual: "Run check now" on the page.
  trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  -- The worst result among the checks.
  status TEXT NOT NULL CHECK (status IN ('pass', 'warn', 'fail')),
  -- The sends looked at: [window_from, window_to).
  window_from TIMESTAMP WITH TIME ZONE NOT NULL,
  window_to TIMESTAMP WITH TIME ZONE NOT NULL,
  -- One entry per check: { id, status, summary, details }, counts only.
  checks JSONB NOT NULL CHECK (jsonb_typeof(checks) = 'array'),
  -- Whether staff were emailed about a failure.
  alerted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS email_delivery_checks_ran_at_idx ON public.email_delivery_checks (ran_at DESC);

ALTER TABLE public.email_delivery_checks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view email delivery checks" ON public.email_delivery_checks;
CREATE POLICY "Admins can view email delivery checks"
ON public.email_delivery_checks
FOR SELECT
USING (public.has_role('admin'));

REVOKE ALL ON public.email_delivery_checks FROM anon, authenticated;
GRANT ALL ON public.email_delivery_checks TO service_role;
GRANT SELECT ON public.email_delivery_checks TO authenticated;

-- ---------------------------------------------------------------------------
-- The scheduled jobs, for the check: each job's schedule, whether it's on,
-- and its runs since p_since. pg_cron's tables aren't reachable through the
-- API, so the function reads them. Service role only.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.email_check_schedules(p_since TIMESTAMPTZ)
RETURNS TABLE (
  jobname TEXT,
  schedule TEXT,
  active BOOLEAN,
  function_name TEXT,
  runs BIGINT,
  failed_runs BIGINT,
  last_run_at TIMESTAMPTZ,
  last_status TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, cron
AS $$
  SELECT
    j.jobname::text,
    j.schedule::text,
    j.active,
    substring(j.command from '/functions/v1/([a-z0-9-]+)'),
    (SELECT count(*) FROM cron.job_run_details d WHERE d.jobid = j.jobid AND d.start_time >= p_since),
    (SELECT count(*) FROM cron.job_run_details d WHERE d.jobid = j.jobid AND d.start_time >= p_since AND d.status <> 'succeeded'),
    (SELECT max(d.start_time) FROM cron.job_run_details d WHERE d.jobid = j.jobid),
    (SELECT d.status::text FROM cron.job_run_details d WHERE d.jobid = j.jobid ORDER BY d.start_time DESC LIMIT 1)
  FROM cron.job j
  ORDER BY j.jobname;
$$;

-- ---------------------------------------------------------------------------
-- Replies to the email jobs' scheduled calls since p_since (pg_net keeps
-- replies for about 6 hours): how many, and how many were errors or timed
-- out. A reply doesn't say which call it answers, so it counts when it came
-- back while one of p_functions' runs was waiting for its answer, and no
-- other job's run was (those are left out as unknown).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.email_check_replies(p_since TIMESTAMPTZ, p_functions TEXT[])
RETURNS TABLE (replies BIGINT, errors BIGINT, timed_out BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, cron, net
AS $$
  WITH runs AS (
    SELECT
      d.start_time AS opened,
      d.start_time
        + make_interval(secs => coalesce(substring(j.command from 'timeout_milliseconds\s*:=\s*(\d+)')::int, 5000) / 1000.0 + 10)
        AS closed,
      substring(j.command from '/functions/v1/([a-z0-9-]+)') = ANY (p_functions) AS email_job
    FROM cron.job_run_details d
    JOIN cron.job j ON j.jobid = d.jobid
    WHERE d.start_time >= p_since - interval '15 minutes'
  )
  SELECT
    count(*),
    count(*) FILTER (WHERE r.status_code >= 400 OR (r.error_msg IS NOT NULL AND NOT r.timed_out)),
    count(*) FILTER (WHERE r.timed_out)
  FROM net._http_response r
  WHERE r.created >= p_since
    AND EXISTS (SELECT 1 FROM runs WHERE runs.email_job AND r.created BETWEEN runs.opened AND runs.closed)
    AND NOT EXISTS (SELECT 1 FROM runs WHERE NOT runs.email_job AND r.created BETWEEN runs.opened AND runs.closed);
$$;

REVOKE ALL ON FUNCTION public.email_check_schedules(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.email_check_replies(TIMESTAMPTZ, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_check_schedules(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.email_check_replies(TIMESTAMPTZ, TEXT[]) TO service_role;

NOTIFY pgrst, 'reload schema';
