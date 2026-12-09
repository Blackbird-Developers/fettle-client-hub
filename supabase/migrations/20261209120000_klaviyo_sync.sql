-- Klaviyo sync (klaviyo-sync edge function).
--
-- klaviyo_sync_state: what Klaviyo was last sent about each client. The
--   function compares it with the client's current state and sends only the
--   differences, so it can run as often as it likes and settles by itself.
-- klaviyo_events: one row per event sent to Klaviyo (session completed,
--   session booked, portal account created, bundle used up). The hub's own
--   record for measuring the flows.
--
-- Both are written by the edge function with the service role; admins can
-- only read from the browser. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.klaviyo_sync_state (
  email TEXT PRIMARY KEY CHECK (email = lower(btrim(email)) AND char_length(email) <= 320),
  state JSONB NOT NULL,
  synced_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.klaviyo_events (
  -- "completed:<appointment id>", "booked:<appointment id>",
  -- "account:<email>", "usedup:<bundle code>". Also Klaviyo's unique_id.
  unique_id TEXT PRIMARY KEY CHECK (char_length(unique_id) <= 400),
  email TEXT NOT NULL CHECK (email = lower(btrim(email)) AND char_length(email) <= 320),
  metric TEXT NOT NULL CHECK (char_length(metric) <= 100),
  sent_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS klaviyo_events_email_idx ON public.klaviyo_events (email);
CREATE INDEX IF NOT EXISTS klaviyo_events_sent_at_idx ON public.klaviyo_events (sent_at DESC);

ALTER TABLE public.klaviyo_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.klaviyo_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view klaviyo sync state" ON public.klaviyo_sync_state;
CREATE POLICY "Admins can view klaviyo sync state"
ON public.klaviyo_sync_state
FOR SELECT
USING (public.has_role('admin'));

DROP POLICY IF EXISTS "Admins can view klaviyo events" ON public.klaviyo_events;
CREATE POLICY "Admins can view klaviyo events"
ON public.klaviyo_events
FOR SELECT
USING (public.has_role('admin'));

REVOKE ALL ON public.klaviyo_sync_state FROM anon, authenticated;
REVOKE ALL ON public.klaviyo_events FROM anon, authenticated;
GRANT ALL ON public.klaviyo_sync_state TO service_role;
GRANT ALL ON public.klaviyo_events TO service_role;
GRANT SELECT ON public.klaviyo_sync_state TO authenticated;
GRANT SELECT ON public.klaviyo_events TO authenticated;
