-- "Talk with Alex" is a free consultation: count it on the Free consultations
-- tab (and in the cohorts' "Had a free call first"), like "Let's Talk".
--
-- It's the care team's free call with new enquiries under a newer name (used
-- from 9 Dec 2026). 20261213170000 already stores it as kind 'excluded', so
-- it's never a session; this only widens the free call filter below. The
-- type check in supabase/functions/admin-analytics/consultations.ts
-- (freeCallType) matches the same names and decides the call type.
--
-- Same function as 20261126120000_admin_consultations.sql, with
-- '|^\s*talk with\y' added to the WHERE. Safe to re-run.
CREATE OR REPLACE FUNCTION public.admin_analytics_consultations()
RETURNS JSON
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    json_agg(
      json_build_array(
        a.id,
        a.customer_key,
        floor(extract(epoch FROM a.datetime) * 1000)::BIGINT,
        floor(extract(epoch FROM a.datetime_created) * 1000)::BIGINT,
        a.canceled,
        a.type,
        a.calendar_id,
        a.calendar,
        (
          SELECT COALESCE(json_agg(label ->> 'name'), '[]'::json)
          FROM jsonb_array_elements(a.labels) AS label
        )
      )
      ORDER BY a.datetime, a.id
    ),
    '[]'::json
  )
  FROM public.acuity_appointments a
  WHERE a.type ~* 'let.?s talk|introduction chat|^\s*talk with\y';
$$;

REVOKE EXECUTE ON FUNCTION public.admin_analytics_consultations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_analytics_consultations() TO service_role;
