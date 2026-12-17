-- First-session emails (retention plan element 1, 17 Dec 2026).
--
-- Soon after a client's first paid therapy session, with nothing booked
-- since, they get one email with their therapist's next free times, each a
-- link that opens the booking page with that time chosen. One in five
-- clients get no email (the same hold-out as the day-7 check-in), so the
-- effect can be measured against them. supabase/functions/first-session-emails
-- sends.
--
-- One row per first session the email follows: a sent email, a hold-out, or
-- a send that failed. Dry runs write nothing.
--
-- PRIVACY: customer_key is the admin area's usual key (as in
-- customer_followups and checkin_emails). No address, name, time or email
-- content is kept here; the send itself is recorded in hub_email_sends like
-- every hub email.

CREATE TABLE IF NOT EXISTS public.first_session_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The first session (Acuity appointment id). Unique, so two runs can never
  -- both handle the same session.
  session_id BIGINT NOT NULL UNIQUE,
  customer_key TEXT NOT NULL CHECK (char_length(customer_key) <= 320),
  calendar_id INTEGER,
  service TEXT NOT NULL CHECK (service IN ('individual', 'couples', 'youth')),
  -- email: gets the email. holdout: the 1 in 5 who get nothing.
  arm TEXT NOT NULL CHECK (arm IN ('email', 'holdout')),
  -- claimed: being sent now. sent / failed: what Resend said.
  -- held_out: hold-out, nothing sent.
  status TEXT NOT NULL CHECK (status IN ('claimed', 'sent', 'failed', 'held_out')),
  -- How many free times were offered (or would have been, for the
  -- hold-out), and whether one was the same time a week on.
  times_offered INTEGER NOT NULL CHECK (times_offered BETWEEN 1 AND 20),
  same_time_next_week BOOLEAN NOT NULL,
  resend_id TEXT CHECK (char_length(resend_id) <= 100),
  -- A short code such as http_422 or network; never Resend's message text.
  error TEXT CHECK (error ~ '^[a-z0-9_]{1,40}$'),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  sent_at TIMESTAMP WITH TIME ZONE,
  CHECK ((arm = 'holdout') = (status = 'held_out'))
);

CREATE INDEX IF NOT EXISTS first_session_emails_customer_idx
  ON public.first_session_emails (customer_key, created_at DESC);
CREATE INDEX IF NOT EXISTS first_session_emails_created_idx
  ON public.first_session_emails (created_at DESC);

ALTER TABLE public.first_session_emails ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view first-session emails" ON public.first_session_emails;
CREATE POLICY "Admins can view first-session emails"
ON public.first_session_emails
FOR SELECT
USING (public.has_role('admin'));

-- Only the edge function (service role) writes.
REVOKE ALL ON public.first_session_emails FROM anon, authenticated;
GRANT ALL ON public.first_session_emails TO service_role;
GRANT SELECT ON public.first_session_emails TO authenticated;

NOTIFY pgrst, 'reload schema';
