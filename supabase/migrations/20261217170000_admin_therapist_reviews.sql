-- Admin Reviews page: staff read clients' therapist reviews without seeing
-- who wrote them, unless they ask.
--
--   admin_therapist_reviews()           the list, with no client, account or
--                                       booking id in it
--   admin_therapist_review_client(id)   who wrote one review; each look is
--                                       recorded in the activity log
--   set_therapist_review_status(id, s)  New / Read / Actioned
--
-- Admins could read the whole table (account and booking ids included)
-- straight from the API. That policy goes: these functions replace it, so a
-- name can't be looked up without it being logged. Clients still read their
-- own reviews, and only the submit-therapist-review function writes them.
--
-- The review pop-up tells clients their therapist won't see their review, so
-- an admin who is also linked as a therapist never gets reviews of themselves.
--
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- Status. Its own table, because clients can read their own review row and
-- shouldn't see how staff handled it. No row = New.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.therapist_review_status (
  review_id UUID PRIMARY KEY REFERENCES public.therapist_reviews(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('new', 'read', 'actioned')),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_by_email TEXT
);

-- No policies: only the functions below reach it.
ALTER TABLE public.therapist_review_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.therapist_review_status FROM anon, authenticated;
GRANT ALL ON public.therapist_review_status TO service_role;

-- A client who changes their review (or takes back permission to share it)
-- puts it back to New, so staff see the change.
CREATE OR REPLACE FUNCTION public.reset_therapist_review_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.therapist_review_status WHERE review_id = NEW.id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_therapist_review_status() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS therapist_reviews_reset_status ON public.therapist_reviews;
CREATE TRIGGER therapist_reviews_reset_status
  AFTER UPDATE ON public.therapist_reviews
  FOR EACH ROW
  WHEN (
    (OLD.rating, OLD.comment, OLD.public_consent)
    IS DISTINCT FROM (NEW.rating, NEW.comment, NEW.public_consent)
  )
  EXECUTE FUNCTION public.reset_therapist_review_status();

-- ---------------------------------------------------------------------------
-- Activity log: two more actions
-- ---------------------------------------------------------------------------
ALTER TABLE public.admin_activity DROP CONSTRAINT IF EXISTS admin_activity_action_check;
ALTER TABLE public.admin_activity ADD CONSTRAINT admin_activity_action_check CHECK (action IN (
  'task.completed', 'task.reopened', 'task.due_moved', 'task.note_edited',
  'tasks.list_prepared',
  'customer.outcome_logged', 'customer.contacted_changed', 'customer.note_edited',
  'sequence.closed', 'sequence.restarted',
  'feedback.status_changed',
  'review.status_changed', 'review.client_viewed',
  'team.admin_added', 'team.admin_removed'
));

-- ---------------------------------------------------------------------------
-- Who can read a review here: admins, except reviews of themselves
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_read_therapist_review(p_calendar_id BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role('admin') AND NOT EXISTS (
    SELECT 1 FROM public.therapist_accounts t
    WHERE t.user_id = auth.uid() AND t.calendar_id = p_calendar_id
  );
$$;

REVOKE ALL ON FUNCTION public.can_read_therapist_review(BIGINT) FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "admins read all therapist reviews" ON public.therapist_reviews;

-- ---------------------------------------------------------------------------
-- The list
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_therapist_reviews()
RETURNS TABLE (
  id UUID,
  therapist_name TEXT,
  rating INTEGER,
  comment TEXT,
  public_consent BOOLEAN,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  status TEXT,
  status_updated_at TIMESTAMPTZ,
  status_updated_by_email TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_role('admin') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT
    r.id, r.therapist_name, r.rating, r.comment, r.public_consent, r.created_at, r.updated_at,
    COALESCE(s.status, 'new'), s.updated_at, s.updated_by_email
  FROM public.therapist_reviews r
  LEFT JOIN public.therapist_review_status s ON s.review_id = r.id
  WHERE public.can_read_therapist_review(r.calendar_id)
  ORDER BY r.created_at DESC;
END;
$$;

-- ---------------------------------------------------------------------------
-- Who wrote one review. Logged with the therapist's name but not the
-- client's, so the log doesn't give away what it records.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_therapist_review_client(p_review_id UUID)
RETURNS TABLE (client_name TEXT, client_email TEXT, session_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  review public.therapist_reviews%ROWTYPE;
BEGIN
  SELECT * INTO review FROM public.therapist_reviews r WHERE r.id = p_review_id;
  IF review.id IS NULL OR NOT public.can_read_therapist_review(review.calendar_id) THEN
    RAISE EXCEPTION 'Review not found, or no access to it' USING ERRCODE = '42501';
  END IF;

  PERFORM public.log_admin_activity(
    'review.client_viewed', NULL, NULL, NULL,
    jsonb_build_object('review_id', review.id, 'therapist', review.therapist_name),
    NULL
  );

  RETURN QUERY
  SELECT
    NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
    u.email::text,
    (SELECT a.datetime FROM public.acuity_appointments a WHERE a.id::text = review.appointment_id)
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.user_id = u.id
  WHERE u.id = review.user_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- New / Read / Actioned
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_therapist_review_status(p_review_id UUID, p_status TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  review public.therapist_reviews%ROWTYPE;
  old_status TEXT;
BEGIN
  SELECT * INTO review FROM public.therapist_reviews r WHERE r.id = p_review_id;
  IF review.id IS NULL OR NOT public.can_read_therapist_review(review.calendar_id) THEN
    RAISE EXCEPTION 'Review not found, or no access to it' USING ERRCODE = '42501';
  END IF;

  SELECT s.status INTO old_status FROM public.therapist_review_status s WHERE s.review_id = p_review_id;
  old_status := COALESCE(old_status, 'new');
  IF old_status = p_status THEN
    RETURN;
  END IF;

  INSERT INTO public.therapist_review_status (review_id, status, updated_at, updated_by_email)
  VALUES (p_review_id, p_status, now(), auth.jwt() ->> 'email')
  ON CONFLICT (review_id) DO UPDATE SET
    status = EXCLUDED.status,
    updated_at = EXCLUDED.updated_at,
    updated_by_email = EXCLUDED.updated_by_email;

  PERFORM public.log_admin_activity(
    'review.status_changed', NULL, NULL, NULL,
    jsonb_build_object(
      'from', old_status, 'to', p_status, 'review_id', review.id, 'therapist', review.therapist_name
    ),
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_therapist_reviews() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_therapist_review_client(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_therapist_review_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_therapist_reviews() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_therapist_review_client(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_therapist_review_status(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
