-- Therapist area: which hub accounts belong to which therapist.
--
-- A therapist is an Acuity calendar. An admin links a hub account to one
-- calendar from Admin > Therapist access; that account then sees only that
-- calendar's sessions at /therapist, through the therapist-portal edge
-- function. The link is the only thing that makes an account a therapist.
--
--   therapist_accounts   one row per therapist account: user_id -> calendar_id
--
-- Reads: a therapist can read their own row (so the app knows to show the
-- therapist area), admins can read every row. Writes go only through the
-- admin-therapist-access edge function (service role), which logs each change
-- in admin_activity.

CREATE TABLE IF NOT EXISTS public.therapist_accounts (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Acuity calendar id. One account per calendar.
  calendar_id BIGINT NOT NULL UNIQUE,
  -- Calendar name when the link was made, for display only.
  calendar_name TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.therapist_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Therapists can view their own link" ON public.therapist_accounts;
CREATE POLICY "Therapists can view their own link"
ON public.therapist_accounts
FOR SELECT
TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Admins can view therapist links" ON public.therapist_accounts;
CREATE POLICY "Admins can view therapist links"
ON public.therapist_accounts
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

REVOKE ALL ON public.therapist_accounts FROM anon, authenticated;
GRANT SELECT ON public.therapist_accounts TO authenticated;
GRANT ALL ON public.therapist_accounts TO service_role;
