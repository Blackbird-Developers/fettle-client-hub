-- Booking funnel: time per step. Adds one value to the end of each
-- admin_funnel_sessions() row: {marker: seconds}, the time each screen was
-- shown before the next one. Gaps under a second (auto-skipped screens) or
-- over 30 minutes (tab left open) are left out. Nothing else changes, and
-- older versions of admin-analytics ignore the extra value.
--
-- Run this file on its own (not `db push`), after
-- 20261104120000_booking_funnel_events.sql. Safe to re-run.
CREATE OR REPLACE FUNCTION public.admin_funnel_sessions(
  p_from TIMESTAMP WITH TIME ZONE,
  p_to TIMESTAMP WITH TIME ZONE
)
RETURNS JSON
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH events AS (
    SELECT *
    FROM public.booking_funnel_events
    WHERE NOT is_test
      AND occurred_at >= p_from - INTERVAL '1 day'
      AND occurred_at < p_to + INTERVAL '2 days'
  ),
  sessions AS (
    SELECT
      session_id,
      min(occurred_at) AS started_at,
      (array_agg(flow ORDER BY occurred_at))[1] AS flow,
      (array_agg(booking_flow ORDER BY occurred_at) FILTER (WHERE booking_flow IS NOT NULL))[1] AS booking_flow,
      (array_agg(device ORDER BY occurred_at) FILTER (WHERE device IS NOT NULL))[1] AS device,
      (array_agg(therapist ORDER BY occurred_at)
        FILTER (WHERE event = 'booking_page_redirect' AND therapist IS NOT NULL))[1] AS click_therapist,
      (array_agg(therapist ORDER BY occurred_at DESC)
        FILTER (WHERE event <> 'booking_page_redirect' AND therapist IS NOT NULL))[1] AS therapist,
      (array_agg(service ORDER BY occurred_at DESC) FILTER (WHERE service IS NOT NULL))[1] AS service,
      array_agg(DISTINCT CASE WHEN event = 'booking_step_view' THEN 'step:' || COALESCE(step_name, '') ELSE event END) AS markers,
      COALESCE(
        array_agg(DISTINCT reason) FILTER (WHERE event = 'booking_payment_failed' AND reason IS NOT NULL),
        ARRAY[]::TEXT[]
      ) AS fail_reasons,
      (array_agg(referral_source ORDER BY occurred_at DESC) FILTER (WHERE referral_source IS NOT NULL))[1] AS referral_source,
      (array_agg(utm_source ORDER BY occurred_at) FILTER (WHERE utm_source IS NOT NULL))[1] AS utm_source
    FROM events
    GROUP BY session_id
    HAVING min(occurred_at) >= p_from AND min(occurred_at) < p_to
  ),
  -- Each screen until the next one. The last screen of a visit has no end.
  gaps AS (
    SELECT
      session_id,
      CASE WHEN event = 'booking_step_view' THEN 'step:' || COALESCE(step_name, '') ELSE event END AS marker,
      extract(epoch FROM lead(occurred_at) OVER (PARTITION BY session_id ORDER BY occurred_at, id) - occurred_at) AS secs
    FROM events
    WHERE event IN (
      'booking_page_view', 'booking_step_view', 'booking_bundle_handoff',
      'booking_payment_submitted', 'booking_payment_failed', 'booking_completed'
    )
  ),
  step_times AS (
    SELECT session_id, json_object_agg(marker, secs) AS step_seconds
    FROM (
      SELECT session_id, marker, round(sum(secs))::INT AS secs
      FROM gaps
      WHERE secs BETWEEN 1 AND 1800
      GROUP BY session_id, marker
    ) per_marker
    GROUP BY session_id
  )
  SELECT COALESCE(
    json_agg(
      json_build_array(
        floor(extract(epoch FROM started_at) * 1000)::BIGINT,
        flow,
        booking_flow,
        device,
        click_therapist,
        therapist,
        service,
        markers,
        fail_reasons,
        referral_source,
        utm_source,
        step_seconds
      )
      ORDER BY started_at
    ),
    '[]'::json
  )
  FROM sessions
  LEFT JOIN step_times USING (session_id);
$$;

REVOKE EXECUTE ON FUNCTION public.admin_funnel_sessions(TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_funnel_sessions(TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE)
  TO service_role;
