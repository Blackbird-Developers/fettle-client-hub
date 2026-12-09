-- Klaviyo signals: one row per "this client is due this email" event the
-- klaviyo-sync edge function has sent to Klaviyo. dedupe_key is unique, which
-- is what guarantees nobody gets the same step twice even if two runs overlap:
-- the function claims the row first and only then calls Klaviyo.
--
-- Also the hub's own record for measuring the flows (who was signalled, when,
-- and what they did next). Written by the edge function with the service
-- role; admins can only read from the browser. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.klaviyo_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- "next:<appointment id>:<step>", "bundle:<code>:<step>", "portal:<email>:<step>"
  dedupe_key TEXT NOT NULL UNIQUE CHECK (char_length(dedupe_key) <= 400),
  email TEXT NOT NULL CHECK (email = lower(btrim(email)) AND char_length(email) <= 320),
  customer_key TEXT NOT NULL CHECK (char_length(customer_key) <= 320),
  signal_type TEXT NOT NULL CHECK (signal_type IN ('next_session', 'bundle', 'portal')),
  step TEXT NOT NULL CHECK (char_length(step) <= 8),
  metric TEXT NOT NULL CHECK (char_length(metric) <= 100),
  -- claimed: reserved by a run, Klaviyo not called yet.
  status TEXT NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'sent')),
  sent_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS klaviyo_signals_email_idx ON public.klaviyo_signals (email);
CREATE INDEX IF NOT EXISTS klaviyo_signals_sent_at_idx ON public.klaviyo_signals (sent_at DESC);

ALTER TABLE public.klaviyo_signals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view klaviyo signals" ON public.klaviyo_signals;
CREATE POLICY "Admins can view klaviyo signals"
ON public.klaviyo_signals
FOR SELECT
USING (public.has_role('admin'));

REVOKE ALL ON public.klaviyo_signals FROM anon, authenticated;
GRANT ALL ON public.klaviyo_signals TO service_role;
GRANT SELECT ON public.klaviyo_signals TO authenticated;
