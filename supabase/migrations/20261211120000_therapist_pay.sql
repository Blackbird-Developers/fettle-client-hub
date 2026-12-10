-- What Fettle pays therapists per session, for the "First 30 days" board
-- (admin-analytics?action=value), which takes it off new clients'
-- first-month cash to give gross profit. Therapists are Acuity calendars.
--
-- Everyone is on the standard rates (STANDARD_RATES in
-- supabase/functions/admin-analytics/value.ts: sessions 1–3 €40, 4–7 €42,
-- 8+ €45) unless an admin sets their own flat rate on the "Therapist pay"
-- admin page.
--
--   therapist_pay          one row per calendar with its own rate; no row =
--                          standard rates
--   admin_therapist_pay()  every calendar seen in the Acuity copy, with its
--                          own rate (null = standard), for the admin page
--
-- Admins read and write (checked here, not just in the UI). Safe to re-run.

CREATE TABLE IF NOT EXISTS public.therapist_pay (
  calendar_id BIGINT PRIMARY KEY,
  -- Euros per session.
  pay_per_session NUMERIC(8, 2) NOT NULL CHECK (pay_per_session >= 0 AND pay_per_session <= 10000),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_by UUID DEFAULT auth.uid()
);

ALTER TABLE public.therapist_pay ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view therapist pay" ON public.therapist_pay;
CREATE POLICY "Admins can view therapist pay"
ON public.therapist_pay
FOR SELECT
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

DROP POLICY IF EXISTS "Admins can set therapist pay" ON public.therapist_pay;
CREATE POLICY "Admins can set therapist pay"
ON public.therapist_pay
FOR INSERT
WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

DROP POLICY IF EXISTS "Admins can change therapist pay" ON public.therapist_pay;
CREATE POLICY "Admins can change therapist pay"
ON public.therapist_pay
FOR UPDATE
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

DROP POLICY IF EXISTS "Admins can clear therapist pay" ON public.therapist_pay;
CREATE POLICY "Admins can clear therapist pay"
ON public.therapist_pay
FOR DELETE
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

-- Stamp who changed it and when, whatever the browser sends.
CREATE OR REPLACE FUNCTION public.therapist_pay_stamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS therapist_pay_stamp ON public.therapist_pay;
CREATE TRIGGER therapist_pay_stamp
BEFORE INSERT OR UPDATE ON public.therapist_pay
FOR EACH ROW EXECUTE FUNCTION public.therapist_pay_stamp();

REVOKE ALL ON public.therapist_pay FROM anon, authenticated;
GRANT ALL ON public.therapist_pay TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.therapist_pay TO authenticated;

-- [calendar_id, calendar name, last session ms, sessions in the last 90 days, pay or null]
CREATE OR REPLACE FUNCTION public.admin_therapist_pay()
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSON;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(json_agg(json_build_array(c.calendar_id, c.calendar, c.last_ms, c.recent, p.pay_per_session)
                           ORDER BY c.calendar), '[]'::json)
  INTO result
  FROM (
    SELECT DISTINCT ON (a.calendar_id)
      a.calendar_id,
      a.calendar,
      floor(extract(epoch FROM max(a.datetime) OVER w) * 1000)::BIGINT AS last_ms,
      count(*) FILTER (WHERE a.datetime >= now() - INTERVAL '90 days' AND a.datetime <= now()) OVER w AS recent
    FROM public.acuity_appointments a
    WHERE a.calendar_id IS NOT NULL
      AND a.calendar IS NOT NULL
      AND a.kind IN ('therapy', 'assessment')
      AND NOT a.canceled
    WINDOW w AS (PARTITION BY a.calendar_id)
    ORDER BY a.calendar_id, a.datetime DESC
  ) c
  LEFT JOIN public.therapist_pay p ON p.calendar_id = c.calendar_id;
  RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_therapist_pay() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_therapist_pay() TO authenticated, service_role;
