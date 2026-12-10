-- A copy of Fettle's Stripe payments, so the admin Overview can show how much
-- cash each new client brings in during their first 30 days (the "First 30
-- days" board, admin-analytics?action=value). Website and hub payments for
-- sessions, bundles and assessments all go through Stripe; Acuity's own
-- "paid" flag misses hub card payments (see unpaid-sessions), so Stripe is
-- the record of cash actually taken.
--
--   stripe_payments            one row per Stripe PaymentIntent that took money
--   stripe_payments_sync_state how far the one-off history copy has got
--   admin_stripe_payments()    every payment, compact, for admin-analytics
--
-- Filled by the stripe-payments-mirror edge function, run from GitHub Actions
-- (admin-snapshots.yml) after the Acuity appointments copy.
--
-- PRIVACY: holds a normalised email per payment and no names, descriptions or
-- card details. Only the service role can read or write (the admin boards
-- read through the admin-analytics edge function, which returns totals only).
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.stripe_payments (
  -- Stripe's PaymentIntent id.
  id TEXT PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 255),
  created TIMESTAMP WITH TIME ZONE NOT NULL,
  -- Normalised (trimmed, lower-case) email from the payment's metadata or
  -- receipt email; null when it carries none.
  email TEXT CHECK (email IS NULL OR char_length(email) <= 320),
  currency TEXT NOT NULL CHECK (currency ~ '^[a-z]{3}$'),
  -- Cents. amount = received - refunded.
  amount_received INTEGER NOT NULL CHECK (amount_received >= 0),
  amount_refunded INTEGER NOT NULL DEFAULT 0 CHECK (amount_refunded >= 0),
  -- Where it was taken: website or hub checkout, or anything else on the account.
  origin TEXT NOT NULL CHECK (origin IN ('website', 'hub', 'other')),
  -- What it was for, from the description (stripe-payments-mirror/logic.ts).
  kind TEXT NOT NULL CHECK (kind IN ('session', 'bundle', 'assessment', 'psychiatry', 'other')),
  synced_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS stripe_payments_created_idx ON public.stripe_payments (created);
CREATE INDEX IF NOT EXISTS stripe_payments_email_idx ON public.stripe_payments (email, created);

ALTER TABLE public.stripe_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_payments FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.stripe_payments TO service_role;

CREATE TABLE IF NOT EXISTS public.stripe_payments_sync_state (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  -- The history copy works backwards from today in 30-day chunks; everything
  -- from this date onwards has been copied.
  backfilled_from DATE,
  backfill_complete BOOLEAN NOT NULL DEFAULT false,
  -- Last successful refresh of the rolling window.
  last_refreshed_at TIMESTAMP WITH TIME ZONE,
  -- Counts only, never client data.
  last_run_summary JSONB,
  last_error TEXT CHECK (char_length(last_error) <= 500),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

INSERT INTO public.stripe_payments_sync_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.stripe_payments_sync_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_payments_sync_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.stripe_payments_sync_state TO service_role;

-- [created ms, email, currency, amount_received - amount_refunded (cents), kind, origin]
CREATE OR REPLACE FUNCTION public.admin_stripe_payments()
RETURNS JSON
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    json_agg(
      json_build_array(
        floor(extract(epoch FROM created) * 1000)::BIGINT,
        email,
        currency,
        amount_received - amount_refunded,
        kind,
        origin
      )
      ORDER BY created, id
    ),
    '[]'::json
  )
  FROM public.stripe_payments
  WHERE amount_received > amount_refunded;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_stripe_payments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_stripe_payments() TO service_role;
