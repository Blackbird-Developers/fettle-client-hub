-- Payment reconciliation (18 Dec 2026): which booked sessions were paid, for
-- the admin "Reconciliation" page (admin-reconciliation) and the Live page's
-- "Starting soon, not paid" list (admin-live-sessions).
--
-- Fettle's terms ask clients to pay 48 hours before a session, and the team
-- checks this by hand. These columns let the admin compare every booked
-- session with Stripe:
--
--   acuity_appointments
--     price_cents        what the session costs after any discount code
--                        (Acuity priceSold, else price), in cents
--     amount_paid_cents  what Acuity recorded as paid (its own card payments)
--     acuity_paid        Acuity's paid flag. It misses hub card payments, so
--                        it is never the only check.
--     payment_ref        a Stripe PaymentIntent id the website booking form or
--                        a My Fettle settlement wrote into the notes. The notes
--                        themselves are never copied.
--     bundle_note        the notes carry My Fettle's "[Bundle: …]" line
--     payment_fields_at  when the fields above were last read (null: not yet)
--   acuity_sync_state.payments_filled_from
--     how far back those fields are filled. Rows copied before this change
--     get them from a one-off refill, newest first, back to 1 June 2025, run
--     by the GitHub workflow's history step (acuity-appointments-mirror).
--   stripe_payments.acuity_appointment_id
--     the appointment a My Fettle payment says it paid for (its metadata)
--   stripe_payments_sync_state.appointments_filled_from / recent_refreshed_at
--     the same one-off refill for that column, and the time of the last
--     30-minute refresh (20261218120100_schedule_stripe_copy_refresh.sql)
--   admin_reconciliation_data()  bookings and payments for those two pages
--   admin_activity               + appointment.cancelled / .rescheduled, for
--                                  the Live page's Cancel and Reschedule
--
-- PRIVACY: no new client details. Only the service role can read these
-- tables and run the function; the admin pages read through edge functions
-- that check the caller is an admin.
--
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- Acuity copy: payment fields
-- ---------------------------------------------------------------------------
ALTER TABLE public.acuity_appointments
  ADD COLUMN IF NOT EXISTS price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  ADD COLUMN IF NOT EXISTS amount_paid_cents INTEGER CHECK (amount_paid_cents IS NULL OR amount_paid_cents >= 0),
  ADD COLUMN IF NOT EXISTS acuity_paid BOOLEAN,
  ADD COLUMN IF NOT EXISTS payment_ref TEXT CHECK (payment_ref IS NULL OR payment_ref ~ '^pi_[A-Za-z0-9]{1,250}$'),
  ADD COLUMN IF NOT EXISTS bundle_note BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_fields_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.acuity_sync_state
  ADD COLUMN IF NOT EXISTS payments_filled_from DATE;

-- ---------------------------------------------------------------------------
-- Stripe copy: the appointment a payment was for
-- ---------------------------------------------------------------------------
ALTER TABLE public.stripe_payments
  ADD COLUMN IF NOT EXISTS acuity_appointment_id BIGINT;

CREATE INDEX IF NOT EXISTS stripe_payments_appointment_idx
  ON public.stripe_payments (acuity_appointment_id)
  WHERE acuity_appointment_id IS NOT NULL;

ALTER TABLE public.stripe_payments_sync_state
  ADD COLUMN IF NOT EXISTS appointments_filled_from DATE,
  ADD COLUMN IF NOT EXISTS recent_refreshed_at TIMESTAMP WITH TIME ZONE;

-- ---------------------------------------------------------------------------
-- Data for the Reconciliation and Live pages
-- ---------------------------------------------------------------------------
-- Sessions (therapy, intro calls, assessments; not cancelled) taking place in
-- [p_from, p_to), and the Stripe payments that took money in
-- [p_pay_from, p_pay_to). With p_keys, only those customers' sessions and the
-- payments that carry their email or one of their appointment ids.
--
-- appointments: [id, customer_key, email, phone, first_name, last_name, type,
--   kind, calendar_id, calendar, datetime ms, created ms, price_cents,
--   amount_paid_cents, acuity_paid, certificate, bundle_note, payment_ref,
--   label names, booking_source, payment fields read?, referral credit used?]
-- payments: [id, created ms, email, amount received - refunded (cents), kind,
--   origin, acuity_appointment_id]
CREATE OR REPLACE FUNCTION public.admin_reconciliation_data(
  p_from TIMESTAMP WITH TIME ZONE,
  p_to TIMESTAMP WITH TIME ZONE,
  p_pay_from TIMESTAMP WITH TIME ZONE,
  p_pay_to TIMESTAMP WITH TIME ZONE,
  p_keys TEXT[] DEFAULT NULL
)
RETURNS JSON
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH appts AS (
    SELECT a.*
    FROM public.acuity_appointments a
    WHERE a.kind IN ('therapy', 'intro', 'assessment')
      AND NOT a.canceled
      AND a.datetime >= p_from
      AND a.datetime < p_to
      AND (p_keys IS NULL OR a.customer_key = ANY (p_keys))
  )
  SELECT json_build_object(
    'appointments', COALESCE((
      SELECT json_agg(
        json_build_array(
          a.id,
          a.customer_key,
          a.email,
          a.phone,
          a.first_name,
          a.last_name,
          a.type,
          a.kind,
          a.calendar_id,
          a.calendar,
          floor(extract(epoch FROM a.datetime) * 1000)::BIGINT,
          floor(extract(epoch FROM a.datetime_created) * 1000)::BIGINT,
          a.price_cents,
          a.amount_paid_cents,
          a.acuity_paid,
          a.certificate,
          a.bundle_note,
          a.payment_ref,
          (SELECT COALESCE(json_agg(l->>'name'), '[]'::json)
             FROM jsonb_array_elements(a.labels) AS l
            WHERE COALESCE(btrim(l->>'name'), '') <> ''),
          a.booking_source,
          a.payment_fields_at IS NOT NULL,
          EXISTS (SELECT 1 FROM public.referral_redemptions r WHERE r.booking_ref = a.id::TEXT)
        )
        ORDER BY a.datetime, a.id
      )
      FROM appts a
    ), '[]'::json),
    'payments', COALESCE((
      SELECT json_agg(
        json_build_array(
          p.id,
          floor(extract(epoch FROM p.created) * 1000)::BIGINT,
          p.email,
          p.amount_received - p.amount_refunded,
          p.kind,
          p.origin,
          p.acuity_appointment_id
        )
        ORDER BY p.created, p.id
      )
      FROM public.stripe_payments p
      WHERE p.created >= p_pay_from
        AND p.created < p_pay_to
        AND p.amount_received > p.amount_refunded
        AND (
          p_keys IS NULL
          OR p.email IN (SELECT lower(btrim(x.email)) FROM appts x WHERE x.email IS NOT NULL)
          OR p.acuity_appointment_id IN (SELECT x.id FROM appts x)
        )
    ), '[]'::json)
  );
$$;

REVOKE EXECUTE ON FUNCTION public.admin_reconciliation_data(
  TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, TEXT[]
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reconciliation_data(
  TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, TEXT[]
) TO service_role;

-- ---------------------------------------------------------------------------
-- Activity log: cancelling or moving a session from the Live page
-- ---------------------------------------------------------------------------
ALTER TABLE public.admin_activity DROP CONSTRAINT IF EXISTS admin_activity_action_check;
ALTER TABLE public.admin_activity ADD CONSTRAINT admin_activity_action_check CHECK (action IN (
  'task.completed', 'task.reopened', 'task.due_moved', 'task.note_edited',
  'tasks.list_prepared',
  'customer.outcome_logged', 'customer.contacted_changed', 'customer.note_edited',
  'sequence.closed', 'sequence.restarted',
  'feedback.status_changed',
  'review.status_changed', 'review.client_viewed',
  'appointment.cancelled', 'appointment.rescheduled',
  'team.admin_added', 'team.admin_removed'
));

NOTIFY pgrst, 'reload schema';
