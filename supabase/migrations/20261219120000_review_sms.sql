-- Trustpilot review request texts (19 Dec 2026).
--
-- The day after a client's third paid therapy session, the client gets one
-- text through Sendmode asking them to share their experience on Trustpilot.
-- Everyone who reaches that point is asked the same way, once: Trustpilot's
-- guidelines forbid choosing who to ask by how happy they seem, so nothing
-- here looks at ratings, reviews or outcomes. supabase/functions/review-sms
-- sends, sendmode-delivery records Sendmode's delivery reports, and
-- sms-optout records the opt-out link in each text.
--
-- review_sms: one row per client asked (sent or failed). Dry runs write
-- nothing.
-- sms_suppressions: numbers that get no more texts (opted out, or Sendmode
-- says the number is on its opt-out list).
--
-- PRIVACY: no phone number, name or message text is kept. phone_hash is a
-- SHA-256 hash of the number in 353... form, so an opt-out can be matched to
-- later texts without storing the number. customer_key is the admin area's
-- usual key (as in customer_followups).

CREATE TABLE IF NOT EXISTS public.review_sms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One text per client, ever.
  customer_key TEXT NOT NULL UNIQUE CHECK (char_length(customer_key) <= 320),
  -- The session the text follows (Acuity appointment id).
  session_id BIGINT NOT NULL UNIQUE,
  calendar_id INTEGER,
  service TEXT NOT NULL CHECK (service IN ('individual', 'couples')),
  -- The client's paid therapy session number for that session.
  session_number INTEGER NOT NULL CHECK (session_number >= 1),
  phone_hash TEXT NOT NULL CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  -- claimed: being sent now. sent / failed: what Sendmode said.
  status TEXT NOT NULL CHECK (status IN ('claimed', 'sent', 'failed')),
  -- For the opt-out link in the text (random, not guessable).
  token TEXT NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{16}$'),
  -- A short code such as sendmode_11 or network; never Sendmode's message text.
  error TEXT CHECK (error ~ '^[a-z0-9_]{1,40}$'),
  -- How many SMS parts the text took (1 unless something went wrong).
  parts INTEGER CHECK (parts BETWEEN 1 AND 10),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  sent_at TIMESTAMP WITH TIME ZONE,
  -- From Sendmode's delivery report.
  delivery TEXT CHECK (delivery IN ('delivered', 'dispatched', 'expired', 'undelivered', 'rejected', 'blocked')),
  delivery_at TIMESTAMP WITH TIME ZONE,
  event_id TEXT CHECK (event_id ~ '^[0-9A-Za-z_-]{1,40}$'),
  opted_out_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS review_sms_phone_idx ON public.review_sms (phone_hash);
CREATE INDEX IF NOT EXISTS review_sms_created_idx ON public.review_sms (created_at DESC);

CREATE TABLE IF NOT EXISTS public.sms_suppressions (
  phone_hash TEXT PRIMARY KEY CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  -- opted_out: used the link in a text. blocked: Sendmode's own opt-out list.
  reason TEXT NOT NULL CHECK (reason IN ('opted_out', 'blocked')),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.review_sms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_suppressions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view review texts" ON public.review_sms;
CREATE POLICY "Admins can view review texts"
ON public.review_sms
FOR SELECT
USING (public.has_role('admin'));

DROP POLICY IF EXISTS "Admins can view text opt-outs" ON public.sms_suppressions;
CREATE POLICY "Admins can view text opt-outs"
ON public.sms_suppressions
FOR SELECT
USING (public.has_role('admin'));

-- Only the edge functions (service role) write.
REVOKE ALL ON public.review_sms FROM anon, authenticated;
REVOKE ALL ON public.sms_suppressions FROM anon, authenticated;
GRANT ALL ON public.review_sms TO service_role;
GRANT ALL ON public.sms_suppressions TO service_role;
GRANT SELECT ON public.review_sms TO authenticated;
GRANT SELECT ON public.sms_suppressions TO authenticated;

NOTIFY pgrst, 'reload schema';
