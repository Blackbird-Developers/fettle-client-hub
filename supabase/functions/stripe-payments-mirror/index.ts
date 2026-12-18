// stripe-payments-mirror — keeps public.stripe_payments, a copy of every Stripe
// payment that took money, for the admin Overview's "First 30 days" board
// (admin-analytics?action=value). Stripe is the record of cash taken: hub card
// bookings show as unpaid in Acuity, and Acuity's bundle certificates carry no
// purchase date or amount.
//
// Run by the admin-snapshots GitHub Actions workflow
// (.github/scripts/sync-stripe-payments.mjs), POST with x-cron-secret, one
// step per call so no call runs past the edge-function time limit:
//   { step: "plan" }                          → the date ranges for this run
//   { step: "range", minDate, maxDate, backfill? }
//                                             → copies that range's payments;
//                                               a history range also moves
//                                               stripe_payments_sync_state on
//   { step: "state", refreshed?, summary?, error? }
//   { step: "refresh" }                       → the last RECENT_DAYS days in one
//                                               call, for the 30-minute pg_cron
//                                               job (stripe-copy-refresh); records
//                                               recent_refreshed_at
//
// Once the history is copied, "plan" hands out ranges that refill
// acuity_appointment_id (added 18 Dec 2026) back to APPOINTMENT_HISTORY_START,
// and a history range moves appointments_filled_from on.
//
// PRIVACY: rows keep a normalised email, amounts and what the payment was for;
// never names, descriptions or card details. Responses and logs are counts only.
//
// DEPLOY: imports ../admin-customer-insights/logic.ts, so deploy with the
// Supabase CLI (`supabase functions deploy stripe-payments-mirror`). Reads
// Stripe with RESTRICTED_API_KEY (PaymentIntents read; Charges read too if
// refunds are to be taken off — without it, refunds are left at 0).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { toDateString } from "../admin-customer-insights/logic.ts";
import {
  type PaymentRow,
  type StripePaymentIntent,
  appointmentRefillRanges,
  backfillRanges,
  createdFilter,
  dateRanges,
  nextBackfilledFrom,
  recentWindow,
  refreshWindow,
  toPaymentRow,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UPSERT_BATCH = 500;
/** A range with more than this many payments is refused rather than half-copied. */
const MAX_PAYMENTS_PER_RANGE = 5000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Reads one range's PaymentIntents, with each one's charge for refunds. A key
// that can't read charges gets the list again without them.
async function readRange(stripe: Stripe, minDate: string, maxDate: string): Promise<{
  intents: StripePaymentIntent[];
  refundsRead: boolean;
}> {
  const created = createdFilter(minDate, maxDate);
  const read = async (expand: boolean) => {
    const intents: StripePaymentIntent[] = [];
    const params: Stripe.PaymentIntentListParams = { created, limit: 100 };
    if (expand) params.expand = ["data.latest_charge"];
    for await (const pi of stripe.paymentIntents.list(params)) {
      intents.push(pi as unknown as StripePaymentIntent);
      if (intents.length > MAX_PAYMENTS_PER_RANGE) {
        throw new Error(`More than ${MAX_PAYMENTS_PER_RANGE} Stripe payments in ${minDate} to ${maxDate}`);
      }
    }
    return intents;
  };
  try {
    return { intents: await read(true), refundsRead: true };
  } catch (error) {
    if ((error as { type?: string }).type !== "StripePermissionError") throw error;
    return { intents: await read(false), refundsRead: false };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const cronSecret = Deno.env.get("REMINDER_CRON_SECRET");
    const isCron =
      req.method === "POST" && Boolean(cronSecret) && req.headers.get("x-cron-secret") === cronSecret;
    if (!isCron) return json({ error: "Unauthorized" }, 401);

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const step = body?.step;
    const startedAt = Date.now();
    const today = toDateString(startedAt);

    const { data: state, error: stateError } = await db
      .from("stripe_payments_sync_state")
      .select("backfilled_from, backfill_complete, appointments_filled_from")
      .eq("id", true)
      .maybeSingle();
    if (stateError) throw new Error(`Failed to read sync state: ${stateError.code}`);

    if (step === "plan") {
      const window = refreshWindow(today);
      return json({
        refreshRanges: dateRanges(window.minDate, window.maxDate),
        backfillRanges: state?.backfill_complete
          ? appointmentRefillRanges(state?.appointments_filled_from ?? null, today)
          : backfillRanges(state?.backfilled_from ?? null, today),
      });
    }

    if (step === "state") {
      const update: Record<string, unknown> = { updated_at: new Date(startedAt).toISOString() };
      if (body.refreshed === true) {
        update.last_refreshed_at = new Date(startedAt).toISOString();
        update.last_error = null;
      }
      if (body.summary && typeof body.summary === "object") update.last_run_summary = body.summary;
      if (typeof body.error === "string") update.last_error = body.error.slice(0, 500);
      const { error } = await db.from("stripe_payments_sync_state").update(update).eq("id", true);
      if (error) throw new Error(`Failed to save sync state: ${error.code}`);
      return json({ ok: true });
    }

    if (step !== "range" && step !== "refresh") return json({ error: "Unknown step" }, 400);

    const { minDate, maxDate } = step === "refresh" ? recentWindow(today) : body;
    if (
      typeof minDate !== "string" || !DATE_PATTERN.test(minDate) ||
      typeof maxDate !== "string" || !DATE_PATTERN.test(maxDate) || minDate > maxDate
    ) {
      return json({ error: "minDate and maxDate must be dates, minDate first" }, 400);
    }
    const stripeKey = Deno.env.get("RESTRICTED_API_KEY");
    if (!stripeKey) return json({ error: "Stripe key not configured" }, 500);

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
    const { intents, refundsRead } = await readRange(stripe, minDate, maxDate);
    const syncedAt = new Date().toISOString();
    const rows = intents.map((pi) => toPaymentRow(pi, syncedAt)).filter((row): row is PaymentRow => row !== null);
    // Without charge access, don't overwrite refunds an earlier read found.
    const toSave = refundsRead ? rows : rows.map(({ amount_refunded: _r, ...rest }) => rest);
    for (let i = 0; i < toSave.length; i += UPSERT_BATCH) {
      const { error } = await db.from("stripe_payments").upsert(toSave.slice(i, i + UPSERT_BATCH), { onConflict: "id" });
      if (error) throw new Error(`Failed to save payments: ${error.code}`);
    }

    if (step === "range" && body.backfill === true) {
      const next = nextBackfilledFrom(state?.backfilled_from ?? null, today, minDate, maxDate);
      const complete = backfillRanges(next, today, 1).length === 0;
      const { error } = await db
        .from("stripe_payments_sync_state")
        .update({
          backfilled_from: next,
          backfill_complete: complete,
          // Every copied row now carries acuity_appointment_id.
          appointments_filled_from: nextBackfilledFrom(state?.appointments_filled_from ?? null, today, minDate, maxDate),
          updated_at: syncedAt,
        })
        .eq("id", true);
      if (error) throw new Error(`Failed to save sync state: ${error.code}`);
    }

    if (step === "refresh") {
      const { error } = await db
        .from("stripe_payments_sync_state")
        .update({ recent_refreshed_at: syncedAt, updated_at: syncedAt })
        .eq("id", true);
      if (error) throw new Error(`Failed to save sync state: ${error.code}`);
    }

    console.log(`stripe-payments-mirror ${step}`, { read: intents.length, saved: rows.length, refundsRead });
    return json({ read: intents.length, saved: rows.length, refundsRead, durationMs: Date.now() - startedAt });
  } catch (error) {
    console.error("stripe-payments-mirror error", (error as Error).message);
    return json({ error: (error as Error).message.slice(0, 300) }, 500);
  }
});
