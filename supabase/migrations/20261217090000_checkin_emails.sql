-- Day-7 check-in emails (retention plan element 2, 17 Dec 2026).
--
-- A week after a paid therapy session with nothing booked since, the client
-- gets one email from the care team with three one-click choices: book again
-- with the same therapist, see other times, or stop for now (with a reason).
-- One in five clients get no email (the hold-out), so the effect can be
-- measured against them. supabase/functions/checkin-emails sends; the
-- choices come back through supabase/functions/checkin-response.
--
-- One row per session the check-in follows: a sent email, a hold-out, or a
-- send that failed. Dry runs write nothing. The admin Not booked back page
-- shows each client's row and compares the two groups.
--
-- PRIVACY: customer_key is the admin area's usual key (as in
-- customer_followups). No address, name or email content is kept here; the
-- send itself is recorded in hub_email_sends like every hub email.

CREATE TABLE IF NOT EXISTS public.checkin_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The session the check-in follows (Acuity appointment id). Unique, so two
  -- runs can never both handle the same session.
  session_id BIGINT NOT NULL UNIQUE,
  customer_key TEXT NOT NULL CHECK (char_length(customer_key) <= 320),
  calendar_id INTEGER,
  service TEXT NOT NULL CHECK (service IN ('individual', 'couples', 'youth')),
  -- The client's paid therapy session number for that session (1 = first).
  session_number INTEGER NOT NULL CHECK (session_number >= 1),
  -- email: gets the check-in. holdout: the 1 in 5 who get nothing.
  arm TEXT NOT NULL CHECK (arm IN ('email', 'holdout')),
  -- claimed: being sent now. sent / failed: what Resend said.
  -- held_out: hold-out, nothing sent.
  status TEXT NOT NULL CHECK (status IN ('claimed', 'sent', 'failed', 'held_out')),
  -- For the one-click links (random, not guessable). Null for the hold-out.
  token TEXT UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{32}$'),
  resend_id TEXT CHECK (char_length(resend_id) <= 100),
  -- A short code such as http_422 or network; never Resend's message text.
  error TEXT CHECK (error ~ '^[a-z0-9_]{1,40}$'),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  sent_at TIMESTAMP WITH TIME ZONE,
  -- The client's latest click: book (with the same therapist), times (see
  -- other times) or stop (stopping for now).
  choice TEXT CHECK (choice IN ('book', 'times', 'stop')),
  choice_at TIMESTAMP WITH TIME ZONE,
  -- Why they're stopping, when they chose stop and picked one.
  reason TEXT CHECK (reason IN ('finished', 'timing', 'cost', 'not_right_fit', 'other')),
  reason_at TIMESTAMP WITH TIME ZONE,
  CHECK ((arm = 'holdout') = (status = 'held_out')),
  CHECK (arm = 'email' OR token IS NULL)
);

CREATE INDEX IF NOT EXISTS checkin_emails_customer_idx ON public.checkin_emails (customer_key, created_at DESC);
CREATE INDEX IF NOT EXISTS checkin_emails_created_idx ON public.checkin_emails (created_at DESC);

ALTER TABLE public.checkin_emails ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view check-in emails" ON public.checkin_emails;
CREATE POLICY "Admins can view check-in emails"
ON public.checkin_emails
FOR SELECT
USING (public.has_role('admin'));

-- Only the edge functions (service role) write. Admins read through
-- admin-analytics, and the policy above if they query it directly.
REVOKE ALL ON public.checkin_emails FROM anon, authenticated;
GRANT ALL ON public.checkin_emails TO service_role;
GRANT SELECT ON public.checkin_emails TO authenticated;

NOTIFY pgrst, 'reload schema';
