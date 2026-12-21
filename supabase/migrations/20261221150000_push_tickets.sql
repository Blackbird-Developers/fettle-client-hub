-- Expo push tickets waiting for their receipt (MA-52).
--
-- Expo answers a send with a ticket id, and only later says whether Apple or
-- Google took the message. _shared/push.ts stores each ticket id here, and
-- checkPushReceipts() (called by session-reminders every 15 minutes) reads
-- the receipts, logs every error and deletes the rows. A wrong or missing
-- Firebase key only shows up in receipts, so without this Android push could
-- fail with nothing in the logs.
--
-- Service role only, like push_sends. Rows live for at most a day.
CREATE TABLE IF NOT EXISTS public.push_tickets (
  ticket_id        text PRIMARY KEY,
  expo_push_token  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_tickets_created_at_idx ON public.push_tickets (created_at);
ALTER TABLE public.push_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_tickets FROM anon, authenticated;
GRANT ALL ON public.push_tickets TO service_role;
