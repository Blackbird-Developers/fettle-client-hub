-- Admin > Email: impact of each hub email. Of the people who got an email,
-- how many then did what the email is for, within a set number of days. This
-- counts what happened after the email, not what the email caused: some
-- people would have done it anyway.
--
-- hub_email_sends keeps a SHA-256 hash of the recipient, never the address.
-- To match a send to a payment, booking, chat or sign-in, this function hashes
-- the address on those records the same way (_shared/hubEmailCore.ts
-- recipientHash: trimmed, lower case, SHA-256, hex) and compares hashes. It
-- runs inside the database and returns totals per email type only: no
-- address, name or hash leaves it.
--
-- What "did it" means per email (also shown on the page, src/lib/hubEmailImpact.ts):
--   payment_reminder         paid for a session (Stripe) within 3 days
--   bundle_low               bought a bundle within 30 days
--   bundle_used_up           bought a bundle or paid for a session within 30 days
--   password_reset           signed in afterwards (the reset link signs them in)
--   therapist_setup          signed in afterwards
--   chat_reply               wrote again in the chat or booked within 7 days
--   portal_invite_*          created an account within 14 days (email_sends)
--   booking_confirmed_*      the booked session went ahead (wasn't cancelled)
--   session_moved            their next session went ahead (wasn't cancelled)
-- Staff emails (chat_alert, bundle_code_refused) aren't measured: the send
-- doesn't record which chat or client it was about.
--
-- People are counted once per email type, however many times they got it in
-- the period. Booking emails are counted per booking, as each one is about a
-- different session.
--
-- Payments and bookings come from copies refreshed a few times a day, so
-- "now" for those is the older of the two last refreshes (data_as_of).

CREATE OR REPLACE FUNCTION public.hub_email_hash(p_email TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT encode(sha256(convert_to(lower(btrim(p_email, E' \t\r\n')), 'UTF8')), 'hex');
$$;

REVOKE ALL ON FUNCTION public.hub_email_hash(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_hub_email_impact(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (
  email_type TEXT,
  unit TEXT,
  window_days INTEGER,
  counted BIGINT,
  done BIGINT,
  waiting BIGINT,
  unmatched BIGINT,
  data_as_of TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_as_of TIMESTAMPTZ;
BEGIN
  IF NOT COALESCE(public.has_role('admin'), false) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT LEAST(
    now(),
    COALESCE((SELECT s.last_refreshed_at FROM public.acuity_sync_state s LIMIT 1), now()),
    COALESCE((SELECT s.last_refreshed_at FROM public.stripe_payments_sync_state s LIMIT 1), now())
  ) INTO v_as_of;

  RETURN QUERY
  WITH rules (kind, days) AS (
    VALUES
      ('payment_reminder', 3),
      ('bundle_low', 30),
      ('bundle_used_up', 30),
      ('password_reset', 1),
      ('therapist_setup', 7),
      ('chat_reply', 7)
  ),
  people AS (
    SELECT h.email_type AS kind, h.recipient_hash AS who, min(h.sent_at) AS first_at, max(h.sent_at) AS last_at
    FROM public.hub_email_sends h
    WHERE h.status = 'sent'
      AND h.recipient_hash IS NOT NULL
      AND h.sent_at >= p_from AND h.sent_at < p_to
      AND h.email_type IN (SELECT r.kind FROM rules r)
    GROUP BY h.email_type, h.recipient_hash
  ),
  pay AS MATERIALIZED (
    SELECT public.hub_email_hash(p.email) AS who, p.created AS at, p.kind
    FROM public.stripe_payments p
    WHERE p.email IS NOT NULL
      AND p.amount_received > 0
      AND p.created >= p_from AND p.created < p_to + interval '31 days'
  ),
  signed_in AS MATERIALIZED (
    SELECT public.hub_email_hash(u.email::text) AS who, u.last_sign_in_at AS at
    FROM auth.users u
    WHERE u.email IS NOT NULL AND u.last_sign_in_at >= p_from
  ),
  booked AS MATERIALIZED (
    SELECT public.hub_email_hash(a.email) AS who, a.datetime_created AS at
    FROM public.acuity_appointments a
    WHERE a.email IS NOT NULL
      AND a.kind <> 'excluded'
      AND a.datetime_created >= p_from AND a.datetime_created < p_to + interval '31 days'
  ),
  chatted AS MATERIALIZED (
    SELECT public.hub_email_hash(c.visitor_email) AS who, m.created_at AS at
    FROM public.chat_messages m
    JOIN public.chat_conversations c ON c.id = m.conversation_id
    WHERE m.sender = 'visitor'
      AND c.visitor_email IS NOT NULL
      AND m.created_at >= p_from AND m.created_at < p_to + interval '31 days'
  ),
  people_outcome AS (
    SELECT
      p.kind,
      r.days,
      p.last_at + make_interval(days => r.days) AS closes,
      CASE
        WHEN p.kind = 'payment_reminder' THEN EXISTS (
          SELECT 1 FROM pay x
          WHERE x.who = p.who AND x.kind = 'session'
            AND x.at > p.first_at AND x.at <= p.last_at + make_interval(days => r.days))
        WHEN p.kind = 'bundle_low' THEN EXISTS (
          SELECT 1 FROM pay x
          WHERE x.who = p.who AND x.kind = 'bundle'
            AND x.at > p.first_at AND x.at <= p.last_at + make_interval(days => r.days))
        WHEN p.kind = 'bundle_used_up' THEN EXISTS (
          SELECT 1 FROM pay x
          WHERE x.who = p.who AND x.kind IN ('bundle', 'session')
            AND x.at > p.first_at AND x.at <= p.last_at + make_interval(days => r.days))
        -- auth.users keeps only the latest sign-in, so any sign-in since counts.
        WHEN p.kind IN ('password_reset', 'therapist_setup') THEN EXISTS (
          SELECT 1 FROM signed_in x WHERE x.who = p.who AND x.at > p.first_at)
        WHEN p.kind = 'chat_reply' THEN EXISTS (
          SELECT 1 FROM chatted x
          WHERE x.who = p.who AND x.at > p.first_at AND x.at <= p.last_at + make_interval(days => r.days))
          OR EXISTS (
          SELECT 1 FROM booked x
          WHERE x.who = p.who AND x.at > p.first_at AND x.at <= p.last_at + make_interval(days => r.days))
        ELSE false
      END AS did
    FROM people p
    JOIN rules r ON r.kind = p.kind
  ),
  invites AS (
    SELECT
      CASE e.campaign WHEN 'existing_clients' THEN 'portal_invite_clients' ELSE 'portal_invite_enquiries' END AS kind,
      lower(e.email) AS who,
      max(e.sent_at) AS last_at,
      bool_or(e.signed_up_at IS NOT NULL AND e.signed_up_at <= e.sent_at + interval '14 days') AS did
    FROM public.email_sends e
    WHERE e.status = 'sent' AND e.sent_at >= p_from AND e.sent_at < p_to
    GROUP BY 1, 2
  ),
  booking_sends AS (
    SELECT h.email_type AS kind, h.recipient_hash AS who, h.sent_at AS at
    FROM public.hub_email_sends h
    WHERE h.status = 'sent'
      AND h.recipient_hash IS NOT NULL
      AND h.sent_at >= p_from AND h.sent_at < p_to
      AND h.email_type IN ('booking_confirmed_card', 'booking_confirmed_referral', 'booking_confirmed_bundle', 'session_moved')
  ),
  appts AS MATERIALIZED (
    SELECT public.hub_email_hash(a.email) AS who, a.datetime AS starts, a.datetime_created AS made, a.canceled
    FROM public.acuity_appointments a
    WHERE a.email IS NOT NULL
      AND a.kind <> 'excluded'
      AND (a.datetime >= p_from OR a.datetime_created >= p_from - interval '1 day')
  ),
  booking_outcome AS (
    SELECT b.kind, m.starts, m.canceled
    FROM booking_sends b
    LEFT JOIN LATERAL (
      SELECT a.starts, a.canceled
      FROM appts a
      WHERE a.who = b.who
        AND CASE
          -- A confirmation goes out straight after the booking is made.
          WHEN b.kind <> 'session_moved' THEN
            a.made BETWEEN b.at - interval '3 hours' AND b.at + interval '30 minutes'
          -- A moved session keeps its booking; its new time is after the email.
          ELSE a.starts > b.at
        END
      ORDER BY
        CASE WHEN b.kind = 'session_moved' THEN a.starts END,
        abs(extract(epoch FROM (a.made - b.at)))
      LIMIT 1
    ) m ON true
  )
  SELECT o.kind, 'people'::text, o.days,
    count(*) FILTER (WHERE o.did OR o.closes <= v_as_of),
    count(*) FILTER (WHERE o.did),
    count(*) FILTER (WHERE NOT o.did AND o.closes > v_as_of),
    0::bigint,
    v_as_of
  FROM people_outcome o
  GROUP BY o.kind, o.days
  UNION ALL
  SELECT i.kind, 'people'::text, 14,
    count(*) FILTER (WHERE i.did OR i.last_at + interval '14 days' <= now()),
    count(*) FILTER (WHERE i.did),
    count(*) FILTER (WHERE NOT i.did AND i.last_at + interval '14 days' > now()),
    0::bigint,
    v_as_of
  FROM invites i
  GROUP BY i.kind
  UNION ALL
  SELECT o.kind, 'bookings'::text, NULL::integer,
    count(*) FILTER (WHERE o.starts IS NOT NULL AND (o.canceled OR o.starts <= v_as_of)),
    count(*) FILTER (WHERE o.starts IS NOT NULL AND NOT o.canceled AND o.starts <= v_as_of),
    count(*) FILTER (WHERE o.starts IS NOT NULL AND NOT o.canceled AND o.starts > v_as_of),
    count(*) FILTER (WHERE o.starts IS NULL),
    v_as_of
  FROM booking_outcome o
  GROUP BY o.kind
  ORDER BY 1;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_hub_email_impact(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_hub_email_impact(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

NOTIFY pgrst, 'reload schema';
