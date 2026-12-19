-- Stripe fees on the Stripe payments copy, for the Revenue page's net revenue
-- (taken, less refunds and Stripe's fees).
--
--   stripe_payments.fee                         Stripe's fee in cents; null
--                                               until stripe-payments-mirror
--                                               has read it
--   stripe_payments_sync_state.fees_filled_from how far back the one-off fee
--                                               refill has got
--   admin_stripe_revenue()                      every payment with its
--                                               refunds and fee, compact
--
-- admin_stripe_payments() is unchanged: the First 30 days and Lifetime value
-- boards keep counting cash taken less refunds.
--
-- PRIVACY: no new client data; only the service role can read it.
--
-- Safe to re-run.

ALTER TABLE public.stripe_payments ADD COLUMN IF NOT EXISTS fee INTEGER;

COMMENT ON COLUMN public.stripe_payments.fee IS
  'Stripe''s fee in cents (balance currency, EUR), from the charge''s balance transaction. Null until read.';

ALTER TABLE public.stripe_payments_sync_state ADD COLUMN IF NOT EXISTS fees_filled_from DATE;

COMMENT ON COLUMN public.stripe_payments_sync_state.fees_filled_from IS
  'The one-off fee refill works backwards in 30-day ranges; payments from this date on have their fee read.';

-- [created ms, email, currency, amount_received, amount_refunded, fee] (cents)
-- for every payment that took money, refunded ones included (Stripe keeps its
-- fee on a refund).
CREATE OR REPLACE FUNCTION public.admin_stripe_revenue()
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
        amount_received,
        amount_refunded,
        fee
      )
      ORDER BY created, id
    ),
    '[]'::json
  )
  FROM public.stripe_payments
  WHERE amount_received > 0;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_stripe_revenue() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_stripe_revenue() TO service_role;
