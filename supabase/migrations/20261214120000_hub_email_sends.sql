-- Hub emails: one row per email the hub sends through Resend, for the figures
-- on Admin > Email > Hub emails.
--
-- Written by the shared send helper (supabase/functions/_shared/hubEmail.ts)
-- right after Resend accepts or refuses an email, and updated by the
-- resend-webhook function as the email is delivered, opened, clicked, bounced
-- or marked as spam. admin-hub-emails can also bring in Resend's last 30 days
-- (source = 'import'); for those only the last status is known, so their
-- dates are the time the email was sent.
--
-- PRIVACY: no addresses, names, subjects or content. The recipient is a
-- SHA-256 hash of the lowercased address, used only to count people.
--
-- Portal invites stay in email_sends, where they were already tracked;
-- admin_hub_email_stats counts them in.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.hub_email_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- An id from supabase/functions/_shared/emailTypes.ts.
  email_type TEXT NOT NULL CHECK (email_type ~ '^[a-z][a-z0-9_]{1,59}$'),
  resend_id TEXT UNIQUE CHECK (char_length(resend_id) <= 100),
  source TEXT NOT NULL DEFAULT 'live' CHECK (source IN ('live', 'import')),
  -- sent: Resend accepted it. failed: Resend refused it or couldn't be reached.
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed')),
  -- A short code such as http_422 or network; never Resend's message text.
  error TEXT CHECK (error ~ '^[a-z0-9_]{1,40}$'),
  recipient_hash TEXT CHECK (recipient_hash ~ '^[0-9a-f]{64}$'),
  recipient_count SMALLINT NOT NULL DEFAULT 1 CHECK (recipient_count BETWEEN 0 AND 50),
  sent_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  delivered_at TIMESTAMP WITH TIME ZONE,
  opened_at TIMESTAMP WITH TIME ZONE,
  first_clicked_at TIMESTAMP WITH TIME ZONE,
  click_count INTEGER NOT NULL DEFAULT 0 CHECK (click_count >= 0),
  bounced_at TIMESTAMP WITH TIME ZONE,
  complained_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hub_email_sends_sent_at_idx ON public.hub_email_sends (sent_at DESC);
CREATE INDEX IF NOT EXISTS hub_email_sends_type_sent_at_idx ON public.hub_email_sends (email_type, sent_at DESC);

ALTER TABLE public.hub_email_sends ENABLE ROW LEVEL SECURITY;

-- Admins can read. Only the edge functions (service role) write.
DROP POLICY IF EXISTS "Admins can view hub email sends" ON public.hub_email_sends;
CREATE POLICY "Admins can view hub email sends"
ON public.hub_email_sends
FOR SELECT
USING (public.has_role('admin'));

REVOKE ALL ON public.hub_email_sends FROM anon, authenticated;
GRANT ALL ON public.hub_email_sends TO service_role;
GRANT SELECT ON public.hub_email_sends TO authenticated;

-- ---------------------------------------------------------------------------
-- Per email type, for sends in [p_from, p_to): how many went out, failed,
-- were delivered, opened, clicked, bounced or marked as spam, and to how many
-- people. Hub emails from hub_email_sends, portal invites from email_sends.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_hub_email_stats(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (
  email_type TEXT,
  sent BIGINT,
  failed BIGINT,
  delivered BIGINT,
  opened BIGINT,
  clicked BIGINT,
  bounced BIGINT,
  complained BIGINT,
  recipients BIGINT,
  imported BIGINT,
  last_sent TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.has_role('admin'), false) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH sends AS (
    SELECT
      h.email_type AS kind,
      h.status AS state,
      h.source AS origin,
      h.recipient_hash AS who,
      h.sent_at AS at,
      h.delivered_at AS delivered_on,
      h.opened_at AS opened_on,
      h.first_clicked_at AS clicked_on,
      h.bounced_at AS bounced_on,
      h.complained_at AS complained_on
    FROM public.hub_email_sends h
    WHERE h.sent_at >= p_from AND h.sent_at < p_to
    UNION ALL
    SELECT
      CASE e.campaign WHEN 'existing_clients' THEN 'portal_invite_clients' ELSE 'portal_invite_enquiries' END,
      'sent',
      'live',
      md5(e.email),
      e.sent_at,
      e.delivered_at,
      e.opened_at,
      e.first_clicked_at,
      e.bounced_at,
      e.complained_at
    FROM public.email_sends e
    WHERE e.status = 'sent' AND e.sent_at >= p_from AND e.sent_at < p_to
  )
  SELECT
    s.kind,
    count(*) FILTER (WHERE s.state = 'sent'),
    count(*) FILTER (WHERE s.state = 'failed'),
    count(s.delivered_on) FILTER (WHERE s.state = 'sent'),
    count(s.opened_on) FILTER (WHERE s.state = 'sent'),
    count(s.clicked_on) FILTER (WHERE s.state = 'sent'),
    count(s.bounced_on) FILTER (WHERE s.state = 'sent'),
    count(s.complained_on) FILTER (WHERE s.state = 'sent'),
    count(DISTINCT s.who) FILTER (WHERE s.state = 'sent'),
    count(*) FILTER (WHERE s.origin = 'import'),
    max(s.at) FILTER (WHERE s.state = 'sent')
  FROM sends s
  GROUP BY s.kind
  ORDER BY s.kind;
END;
$$;

-- Since when figures exist: the first hub email recorded (live or imported),
-- how many came from the import, and the first portal invite.
CREATE OR REPLACE FUNCTION public.admin_hub_email_coverage()
RETURNS TABLE (
  hub_since TIMESTAMPTZ,
  live_since TIMESTAMPTZ,
  imported BIGINT,
  portal_since TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.has_role('admin'), false) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT
    (SELECT min(h.sent_at) FROM public.hub_email_sends h),
    (SELECT min(h.sent_at) FROM public.hub_email_sends h WHERE h.source = 'live'),
    (SELECT count(*) FROM public.hub_email_sends h WHERE h.source = 'import'),
    (SELECT min(e.sent_at) FROM public.email_sends e WHERE e.status = 'sent');
END;
$$;

REVOKE ALL ON FUNCTION public.admin_hub_email_stats(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_hub_email_coverage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_hub_email_stats(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_hub_email_coverage() TO authenticated;

-- Make the API see the new table and functions straight away.
NOTIFY pgrst, 'reload schema';
