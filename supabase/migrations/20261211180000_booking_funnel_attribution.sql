-- Booking funnel: where each visit came from, and the payment behind each
-- booking. Adds columns to booking_funnel_events (all optional, so older
-- versions of the website forwarder and the hub keep working):
--
--   payment_intent_id  Stripe PaymentIntent on booking_completed and
--                      booking_bundle_purchased (joins a booking to its payment)
--   payment_method     form | apple_pay | google_pay | link | express |
--                      redirect | package_credit | referral_credit
--   utm_term, utm_content       the two utm tags not kept before
--   click_id_type, click_id     gclid | gbraid | wbraid | fbclid | ttclid | msclkid
--   landing_page       first page of the visit, path only
--   referrer_host      referring site, host name only (no path or query)
--
-- Also indexes booking_id and payment_intent_id, to join funnel bookings to
-- acuity_appointments and Stripe payments.
--
-- No personal data: the referrer is a host name and the landing page a path,
-- so no query strings are stored. Click ids identify an ad click, not a person.
--
-- Run this file on its own (not `db push`), BEFORE redeploying
-- track-booking-funnel. (If the function goes first it still saves events,
-- without these columns, until this has run.) Safe to re-run.
ALTER TABLE public.booking_funnel_events
  ADD COLUMN IF NOT EXISTS payment_intent_id TEXT
    CHECK (payment_intent_id ~ '^pi_[A-Za-z0-9_]{6,61}$'),
  ADD COLUMN IF NOT EXISTS payment_method TEXT
    CHECK (char_length(payment_method) <= 32),
  ADD COLUMN IF NOT EXISTS utm_term TEXT
    CHECK (char_length(utm_term) <= 150),
  ADD COLUMN IF NOT EXISTS utm_content TEXT
    CHECK (char_length(utm_content) <= 150),
  ADD COLUMN IF NOT EXISTS click_id_type TEXT
    CHECK (click_id_type IN ('gclid', 'gbraid', 'wbraid', 'fbclid', 'ttclid', 'msclkid')),
  ADD COLUMN IF NOT EXISTS click_id TEXT
    CHECK (char_length(click_id) <= 255),
  ADD COLUMN IF NOT EXISTS landing_page TEXT
    CHECK (char_length(landing_page) <= 200),
  ADD COLUMN IF NOT EXISTS referrer_host TEXT
    CHECK (char_length(referrer_host) <= 255);

CREATE INDEX IF NOT EXISTS booking_funnel_events_booking_idx
  ON public.booking_funnel_events (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS booking_funnel_events_payment_intent_idx
  ON public.booking_funnel_events (payment_intent_id) WHERE payment_intent_id IS NOT NULL;
