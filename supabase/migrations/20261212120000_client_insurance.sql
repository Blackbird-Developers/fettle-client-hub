-- Members' health insurance, as they tell us on the Profile page, the
-- dashboard or after booking. Lets the hub show what their plan pays back per
-- session, and lets staff see each member's insurer and whether their
-- therapist's accreditation is one that insurer refunds (Admin > Insurance).
--
-- The insurer ids and plan names match supabase/functions/_shared/insurance.ts.
-- No membership or policy numbers: members claim from their insurer themselves.
--
--   client_insurance           one row per member who answered; insurer 'none'
--                              = told us they have no health insurance
--   admin_client_insurance()   every answer with the member's name and email
--                              and their latest therapist, for Admin > Insurance
--
-- Members read, change and remove their own row; admins read every row
-- (checked here, not just in the UI). The row goes when the account is
-- deleted. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.client_insurance (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  insurer TEXT NOT NULL CHECK (insurer IN (
    'laya', 'vhi', 'irish_life', 'level_health', 'garda_medical_aid', 'pomas', 'other', 'none'
  )),
  -- The insurer's name when insurer = 'other'.
  insurer_other TEXT CHECK (char_length(insurer_other) <= 80),
  plan_name TEXT CHECK (char_length(plan_name) <= 120),
  -- true = picked from our plan list; false = typed by the member.
  plan_listed BOOLEAN NOT NULL DEFAULT false,
  main_policy_holder BOOLEAN,
  -- Month the policy renews (1 = January): when the yearly session allowance
  -- starts again and the claim deadline counts from.
  renewal_month SMALLINT CHECK (renewal_month BETWEEN 1 AND 12),
  -- Where they told us.
  source TEXT NOT NULL DEFAULT 'profile' CHECK (source IN ('profile', 'dashboard', 'booking', 'calculator')),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  CONSTRAINT client_insurance_other_name CHECK (insurer = 'other' OR insurer_other IS NULL),
  CONSTRAINT client_insurance_none_is_empty CHECK (
    insurer <> 'none'
    OR (plan_name IS NULL AND NOT plan_listed AND main_policy_holder IS NULL AND renewal_month IS NULL)
  )
);

ALTER TABLE public.client_insurance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view their own insurance" ON public.client_insurance;
CREATE POLICY "Members can view their own insurance"
ON public.client_insurance
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Members can add their own insurance" ON public.client_insurance;
CREATE POLICY "Members can add their own insurance"
ON public.client_insurance
FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Members can change their own insurance" ON public.client_insurance;
CREATE POLICY "Members can change their own insurance"
ON public.client_insurance
FOR UPDATE
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Members can remove their own insurance" ON public.client_insurance;
CREATE POLICY "Members can remove their own insurance"
ON public.client_insurance
FOR DELETE
TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can view members' insurance" ON public.client_insurance;
CREATE POLICY "Admins can view members' insurance"
ON public.client_insurance
FOR SELECT
TO authenticated
USING (public.has_role('admin'));

-- Keep created_at and stamp updated_at, whatever the browser sends.
CREATE OR REPLACE FUNCTION public.client_insurance_stamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.created_at := OLD.created_at;
  ELSE
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS client_insurance_stamp ON public.client_insurance;
CREATE TRIGGER client_insurance_stamp
BEFORE INSERT OR UPDATE ON public.client_insurance
FOR EACH ROW EXECUTE FUNCTION public.client_insurance_stamp();

REVOKE ALL ON public.client_insurance FROM anon, authenticated;
GRANT ALL ON public.client_insurance TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_insurance TO authenticated;

-- [email, first name, last name, insurer, insurer_other, plan_name,
--  plan_listed, main_policy_holder, renewal_month, updated ms, source,
--  latest therapist calendar_id, latest therapist name, latest session ms]
-- The latest therapist is the member's most recent therapy booking that
-- wasn't cancelled (past or upcoming), matched by email as the rest of the
-- admin does.
CREATE OR REPLACE FUNCTION public.admin_client_insurance()
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSON;
BEGIN
  IF NOT public.has_role('admin') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(json_agg(json_build_array(
           r.email, r.first_name, r.last_name, r.insurer, r.insurer_other, r.plan_name,
           r.plan_listed, r.main_policy_holder, r.renewal_month, r.updated_ms, r.source,
           r.calendar_id, r.calendar, r.last_ms
         ) ORDER BY r.updated_ms DESC), '[]'::json)
  INTO result
  FROM (
    SELECT
      lower(trim(COALESCE(p.email, u.email))) AS email,
      p.first_name,
      p.last_name,
      ci.insurer,
      ci.insurer_other,
      ci.plan_name,
      ci.plan_listed,
      ci.main_policy_holder,
      ci.renewal_month,
      floor(extract(epoch FROM ci.updated_at) * 1000)::BIGINT AS updated_ms,
      ci.source,
      last_appt.calendar_id,
      last_appt.calendar,
      floor(extract(epoch FROM last_appt.datetime) * 1000)::BIGINT AS last_ms
    FROM public.client_insurance ci
    LEFT JOIN public.profiles p ON p.user_id = ci.user_id
    LEFT JOIN auth.users u ON u.id = ci.user_id
    LEFT JOIN LATERAL (
      SELECT a.calendar_id, a.calendar, a.datetime
      FROM public.acuity_appointments a
      WHERE a.customer_key = 'email:' || lower(trim(COALESCE(p.email, u.email)))
        AND a.kind = 'therapy'
        AND NOT a.canceled
      ORDER BY a.datetime DESC
      LIMIT 1
    ) last_appt ON true
  ) r;
  RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_client_insurance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_client_insurance() TO authenticated, service_role;
