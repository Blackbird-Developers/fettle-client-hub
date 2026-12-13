// admin-receipts — data for the admin "Receipts" page: one day's sessions,
// with care team calls and free consultations left out, and what each client
// paid (card, website, portal bundle, Acuity bundle, referral credit), so
// staff can send insurance receipts without cleaning up an Acuity export by
// hand. GET ?date=YYYY-MM-DD (default: yesterday, Dublin time).
//
// Admin-only: the caller's JWT and admin role are checked before any client
// data is read. Acuity and Stripe keys stay server-side.
//
// PRIVACY: responses carry client names, emails and amounts for admins; logs
// stay counts-only. Never log names, emails, codes or appointment details.
// The payment rules live in ./logic.ts (tested).
//
// DEPLOY: imports ../admin-customer-insights/logic.ts and
// ../admin-bundles/logic.ts, so deploy with the Supabase CLI
// (`supabase functions deploy admin-receipts`), which bundles them.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { accreditationLabel, calendarIdOf, type TherapistRow } from "../_shared/therapists.ts";
import {
  type CertificateInfo,
  type HubPackage,
  type ProductInfo,
  type ReceiptAppointment,
  type StripePayment,
  buildReceiptsView,
  dublinDateTime,
  previousDate,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
const CONCURRENCY = 4;
/** Acuity lists orders newest first; enough to reach years-old bundles. */
const ORDERS_MAX = 10_000;
const DAY_LIMIT = 500;
const WEBSITE_STRIPE_NOTE = /stripe payment id:\s*(pi_[A-Za-z0-9]+)/i;
const SETTLEMENT_STRIPE_NOTE = /via My Fettle[^\n]*\(Stripe (pi_[A-Za-z0-9]+)\)/i;
const BUNDLE_NOTE = /\[Bundle: /;
const INSURER_BILLED = /irish life|laya|vhi/i;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Runs `fn` over `items`, a few at a time. */
async function pool<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = parseFloat(String(value));
  return Number.isFinite(n) ? n : null;
}

const lower = (s: unknown) => String(s ?? "").trim().toLowerCase();

/** The fields read from Acuity's certificates, products and orders. */
interface AcuityCertificateRow { id?: number | null; certificate?: string | null; productID?: number | null; orderID?: number | null; name?: string | null }
interface AcuityProductRow { id?: number | null; name?: string | null; price?: string | number | null }
interface AcuityOrderRow { id?: number | null; total?: string | number | null }
/** The fields read from a Stripe PaymentIntent. */
interface StripeIntentRow {
  id: string;
  status?: string;
  amount_received?: number;
  created?: number;
  latest_charge?: string | { amount_refunded?: number | null } | null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization header" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);
    const { data: isAdmin, error: roleError } = await supabase.rpc("has_role", { check_role: "admin" });
    if (roleError || !isAdmin) return json({ error: "Forbidden: Admin access required" }, 403);

    const acuityUserId = Deno.env.get("ACUITY_USER_ID");
    const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
    if (!acuityUserId || !acuityApiKey) return json({ error: "Acuity credentials not configured" }, 500);
    const acuityAuth = `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`;

    const url = new URL(req.url);
    const today = dublinDateTime(Date.now()).date;
    const requested = url.searchParams.get("date") ?? "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : previousDate(today);
    if (date > today) return json({ error: "Pick today or an earlier day." }, 400);

    const startedAt = Date.now();
    let acuityRequests = 0;
    let stripeRequests = 0;
    const notices: string[] = [];

    // Retries rate limits and server errors; errors carry only the status.
    async function acuity<T>(path: string): Promise<T> {
      for (let attempt = 0; ; attempt++) {
        acuityRequests++;
        const response = await fetch(`${ACUITY_API_BASE}${path}`, {
          headers: { Authorization: acuityAuth, "Content-Type": "application/json" },
        });
        if (response.ok) return await response.json();
        const retryable = response.status === 429 || response.status >= 500;
        await response.body?.cancel();
        if (!retryable || attempt >= 2) throw new Error(`Acuity API error: ${response.status}`);
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }

    // 1. The day's appointments.
    const day = new URLSearchParams({ minDate: date, maxDate: date, max: String(DAY_LIMIT), excludeForms: "true" });
    const appointments = await acuity<ReceiptAppointment[]>(`/appointments?${day}`);
    if (!Array.isArray(appointments)) return json({ error: "Unexpected Acuity response" }, 502);
    if (appointments.length >= DAY_LIMIT) notices.push(`More than ${DAY_LIMIT} appointments: some may be missing.`);
    const live = appointments.filter((a) => !a.canceled && !INSURER_BILLED.test(String(a.type ?? "")));

    // 2. Bundle codes: each client's certificates, the products and orders.
    const withCode = live.filter((a) => String(a.certificate ?? "").trim());
    const codes = new Set(withCode.map((a) => String(a.certificate).trim().toUpperCase()));
    const certificates = new Map<string, CertificateInfo>();
    const products = new Map<number, ProductInfo>();
    const orderTotals = new Map<number, number>();
    if (withCode.length > 0) {
      const emails = [...new Set(withCode.map((a) => lower(a.email)).filter(Boolean))];
      let failed = 0;
      await pool(emails, async (email) => {
        try {
          const certs = await acuity<AcuityCertificateRow[]>(`/certificates?email=${encodeURIComponent(email)}`);
          for (const c of Array.isArray(certs) ? certs : []) {
            const code = String(c?.certificate ?? "").trim().toUpperCase();
            if (!codes.has(code)) continue;
            certificates.set(code, {
              id: num(c?.id),
              code,
              productID: num(c?.productID),
              orderID: num(c?.orderID),
              name: c?.name ? String(c.name) : null,
            });
          }
        } catch {
          failed++;
        }
      });
      if (failed) notices.push(`Couldn't read the bundles of ${failed} client(s) from Acuity.`);

      try {
        const list = await acuity<AcuityProductRow[]>("/products");
        for (const p of Array.isArray(list) ? list : []) {
          const id = num(p?.id);
          if (id !== null) products.set(id, { id, name: String(p?.name ?? "").trim(), price: num(p?.price) });
        }
      } catch {
        notices.push("Couldn't read the bundle prices from Acuity.");
      }

      if ([...certificates.values()].some((c) => c.orderID !== null)) {
        try {
          const orders = await acuity<AcuityOrderRow[]>(`/orders?max=${ORDERS_MAX}`);
          for (const o of Array.isArray(orders) ? orders : []) {
            const id = num(o?.id);
            const total = num(o?.total);
            if (id !== null && total !== null) orderTotals.set(id, total);
          }
        } catch {
          notices.push("Couldn't read bundle orders from Acuity; list prices are used instead.");
        }
      }
    }

    // Codes with no Acuity order: usually bundles bought in the portal, which
    // creates the code itself and stamps its id on the Stripe payment.
    const unorderedCertIds = [
      ...new Set(
        [...certificates.values()]
          .filter((c) => c.id != null && (c.orderID === null || !orderTotals.has(c.orderID)))
          .map((c) => c.id as number),
      ),
    ];

    // 3. Stripe: card payments tagged with the appointment, payments named in
    //    the notes, and portal bundle purchases tagged with the code.
    const stripeByAppointment = new Map<number, StripePayment>();
    const stripeById = new Map<string, StripePayment>();
    const certificatePayments = new Map<number, StripePayment>();
    const stripeKey = Deno.env.get("RESTRICTED_API_KEY");
    if (!stripeKey) {
      notices.push("Stripe isn't connected, so card payments weren't checked.");
    } else {
      const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
      let refundsRead = true;
      const toPayment = (raw: unknown): StripePayment | null => {
        const pi = raw as StripeIntentRow | null;
        if (!pi || pi.status !== "succeeded" || !pi.amount_received || pi.amount_received <= 0) return null;
        const charge = typeof pi.latest_charge === "object" && pi.latest_charge ? pi.latest_charge : null;
        return {
          id: String(pi.id),
          amount: pi.amount_received / 100,
          refunded: Math.min(Math.max(charge?.amount_refunded ?? 0, 0), pi.amount_received) / 100,
          created: typeof pi.created === "number" ? new Date(pi.created * 1000).toISOString() : null,
        };
      };
      // Charges read may be missing from the restricted key: then refunds are 0.
      async function withRefunds<T>(call: (expand: string[] | undefined) => Promise<T>): Promise<T> {
        stripeRequests++;
        if (!refundsRead) return await call(undefined);
        try {
          return await call(["latest_charge"]);
        } catch (error) {
          if ((error as { type?: string }).type !== "StripePermissionError") throw error;
          refundsRead = false;
          return await call(undefined);
        }
      }

      const noteIds = new Set<string>();
      const toSearch: ReceiptAppointment[] = [];
      for (const a of live) {
        const notes = String(a.notes ?? "");
        const noted = notes.match(SETTLEMENT_STRIPE_NOTE) ?? notes.match(WEBSITE_STRIPE_NOTE);
        if (noted) noteIds.add(noted[1]);
        else if (!String(a.certificate ?? "").trim() && !BUNDLE_NOTE.test(notes)) toSearch.push(a);
      }

      let failed = 0;
      await pool(toSearch, async (a) => {
        try {
          const found = await withRefunds<{ data: unknown[] }>((expand) =>
            stripe.paymentIntents.search({
              query: `metadata['acuity_appointment_id']:'${a.id}' AND status:'succeeded'`,
              limit: 1,
              ...(expand ? { expand: expand.map((e) => `data.${e}`) } : {}),
            })
          );
          const payment = found.data[0] ? toPayment(found.data[0]) : null;
          if (payment) stripeByAppointment.set(a.id, payment);
        } catch {
          failed++;
        }
      });
      await pool([...noteIds], async (id) => {
        try {
          const pi = await withRefunds<unknown>((expand) =>
            stripe.paymentIntents.retrieve(id, expand ? { expand } : {})
          );
          const payment = toPayment(pi);
          if (payment) stripeById.set(id, payment);
        } catch {
          failed++;
        }
      });
      await pool(unorderedCertIds, async (certId) => {
        try {
          const found = await withRefunds<{ data: unknown[] }>((expand) =>
            stripe.paymentIntents.search({
              query: `metadata['acuity_certificate_id']:'${certId}' AND status:'succeeded'`,
              limit: 1,
              ...(expand ? { expand: expand.map((e) => `data.${e}`) } : {}),
            })
          );
          const payment = found.data[0] ? toPayment(found.data[0]) : null;
          if (payment) certificatePayments.set(certId, payment);
        } catch {
          failed++;
        }
      });
      if (failed) notices.push(`${failed} Stripe check(s) failed; those sessions are flagged.`);
      if (!refundsRead) notices.push("Refunds couldn't be read from Stripe, so amounts don't take them off.");
    }

    // 4. Hub data: website bundle payments, portal bundles, referral credit,
    //    therapist accreditations.
    const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const websiteBundlePayments = new Map<string, StripePayment[]>();
    const codeEmails = [...new Set(withCode.map((a) => lower(a.email)).filter(Boolean))];
    if (codeEmails.length > 0) {
      const { data, error } = await admin
        .from("stripe_payments")
        .select("id, created, email, amount_received, amount_refunded")
        .eq("origin", "website")
        .eq("kind", "bundle")
        .in("email", codeEmails);
      if (error) notices.push("Couldn't read website bundle payments.");
      for (const p of data ?? []) {
        const email = lower(p.email);
        const list = websiteBundlePayments.get(email) ?? [];
        list.push({
          id: String(p.id),
          amount: Number(p.amount_received) / 100,
          refunded: Number(p.amount_refunded ?? 0) / 100,
          created: p.created ?? null,
        });
        websiteBundlePayments.set(email, list);
      }
    }

    const hubPackages = new Map<string, HubPackage[]>();
    const noteEmails = [...new Set(live.filter((a) => BUNDLE_NOTE.test(String(a.notes ?? ""))).map((a) => lower(a.email)).filter(Boolean))];
    if (noteEmails.length > 0) {
      const { data: profiles, error: profilesError } = await admin
        .from("profiles")
        .select("user_id, email")
        .in("email", noteEmails);
      if (profilesError) notices.push("Couldn't match portal bundles to clients.");
      const emailByUser = new Map(
        ((profiles ?? []) as { user_id: string; email: string | null }[]).map((p) => [String(p.user_id), lower(p.email)]),
      );
      if (emailByUser.size > 0) {
        const { data: packages, error } = await admin
          .from("user_packages")
          .select("user_id, package_name, total_sessions, amount_paid, purchased_at, stripe_session_id")
          .in("user_id", [...emailByUser.keys()]);
        if (error) notices.push("Couldn't read portal bundles.");
        for (const p of packages ?? []) {
          const email = emailByUser.get(String(p.user_id));
          if (!email) continue;
          const list = hubPackages.get(email) ?? [];
          list.push({
            packageName: String(p.package_name ?? ""),
            totalSessions: Number(p.total_sessions) || 0,
            amountPaid: Number(p.amount_paid) || 0,
            purchasedAt: p.purchased_at ?? null,
            fromAcuity: String(p.stripe_session_id ?? "").startsWith("acuity-cert-"),
          });
          hubPackages.set(email, list);
        }
      }
    }

    // Hub bundles linked to the day's codes: their session count covers bundle
    // names that don't say how many sessions they hold.
    const certificatePackages = new Map<number, HubPackage>();
    const certIds = [...new Set([...certificates.values()].map((c) => c.id).filter((id): id is number => id != null))];
    if (certIds.length > 0) {
      const { data, error } = await admin
        .from("user_packages")
        .select("package_name, total_sessions, amount_paid, purchased_at, stripe_session_id")
        .in("stripe_session_id", certIds.map((id) => `acuity-cert-${id}`));
      if (error) notices.push("Couldn't read the portal bundles linked to Acuity codes.");
      for (const p of data ?? []) {
        const id = num(String(p.stripe_session_id ?? "").replace("acuity-cert-", ""));
        if (id === null) continue;
        certificatePackages.set(id, {
          packageName: String(p.package_name ?? ""),
          totalSessions: Number(p.total_sessions) || 0,
          amountPaid: Number(p.amount_paid) || 0,
          purchasedAt: p.purchased_at ?? null,
          fromAcuity: true,
        });
      }
    }

    const referralBookings = new Set<string>();
    if (live.length > 0) {
      const { data, error } = await admin
        .from("referral_redemptions")
        .select("booking_ref")
        .in("booking_ref", live.map((a) => String(a.id)));
      if (error) notices.push("Couldn't check referral credit.");
      for (const r of data ?? []) referralBookings.add(String(r.booking_ref));
    }

    const accreditations = new Map<number, string | null>();
    const { data: therapists, error: therapistsError } = await admin
      .schema("fettleschema")
      .from("therapists_duplicate")
      .select("*");
    if (therapistsError) notices.push("Couldn't read therapist accreditations.");
    for (const t of (therapists ?? []) as TherapistRow[]) {
      const id = calendarIdOf(t);
      if (id !== null) accreditations.set(id, accreditationLabel(t.Accreditation));
    }

    const view = buildReceiptsView(date, {
      appointments,
      certificates,
      products,
      orderTotals,
      stripeByAppointment,
      stripeById,
      websiteBundlePayments,
      hubPackages,
      certificatePayments,
      certificatePackages,
      referralBookings,
      accreditations,
    });

    const diagnostics = {
      appointments: appointments.length,
      rows: view.rows.length,
      acuityRequests,
      stripeRequests,
      durationMs: Date.now() - startedAt,
    };
    console.log("admin-receipts completed", { ...diagnostics, counts: view.counts, notices: notices.length });
    return json({ ...view, notices, diagnostics });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("admin-receipts failed", { error: message.slice(0, 200) });
    return json({ error: "Couldn't build the receipts list. Please try again." }, 500);
  }
});
