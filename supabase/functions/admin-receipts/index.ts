// admin-receipts — the admin "Receipts" page: one day's sessions, with care
// team calls and free consultations left out, and what each client paid
// (card, website, portal bundle, Acuity bundle, referral credit); and the
// insurance receipts sent from the hub, which replace the Netlify tool.
//
//   GET  ?date=YYYY-MM-DD   the day (default: yesterday, Dublin time), with
//                           the receipts already issued for it
//   POST {action: "client", email}
//                           one client's sessions up to today, from any year,
//                           with their receipts (POST keeps the email out of
//                           URLs and request logs)
//   POST {action: "send", date | email, items: [{appointmentId, amount}]}
//                           issues the next FE number for each session, then
//                           emails the client the receipt as a PDF
//   POST {action: "resend", appointmentId}   emails an issued receipt again
//   POST {action: "pdf", appointmentId}      an issued receipt's PDF (base64)
//   POST {action: "series", last}            numbers carry on after `last`
//
// Sending recomputes each session server-side: the browser only says which
// sessions and the amounts staff confirmed. A receipt is issued once per
// session (public.receipts, issue_receipt()) and keeps what it said.
//
// Admin-only: the caller's JWT and admin role are checked before any client
// data is read. Acuity, Stripe and Resend keys stay server-side.
//
// PRIVACY: responses carry client names, emails and amounts for admins; logs
// stay counts-only. Never log names, emails, codes or appointment details.
// The payment rules live in ./logic.ts and the receipt rules in ./receipt.ts
// (both tested); the PDF is drawn in ./receiptPdf.ts.
//
// DEPLOY: imports ../admin-customer-insights/logic.ts, ../admin-bundles/logic.ts
// and ../_shared, so deploy with the Supabase CLI
// (`supabase functions deploy admin-receipts`), which bundles them. Needs
// migration 20261214170000_receipts.sql for sending; without it the page
// still lists the day.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendHubEmail } from "../_shared/hubEmail.ts";
import { failureCode } from "../_shared/hubEmailCore.ts";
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
  type ReceiptsView,
} from "./logic.ts";
import {
  type IssuedReceipt,
  MAX_SEND,
  RECEIPT_FROM,
  RECEIPT_REPLY_TO,
  accreditationBody,
  bytesToBase64,
  formatReceiptNumber,
  receiptDraft,
  receiptEmailHtml,
  receiptEmailText,
  receiptFileName,
  receiptSubject,
  seriesAfter,
} from "./receipt.ts";
import { receiptPdf } from "./receiptPdf.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
const CONCURRENCY = 4;
/** Acuity lists orders newest first; enough to reach years-old bundles. */
const ORDERS_MAX = 10_000;
const DAY_LIMIT = 500;
/** One client's sessions: Acuity has no paging, so one call, capped. */
const CLIENT_LIMIT = 500;
const CLIENT_HISTORY_START = "2015-01-01";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEBSITE_STRIPE_NOTE = /stripe payment id:\s*(pi_[A-Za-z0-9]+)/i;
const SETTLEMENT_STRIPE_NOTE = /via My Fettle[^\n]*\(Stripe (pi_[A-Za-z0-9]+)\)/i;
const BUNDLE_NOTE = /\[Bundle: /;
const INSURER_BILLED = /irish life|laya|vhi/i;
/** Resend allows a few emails a second: one receipt at a time, spaced out. */
const SEND_GAP_MS = 600;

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

type Admin = SupabaseClient;

/** Which sessions: one day's, or one client's (by email) up to today. */
type Scope = { date: string } | { email: string; today: string };

/** A client's email as typed, tidied, or null when it isn't one. */
function clientEmail(value: unknown): string | null {
  const email = lower(value);
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

interface Day {
  view: ReceiptsView;
  /** Each therapist's professional body as receipts show it, by calendar id. */
  bodies: Map<number, string | null>;
  notices: string[];
  diagnostics: { appointments: number; rows: number; acuityRequests: number; stripeRequests: number; durationMs: number };
}

/** A receipt as public.receipts stores it. */
interface ReceiptRecord {
  receipt_number: string;
  appointment_id: number;
  client_name: string;
  client_email: string;
  description: string;
  quantity: number;
  amount: number | string;
  therapist_name: string;
  accreditation: string | null;
  session_start: string;
  issued_at: string;
  sent_at: string | null;
  send_count: number;
  last_error: string | null;
}

const RECEIPT_COLUMNS =
  "receipt_number, appointment_id, client_name, client_email, description, quantity, amount, therapist_name, accreditation, session_start, issued_at, sent_at, send_count, last_error";

/** What the page shows for an issued receipt. */
function issuedSummary(r: ReceiptRecord) {
  return {
    receiptNumber: r.receipt_number,
    amount: Number(r.amount),
    issuedAt: r.issued_at,
    sentAt: r.sent_at,
    sendCount: r.send_count,
    lastError: r.last_error,
  };
}

function toIssued(r: ReceiptRecord): IssuedReceipt {
  return {
    receiptNumber: r.receipt_number,
    appointmentId: Number(r.appointment_id),
    clientName: r.client_name,
    clientEmail: r.client_email,
    description: r.description,
    quantity: Number(r.quantity) || 1,
    amount: Number(r.amount),
    therapistName: r.therapist_name,
    accreditation: r.accreditation,
    sessionStart: r.session_start,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

    const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const today = dublinDateTime(Date.now()).date;
    const dayOf = (requested: unknown): string | null => {
      const text = typeof requested === "string" ? requested : "";
      const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : previousDate(today);
      return date > today ? null : date;
    };

    if (req.method === "GET") {
      const date = dayOf(new URL(req.url).searchParams.get("date"));
      if (!date) return json({ error: "Pick today or an earlier day." }, 400);
      return await listSessions(admin, { date });
    }

    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    switch (body?.action) {
      case "client": {
        const email = clientEmail(body.email);
        if (!email) return json({ error: "Type the client's full email address." }, 400);
        return await listSessions(admin, { email, today });
      }
      case "series":
        return await setSeries(admin, user.id, body.last);
      case "pdf":
        return await receiptPdfResponse(admin, body.appointmentId);
      case "resend":
        return await resendReceipt(admin, body.appointmentId);
      case "send": {
        if (body.email !== undefined) {
          const email = clientEmail(body.email);
          if (!email) return json({ error: "Type the client's full email address." }, 400);
          return await sendReceipts(admin, user.id, { email, today }, body.items);
        }
        const date = dayOf(body.date);
        if (!date || body.date !== date) return json({ error: "Pick the day the sessions were on." }, 400);
        return await sendReceipts(admin, user.id, { date }, body.items);
      }
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("admin-receipts failed", { error: message.slice(0, 200) });
    return json({ error: "Something went wrong with the receipts. Please try again." }, 500);
  }
});

/** The page's list: the sessions, what each client paid and the receipts already issued. */
async function listSessions(admin: Admin, scope: Scope): Promise<Response> {
  const day = await loadSessions(scope, admin);
  if ("error" in day) return json({ error: day.error }, day.status);
  const sending = await sendingState(admin, day.view.rows.map((r) => r.appointmentId));
  console.log("admin-receipts completed", {
    scope: "email" in scope ? "client" : "day",
    ...day.diagnostics,
    counts: day.view.counts,
    notices: day.notices.length,
    issued: Object.keys(sending.issued).length,
  });
  return json({
    ...day.view,
    ...("email" in scope ? { email: scope.email } : {}),
    notices: day.notices,
    diagnostics: day.diagnostics,
    sending,
  });
}

/** One day's or one client's sessions and what each client paid, from Acuity, Stripe and the hub. */
async function loadSessions(scope: Scope, admin: Admin): Promise<Day | { error: string; status: number }> {
  const acuityUserId = Deno.env.get("ACUITY_USER_ID");
  const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
  if (!acuityUserId || !acuityApiKey) return { error: "Acuity credentials not configured", status: 500 };
  const acuityAuth = `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`;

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

  // 1. The day's appointments, or the client's up to today.
  const limit = "email" in scope ? CLIENT_LIMIT : DAY_LIMIT;
  const filter = new URLSearchParams(
    "email" in scope
      ? { email: scope.email, minDate: CLIENT_HISTORY_START, maxDate: scope.today, max: String(limit), excludeForms: "true" }
      : { minDate: scope.date, maxDate: scope.date, max: String(limit), excludeForms: "true" },
  );
  const fetched = await acuity<ReceiptAppointment[]>(`/appointments?${filter}`);
  if (!Array.isArray(fetched)) return { error: "Unexpected Acuity response", status: 502 };
  if (fetched.length >= limit) notices.push(`More than ${limit} appointments: some may be missing.`);
  // Acuity matches the email loosely; keep only this client's own bookings.
  const appointments = "email" in scope ? fetched.filter((a) => lower(a.email) === scope.email) : fetched;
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
  const bodies = new Map<number, string | null>();
  const { data: therapists, error: therapistsError } = await admin
    .schema("fettleschema")
    .from("therapists_duplicate")
    .select("*");
  if (therapistsError) notices.push("Couldn't read therapist accreditations.");
  for (const t of (therapists ?? []) as TherapistRow[]) {
    const id = calendarIdOf(t);
    if (id === null) continue;
    accreditations.set(id, accreditationLabel(t.Accreditation));
    bodies.set(id, accreditationBody(t.Accreditation));
  }

  const view = buildReceiptsView("email" in scope ? scope.today : scope.date, {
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
  return { view, bodies, notices, diagnostics };
}

/**
 * The receipt numbers and the day's issued receipts. `available` is false
 * until the receipts migration is applied; the page then keeps its CSV export.
 */
async function sendingState(admin: Admin, appointmentIds: number[]) {
  const { data: series, error: seriesError } = await admin
    .from("receipt_series")
    .select("prefix, next_number, width, suffix")
    .maybeSingle();
  if (seriesError) return { available: false, nextNumber: null, issued: {} };
  const issued: Record<string, ReturnType<typeof issuedSummary>> = {};
  if (appointmentIds.length > 0) {
    const { data, error } = await admin.from("receipts").select(RECEIPT_COLUMNS).in("appointment_id", appointmentIds);
    if (error) return { available: false, nextNumber: null, issued: {} };
    for (const r of (data ?? []) as ReceiptRecord[]) issued[String(r.appointment_id)] = issuedSummary(r);
  }
  return {
    available: true,
    nextNumber: series
      ? formatReceiptNumber({ prefix: series.prefix, nextNumber: series.next_number, width: series.width, suffix: series.suffix })
      : null,
    issued,
  };
}

/** Numbers carry on after `last`, the last number used (e.g. FE6015T gives FE6016T next). */
async function setSeries(admin: Admin, userId: string, last: unknown): Promise<Response> {
  const series = typeof last === "string" ? seriesAfter(last) : null;
  if (!series) return json({ error: "Type a receipt number like FE6015T: letters, then digits, then letters." }, 400);
  const next = formatReceiptNumber(series);
  const { data: clash, error: clashError } = await admin.from("receipts").select("appointment_id").eq("receipt_number", next).maybeSingle();
  if (clashError) return json({ error: "Couldn't check the receipt numbers." }, 500);
  if (clash) return json({ error: `${next} has already been used. Type the last number actually used.` }, 409);
  const { error } = await admin.from("receipt_series").upsert({
    id: true,
    prefix: series.prefix,
    next_number: series.nextNumber,
    width: series.width,
    suffix: series.suffix,
    updated_at: new Date().toISOString(),
    updated_by: userId,
  });
  if (error) return json({ error: "Couldn't save the receipt numbers." }, 500);
  console.log("admin-receipts series set");
  return json({ nextNumber: next });
}

async function storedReceipt(admin: Admin, appointmentId: unknown): Promise<ReceiptRecord | Response> {
  const id = typeof appointmentId === "number" && Number.isSafeInteger(appointmentId) && appointmentId > 0 ? appointmentId : null;
  if (id === null) return json({ error: "Which session?" }, 400);
  const { data, error } = await admin.from("receipts").select(RECEIPT_COLUMNS).eq("appointment_id", id).maybeSingle();
  if (error) return json({ error: "Couldn't read the receipt." }, 500);
  if (!data) return json({ error: "No receipt has been issued for that session." }, 404);
  return data as ReceiptRecord;
}

async function receiptPdfResponse(admin: Admin, appointmentId: unknown): Promise<Response> {
  const record = await storedReceipt(admin, appointmentId);
  if (record instanceof Response) return record;
  const receipt = toIssued(record);
  return json({ filename: receiptFileName(receipt), content: bytesToBase64(await receiptPdf(receipt)) });
}

/** Emails an issued receipt and records the outcome on it. Never throws. */
async function emailReceipt(admin: Admin, resendKey: string, receipt: IssuedReceipt): Promise<{ ok: boolean; error: string | null }> {
  let error: string | null = null;
  let resendId: string | null = null;
  try {
    const pdf = await receiptPdf(receipt);
    const result = await sendHubEmail(resendKey, "receipt", {
      from: RECEIPT_FROM,
      to: receipt.clientEmail,
      replyTo: RECEIPT_REPLY_TO,
      subject: receiptSubject(receipt),
      html: receiptEmailHtml(receipt),
      text: receiptEmailText(receipt),
      attachments: [{ filename: receiptFileName(receipt), content: bytesToBase64(pdf) }],
    });
    if (result.ok) resendId = result.id;
    else error = failureCode(result.status);
  } catch {
    error = "pdf_failed";
  }
  const { data: current } = await admin.from("receipts").select("send_count").eq("appointment_id", receipt.appointmentId).maybeSingle();
  const { error: updateError } = await admin
    .from("receipts")
    .update(
      error
        ? { last_error: error }
        : {
          sent_at: new Date().toISOString(),
          send_count: Math.min(Number(current?.send_count ?? 0) + 1, 32_000),
          last_resend_id: resendId,
          last_error: null,
        },
    )
    .eq("appointment_id", receipt.appointmentId);
  if (updateError) console.warn("admin-receipts: send not recorded", updateError.code ?? "");
  return { ok: !error, error };
}

const SEND_ERRORS: Record<string, string> = {
  pdf_failed: "The PDF couldn't be made.",
  network: "The email service couldn't be reached.",
};
const sendErrorText = (code: string | null) =>
  code ? SEND_ERRORS[code] ?? `The email service refused it (${code.replace("http_", "")}).` : null;

async function resendReceipt(admin: Admin, appointmentId: unknown): Promise<Response> {
  const resendKey = Deno.env.get("RESEND_API_KEY");
  if (!resendKey) return json({ error: "Email isn't set up for the hub." }, 500);
  const record = await storedReceipt(admin, appointmentId);
  if (record instanceof Response) return record;
  const outcome = await emailReceipt(admin, resendKey, toIssued(record));
  console.log("admin-receipts resend", { ok: outcome.ok, error: outcome.error });
  if (!outcome.ok) return json({ error: `${record.receipt_number} wasn't sent. ${sendErrorText(outcome.error)}` }, 502);
  return json({ receiptNumber: record.receipt_number, sentAt: new Date().toISOString() });
}

interface SendResult {
  appointmentId: number;
  ok: boolean;
  receiptNumber?: string;
  error?: string;
}

async function sendReceipts(admin: Admin, userId: string, scope: Scope, rawItems: unknown): Promise<Response> {
  const resendKey = Deno.env.get("RESEND_API_KEY");
  if (!resendKey) return json({ error: "Email isn't set up for the hub." }, 500);

  const items: { appointmentId: number; amount: number | null }[] = [];
  const seen = new Set<number>();
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    const item = raw as { appointmentId?: unknown; amount?: unknown } | null;
    const id = item?.appointmentId;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || seen.has(id)) {
      return json({ error: "The list of sessions isn't right. Reload the page and try again." }, 400);
    }
    seen.add(id);
    items.push({ appointmentId: id, amount: typeof item?.amount === "number" ? item.amount : null });
  }
  if (items.length === 0) return json({ error: "Tick the sessions to send receipts for." }, 400);
  if (items.length > MAX_SEND) return json({ error: `At most ${MAX_SEND} receipts at a time.` }, 400);

  const { data: series, error: seriesError } = await admin.from("receipt_series").select("next_number").maybeSingle();
  if (seriesError) return json({ error: "Sending isn't switched on yet." }, 503);
  if (!series) return json({ error: "Set the receipt numbers first: type the last number the old tool used." }, 409);

  const day = await loadSessions(scope, admin);
  if ("error" in day) return json({ error: day.error }, day.status);
  const rows = new Map(day.view.rows.map((r) => [r.appointmentId, r]));

  const { data: existing, error: existingError } = await admin
    .from("receipts")
    .select("appointment_id, receipt_number")
    .in("appointment_id", items.map((i) => i.appointmentId));
  if (existingError) return json({ error: "Couldn't check which receipts were already sent." }, 500);
  const already = new Map(((existing ?? []) as { appointment_id: number; receipt_number: string }[]).map((r) => [Number(r.appointment_id), r.receipt_number]));

  // In time order, so the numbers follow the sessions.
  const ordered = [...items].sort((a, b) =>
    String(rows.get(a.appointmentId)?.start ?? "").localeCompare(String(rows.get(b.appointmentId)?.start ?? ""))
  );
  const results: SendResult[] = [];
  let emailed = 0;
  for (const item of ordered) {
    const row = rows.get(item.appointmentId);
    if (!row) {
      results.push({ appointmentId: item.appointmentId, ok: false, error: "That session isn't in the list any more (cancelled or moved)." });
      continue;
    }
    const issuedNumber = already.get(item.appointmentId);
    if (issuedNumber) {
      results.push({ appointmentId: item.appointmentId, ok: false, receiptNumber: issuedNumber, error: `Already has receipt ${issuedNumber}. Use Resend.` });
      continue;
    }
    const drafted = receiptDraft(row, item.amount, row.calendarId !== null ? day.bodies.get(row.calendarId) ?? null : null);
    if (!drafted.ok) {
      results.push({ appointmentId: item.appointmentId, ok: false, error: drafted.reason });
      continue;
    }
    const d = drafted.draft;
    const { data: issued, error: issueError } = await admin.rpc("issue_receipt", {
      p_appointment_id: d.appointmentId,
      p_client_name: d.clientName,
      p_client_email: d.clientEmail,
      p_description: d.description,
      p_amount: d.amount,
      p_therapist_name: d.therapistName,
      p_accreditation: d.accreditation,
      p_session_start: d.sessionStart,
      p_amount_source: d.amountSource,
      p_issued_by: userId,
    });
    if (issueError || !issued) {
      results.push({ appointmentId: item.appointmentId, ok: false, error: "Couldn't issue a receipt number." });
      continue;
    }
    const receipt = toIssued(issued as ReceiptRecord);
    if (emailed > 0) await wait(SEND_GAP_MS);
    emailed++;
    const outcome = await emailReceipt(admin, resendKey, receipt);
    results.push(
      outcome.ok
        ? { appointmentId: item.appointmentId, ok: true, receiptNumber: receipt.receiptNumber }
        : {
          appointmentId: item.appointmentId,
          ok: false,
          receiptNumber: receipt.receiptNumber,
          error: `${receipt.receiptNumber} was issued but not sent. ${sendErrorText(outcome.error)} Use Resend.`,
        },
    );
  }

  const sent = results.filter((r) => r.ok).length;
  console.log("admin-receipts send", { scope: "email" in scope ? "client" : "day", asked: items.length, sent, failed: results.length - sent });
  return json({ results, sent, failed: results.length - sent });
}
