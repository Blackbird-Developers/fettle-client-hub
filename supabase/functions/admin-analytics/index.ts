// admin-analytics — data for the admin Overview's "Progression over time" and
// "Customers in a time frame" boards. Counts from the acuity_appointments
// copy (kept up to date by acuity-appointments-mirror), never from Acuity
// directly. Admin-only: the caller's JWT and admin role are checked before
// any data is read.
//
//   GET ?from&to&group&compare&window&basis[&returning][&type][&calendar]
//       → the numbers for both boards (no names or contact details)
//   GET ?action=customers&segment=…&from&to&basis[&returning][&type][&calendar]
//       → the customers behind one number on the Customers board
//   GET ?action=funnel&from&to[&flow][&form][&device][&path][&service][&therapist]
//       → the Booking funnel tab (anonymous counts from booking_funnel_events,
//         see ./funnel.ts and docs/BOOKING_FUNNEL_TRACKING.md)
//   GET ?action=marketing&from&to[&group][&compare]
//   GET ?action=demand&from&to[&category][&who]  (Booking times board)
//       → the Marketing tab (ad spend and results from marketing_daily, filled
//         by marketing-sync, against new customers; see ./marketing.ts)
//   GET ?action=value&from&to
//       → the First 30 days board: each month's new clients, the cash they
//         paid in their first 30 days (stripe_payments, filled by
//         stripe-payments-mirror) and the ad spend per new client (./value.ts)
//   GET ?action=revenue&from&to[&cfrom&cto]
//       → the Revenue page: net revenue (Stripe, less refunds and Stripe
//         fees) for the dates and the comparison, new clients against
//         recurring, by day, week or month, against the monthly target, and
//         this month's run rate (totals only; see ./revenue.ts). Reads
//         Acuity's orders to match Acuity checkout payments, which carry no
//         email, to clients.
//   GET ?action=churn&from&to[&compare]
//       → the Churn tab (counts only; see ./churn.ts)
//   GET ?action=churn-customers&from&to
//       → the clients behind the Churn tab's numbers (names and contact details)
//   GET ?action=cohorts[&count][&service][&calendar]
//       → the Cohorts page (counts only; see ./cohorts.ts)
//   GET ?action=ltv[&count]
//       → the Lifetime value page: each month's new clients' sessions, cash
//         and gross profit 6, 12 and 24 months on (see ./ltv.ts)
//   GET ?action=not-booked&from&to[&calendar]
//       → the Not booked back page: clients who didn't book their next
//         session within 24 hours of their last (names and contact details;
//         see ./notBooked.ts), with each one's day-7 check-in and the
//         check-in groups compared (from checkin_emails)
//   GET ?action=therapists&from&to[&calendar]
//       → the Therapists page: retention, churn and sessions per client for
//         each therapist against the Fettle average (see ./therapistStats.ts)
//
// PRIVACY: the customers response holds client names, emails and phones for
// admins; logs stay counts-only. All definitions live in ./logic.ts (tested).
//
// DEPLOY: imports ../admin-customer-insights/logic.ts, so deploy with the
// Supabase CLI (`supabase functions deploy admin-analytics`).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildPortalEmailSet, normalizeEmail } from "../admin-customer-insights/logic.ts";
import { API_BOOKED_BY } from "../acuity-appointments-mirror/logic.ts";
import {
  type CustomerSegment,
  type DateRange,
  CUSTOMER_SEGMENTS,
  buildHistories,
  customerSeries,
  customerTotals,
  dublinDate,
  parseAnalyticsParams,
  parseCalendars,
  parseSessionRows,
  progressionSeries,
  progressionPeriodTotals,
  progressionTotals,
  returningMinGapDays,
  segmentMembers,
} from "./logic.ts";
import { cohortReport, parseCohortParams } from "./cohorts.ts";
import { churnReport, entriesIn, parseChurnParams, parseFollowups, therapyHistories } from "./churn.ts";
import { consultationReport, parseConsultationParams, parseConsultationRows } from "./consultations.ts";
import { demandReport, parseDemandParams } from "./demand.ts";
import {
  type AdoptionJoins,
  adoptionJoins,
  adoptionPeriodTotals,
  clinicalPeriodTotals,
  leadPeriodTotals,
  parseClinicalRows,
  parseLeadCustomers,
  parsePeriodsParams,
} from "./worklists.ts";
import { funnelReport, parseFunnelParams, parseFunnelRows, queryBounds } from "./funnel.ts";
import { marketingReport, parseMarketingParams, parseMarketingRows, parseSyncState, spanningRange } from "./marketing.ts";
import { parsePayRows, parsePaymentRows, parseValueParams, valueReport } from "./value.ts";
import { parseAcuityOrders, parseRevenueParams, parseRevenuePayments, revenueReport } from "./revenue.ts";
import { ltvMonths, ltvReport, parseLtvParams } from "./ltv.ts";
import { parseTherapistStatsParams, therapistStatsReport } from "./therapistStats.ts";
import {
  type CheckinRecord,
  checkinSummary,
  checkinView,
  notBookedReport,
  parseCheckinRows,
  parseNotBookedParams,
} from "./notBooked.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const NOT_BUILT_MESSAGE =
  "The appointment data for these charts hasn't been copied from Acuity yet. It updates every hour — check back later.";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface AppointmentDetail {
  id: number;
  email: string | null;
  phone: string | null;
  first_name: string | null;
  last_name: string | null;
  type: string | null;
  datetime: string;
  scheduled_by: string | null;
  booked_by_client: boolean | null;
  booking_source: string | null;
}

async function fetchAppointments(db: SupabaseClient, ids: number[]): Promise<Map<number, AppointmentDetail>> {
  const byId = new Map<number, AppointmentDetail>();
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await db
      .from("acuity_appointments")
      .select("id, email, phone, first_name, last_name, type, datetime, scheduled_by, booked_by_client, booking_source")
      .in("id", ids.slice(i, i + 500));
    if (error) throw new Error(`Failed to read appointments: ${error.code}`);
    for (const row of data ?? []) byId.set(row.id, row);
  }
  return byId;
}

const CHECKIN_COLUMNS = "session_id, customer_key, calendar_id, arm, status, created_at, sent_at, choice, reason";

/**
 * Day-7 check-ins (checkin_emails) for the listed sessions, plus those
 * created in the dates (a day either side; checkinSummary trims to Dublin
 * dates). Empty until the table's migration has run.
 */
async function fetchCheckins(db: SupabaseClient, sessionIds: number[], range: DateRange): Promise<CheckinRecord[]> {
  const raw: unknown[] = [];
  const missing = (code?: string) => code === "42P01" || code === "PGRST205";
  for (let i = 0; i < sessionIds.length; i += 500) {
    const { data, error } = await db
      .from("checkin_emails")
      .select(CHECKIN_COLUMNS)
      .in("session_id", sessionIds.slice(i, i + 500));
    if (error) {
      if (missing(error.code)) return [];
      throw new Error(`Failed to read check-ins: ${error.code}`);
    }
    raw.push(...(data ?? []));
  }
  const from = new Date(Date.parse(`${range.from}T00:00:00Z`) - 86_400_000).toISOString();
  const to = new Date(Date.parse(`${range.to}T00:00:00Z`) + 2 * 86_400_000).toISOString();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db
      .from("checkin_emails")
      .select(CHECKIN_COLUMNS)
      .gte("created_at", from)
      .lt("created_at", to)
      .order("created_at")
      .range(offset, offset + 999);
    if (error) {
      if (missing(error.code)) return [];
      throw new Error(`Failed to read check-ins: ${error.code}`);
    }
    raw.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const bySession = new Map(parseCheckinRows(raw).map((r) => [r.sessionId, r]));
  return [...bySession.values()];
}

/** Every hub account: its email, and when it was created (ms). */
async function fetchPortalAccounts(db: SupabaseClient): Promise<{ emails: Set<string>; createdAt: number[] }> {
  const emails: string[] = [];
  const createdAt: number[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("profiles").select("email, created_at").order("id").range(from, from + 999);
    if (error) throw new Error(`Failed to fetch profiles: ${error.message}`);
    for (const p of data ?? []) {
      emails.push(p.email);
      createdAt.push(Date.parse(p.created_at));
    }
    if (!data || data.length < 1000) break;
  }
  return { emails: buildPortalEmailSet(emails), createdAt };
}

async function fetchPortalEmails(db: SupabaseClient): Promise<Set<string>> {
  return (await fetchPortalAccounts(db)).emails;
}

/** Staff outcomes for the Churn tab; null when the follow-ups table isn't there yet. */
async function fetchFollowups(db: SupabaseClient): Promise<unknown[] | null> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("customer_followups")
      .select("customer_key, outcome, outcome_at, not_continuing_reasons, follow_up_due")
      .order("customer_key")
      .range(from, from + 999);
    if (error) {
      if (error.code === "42P01" || error.code === "42703") return null;
      throw new Error(`Failed to read follow-ups: ${error.code}`);
    }
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

/** Ids of sessions booked with a bundle code, for the Cohorts page. */
const ACUITY_ORDERS_MAX = 20_000;
const ORDERS_CACHE_MS = 10 * 60 * 1000;
let ordersCache: { at: number; rows: unknown[] } | null = null;

/**
 * Acuity's orders (time, total, email), to match Acuity checkout payments to
 * clients on the Revenue page. Null when they can't be read; never throws.
 * Kept for a few minutes, as the list is long.
 */
async function acuityOrders(): Promise<unknown[] | null> {
  if (ordersCache && Date.now() - ordersCache.at < ORDERS_CACHE_MS) return ordersCache.rows;
  const userId = Deno.env.get("ACUITY_USER_ID");
  const apiKey = Deno.env.get("ACUITY_API_KEY");
  if (!userId || !apiKey) return null;
  try {
    const response = await fetch(`https://acuityscheduling.com/api/v1/orders?max=${ACUITY_ORDERS_MAX}`, {
      headers: { Authorization: `Basic ${btoa(`${userId}:${apiKey}`)}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      console.warn("admin-analytics: Acuity orders unavailable", response.status);
      return null;
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) return null;
    ordersCache = { at: Date.now(), rows };
    return rows;
  } catch {
    console.warn("admin-analytics: Acuity orders unavailable");
    return null;
  }
}

async function fetchBundleSessionIds(db: SupabaseClient): Promise<Set<number>> {
  const ids = new Set<number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("acuity_appointments")
      .select("id")
      .not("certificate", "is", null)
      .neq("certificate", "")
      .eq("canceled", false)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(`Failed to read bundle sessions: ${error.code}`);
    for (const row of data ?? []) ids.add(row.id);
    if (!data || data.length < 1000) return ids;
  }
}

/** Who made the booking, for the list. */
function bookedBy(row: AppointmentDetail | undefined): string | null {
  if (!row || row.booked_by_client === null) return null;
  const by = (row.scheduled_by ?? "").trim().toLowerCase();
  if (by === "") return "Client (Acuity booking page)";
  if (by === API_BOOKED_BY) {
    if (row.booking_source === "website") return "Client (website)";
    if (row.booking_source === "hub") return "Client (hub)";
    if (row.booking_source === "main_account") return "Main account, no online payment (Art, or a package)";
    return "Client (website or hub)";
  }
  return `Team (${row.scheduled_by})`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) {
      return json({ error: "Unauthorized" }, 401);
    }

    const { data: hasAdminRole, error: roleError } = await supabase.rpc("has_role", { check_role: "admin" });
    if (roleError || !hasAdminRole) {
      return json({ error: "Forbidden: Admin access required" }, 403);
    }

    const search = new URL(req.url).searchParams;

    // Comparison figures for the operational Session N–N+1 Progression pages.
    // These use the saved full history, so comparing with last year never
    // expands the live Acuity request made by admin-customer-insights.
    if (search.get("action") === "progression-period") {
      const from = search.get("from");
      const to = search.get("to");
      const stage = Number(search.get("stage"));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "") || from! > to!) {
        return json({ error: "from and to must be dates, from first" }, 400);
      }
      if (![1, 2, 3, 4].includes(stage)) return json({ error: "stage must be 1, 2, 3 or 4" }, 400);
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const { data: raw, error: rowsError } = await db.rpc("admin_analytics_sessions");
      if (rowsError) throw new Error(`Failed to read sessions: ${rowsError.code}`);
      const totals = progressionPeriodTotals(buildHistories(parseSessionRows(raw)), { from: from!, to: to! }, stage as 1 | 2 | 3 | 4);
      return json({ range: { from, to }, stage, totals });
    }

    // Booking funnel tab: its own data (booking_funnel_events), not the Acuity copy.
    if (search.get("action") === "funnel") {
      const funnelParams = parseFunnelParams(search);
      if (typeof funnelParams === "string") return json({ error: funnelParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const bounds = queryBounds(funnelParams.range);
      const [{ data: raw, error: rowsError }, { data: trackingStart, error: startError }] = await Promise.all([
        db.rpc("admin_funnel_sessions", { p_from: bounds.from, p_to: bounds.to }),
        db.rpc("admin_funnel_tracking_start"),
      ]);
      if (rowsError) throw new Error(`Failed to read funnel sessions: ${rowsError.code}`);
      if (startError) throw new Error(`Failed to read tracking start: ${startError.code}`);
      const report = funnelReport(parseFunnelRows(raw), funnelParams);
      console.log("admin-analytics funnel", { sessions: report.sessions, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date().toISOString(),
        trackingStart: trackingStart ?? null,
        params: funnelParams,
        funnel: report,
      });
    }

    // Booking times tab: bookings made in the period by when they take place.
    if (search.get("action") === "demand") {
      const demandParams = parseDemandParams(search);
      if (typeof demandParams === "string") return json({ error: demandParams }, 400);
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const { data: raw, error: rowsError } = await db.rpc("admin_analytics_sessions");
      if (rowsError) throw new Error(`Failed to read sessions: ${rowsError.code}`);
      return json({
        generatedAt: new Date().toISOString(),
        params: demandParams,
        demand: demandReport(parseSessionRows(raw), demandParams),
      });
    }

    // Marketing tab: ad figures (marketing_daily, filled by marketing-sync)
    // against new customers from the Acuity copy (booking date basis, no
    // filters, the same count as the Customers board).
    if (search.get("action") === "marketing") {
      const marketingParams = parseMarketingParams(search);
      if (typeof marketingParams === "string") return json({ error: marketingParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const compare = marketingParams.compareRange;
      const span = spanningRange(marketingParams.range, compare);

      const [
        { data: acuityState, error: acuityStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawDays, error: daysError },
        { data: rawStatus, error: statusError },
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at").eq("id", true).maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_marketing_daily", { p_from: span.from, p_to: span.to }),
        db
          .from("marketing_sync_state")
          .select("channel, last_attempt_at, last_success_at, last_error, history_from"),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (daysError) throw new Error(`Failed to read marketing figures: ${daysError.code}`);
      if (statusError) throw new Error(`Failed to read marketing sync state: ${statusError.code}`);

      const histories = buildHistories(parseSessionRows(rawSessions));
      const series = customerSeries(histories, marketingParams.range, marketingParams.groupBy, "booking");
      const days = parseMarketingRows(rawDays);
      const report = marketingReport({
        params: marketingParams,
        compareRange: compare,
        days,
        statuses: parseSyncState(rawStatus),
        newCustomers: customerTotals(histories, marketingParams.range, "booking").new,
        compareNewCustomers: customerTotals(histories, compare, "booking").new,
        newCustomersByPeriod: new Map(series.map((point) => [point.period.key, point.new])),
      });

      console.log("admin-analytics marketing", { days: days.length, durationMs: Date.now() - startedAt });
      return json({ generatedAt: new Date().toISOString(), ...report });
    }

    // Revenue page: Stripe revenue, new against recurring, against the target.
    if (search.get("action") === "revenue") {
      const revenueParams = parseRevenueParams(search);
      if (typeof revenueParams === "string") return json({ error: revenueParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: paymentsState, error: paymentsStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawPayments, error: paymentsError },
        rawOrders,
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at").eq("id", true).maybeSingle(),
        db
          .from("stripe_payments_sync_state")
          .select("last_refreshed_at, backfilled_from, backfill_complete, last_run_summary")
          .eq("id", true)
          .maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_stripe_revenue"),
        acuityOrders(),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (paymentsStateError) throw new Error(`Failed to read payments sync state: ${paymentsStateError.code}`);
      if (!paymentsState?.last_refreshed_at) {
        return json({ error: "The Stripe payments for this page haven't been copied yet. Check back in half an hour." });
      }
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (paymentsError) throw new Error(`Failed to read payments: ${paymentsError.code}`);

      const payments = parseRevenuePayments(rawPayments);
      const report = revenueReport({
        payments,
        orders: rawOrders === null ? null : parseAcuityOrders(rawOrders),
        histories: buildHistories(parseSessionRows(rawSessions)),
        params: revenueParams,
        now: Date.now(),
      });
      const summary = paymentsState.last_run_summary as { refundsRead?: boolean; feesRead?: boolean } | null;
      console.log("admin-analytics revenue", {
        payments: payments.length,
        ordersRead: report.matching.ordersRead,
        fromOrders: report.matching.fromOrders,
        unmatched: report.matching.unmatched,
        feesMissing: report.period.totals.feesMissing,
        durationMs: Date.now() - startedAt,
      });
      return json({
        generatedAt: new Date().toISOString(),
        ...report,
        payments: {
          lastRefreshedAt: paymentsState.last_refreshed_at,
          copiedFrom: paymentsState.backfill_complete ? null : paymentsState.backfilled_from,
          refundsIncluded: summary?.refundsRead !== false,
          feesRead: summary?.feesRead !== false,
        },
      });
    }

    // First 30 days board: new clients' first-month cash against ad spend.
    if (search.get("action") === "value") {
      const valueParams = parseValueParams(search);
      if (typeof valueParams === "string") return json({ error: valueParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: paymentsState, error: paymentsStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawPayments, error: paymentsError },
        { data: rawDays, error: daysError },
        { data: rawPay, error: payError },
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at").eq("id", true).maybeSingle(),
        db
          .from("stripe_payments_sync_state")
          .select("last_refreshed_at, backfilled_from, backfill_complete, last_run_summary")
          .eq("id", true)
          .maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_stripe_payments"),
        db.rpc("admin_marketing_daily", { p_from: valueParams.range.from, p_to: valueParams.range.to }),
        db.from("therapist_pay").select("calendar_id, pay_per_session"),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (paymentsStateError) throw new Error(`Failed to read payments sync state: ${paymentsStateError.code}`);
      if (!paymentsState?.last_refreshed_at) {
        return json({
          error: "The Stripe payments for this board haven't been copied yet. They update every hour — check back later.",
        });
      }
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (paymentsError) throw new Error(`Failed to read payments: ${paymentsError.code}`);
      if (daysError) throw new Error(`Failed to read marketing figures: ${daysError.code}`);
      // Before the therapist_pay migration runs, every therapist uses the default.
      if (payError && payError.code !== "42P01") throw new Error(`Failed to read therapist pay: ${payError.code}`);

      const payments = parsePaymentRows(rawPayments);
      const report = valueReport({
        histories: buildHistories(parseSessionRows(rawSessions)),
        payments,
        days: parseMarketingRows(rawDays),
        range: valueParams.range,
        now: Date.now(),
        pay: parsePayRows(rawPay),
      });
      const summary = paymentsState.last_run_summary as { refundsRead?: boolean } | null;
      console.log("admin-analytics value", { payments: payments.length, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date().toISOString(),
        ...report,
        payments: {
          lastRefreshedAt: paymentsState.last_refreshed_at,
          // Payments before this date aren't copied yet (history still filling in).
          copiedFrom: paymentsState.backfill_complete ? null : paymentsState.backfilled_from,
          refundsIncluded: summary?.refundsRead !== false,
        },
      });
    }

    // Free consultations tab: Let's Talk / Introduction Chat calls from the
    // Acuity copy, against each person's paid sessions (no session filters).
    if (search.get("action") === "consultations") {
      const consultationParams = parseConsultationParams(search);
      if (typeof consultationParams === "string") return json({ error: consultationParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawCalls, error: callsError },
      ] = await Promise.all([
        db
          .from("acuity_sync_state")
          .select("last_refreshed_at, backfilled_from, backfill_complete")
          .eq("id", true)
          .maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_analytics_consultations"),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (callsError) throw new Error(`Failed to read free consultations: ${callsError.code}`);

      const calls = parseConsultationRows(rawCalls);
      const report = consultationReport({
        calls,
        histories: buildHistories(parseSessionRows(rawSessions)),
        params: consultationParams,
        now: startedAt,
      });
      console.log("admin-analytics consultations", { calls: calls.length, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: {
          lastRefreshedAt: acuityState.last_refreshed_at,
          historyComplete: acuityState.backfill_complete,
          historyFrom: acuityState.backfilled_from,
        },
        params: consultationParams,
        ...report,
      });
    }

    // Churn tab: paid therapy clients who went 30 days with nothing booked,
    // from the Acuity copy plus the outcomes staff recorded.
    if (search.get("action") === "churn" || search.get("action") === "churn-customers") {
      const churnParams = parseChurnParams(search);
      if (typeof churnParams === "string") return json({ error: churnParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawCalendars, error: calendarsError },
        rawFollowups,
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at, backfill_complete, backfilled_from").eq("id", true).maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_analytics_calendars"),
        fetchFollowups(db),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (calendarsError) throw new Error(`Failed to read calendars: ${calendarsError.code}`);

      const histories = buildHistories(parseSessionRows(rawSessions));
      const followups = parseFollowups(rawFollowups ?? []);
      const calendars = parseCalendars(rawCalendars);

      if (search.get("action") === "churn-customers") {
        const { entries } = entriesIn(therapyHistories(histories), churnParams.range, followups, startedAt);
        const listed = entries.filter((e) => e.check.status === "churned" || e.check.status === "paused");
        const details = await fetchAppointments(db, listed.map((e) => e.session.id));
        const names = new Map(calendars.map((c) => [c.id, c.name]));
        const customers = listed.map((e) => {
          const row = details.get(e.session.id);
          const name = [row?.first_name, row?.last_name].map((p) => (p ?? "").trim()).filter(Boolean).join(" ");
          return {
            customerKey: e.customerKey,
            name: name || null,
            email: normalizeEmail(row?.email),
            phone: row?.phone ?? null,
            lastSessionAt: row?.datetime ?? new Date(e.session.at).toISOString(),
            sessionType: row?.type ?? null,
            service: e.service,
            calendarId: e.session.calendarId,
            therapist: e.session.calendarId === null ? null : (names.get(e.session.calendarId) ?? null),
            sessionNumber: e.sessionNumber,
            status: e.check.status,
            churnedOn: e.check.churnedOn,
            reasons: e.check.reasons,
            nextSessionAt: e.check.cameBackAt === null ? null : new Date(e.check.cameBackAt).toISOString(),
          };
        });
        console.log("admin-analytics churn-customers", { rows: customers.length, durationMs: Date.now() - startedAt });
        return json({ generatedAt: new Date(startedAt).toISOString(), range: churnParams.range, customers });
      }

      const report = churnReport({ histories, followups, calendars, params: churnParams, now: startedAt });
      console.log("admin-analytics churn", { clients: report.totals.active, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: {
          lastRefreshedAt: acuityState.last_refreshed_at,
          historyComplete: acuityState.backfill_complete,
          historyFrom: acuityState.backfilled_from,
          reasonsAvailable: rawFollowups !== null,
        },
        params: churnParams,
        ...report,
      });
    }

    // Lifetime value page: what each month's new clients are worth 6, 12 and 24 months on.
    if (search.get("action") === "ltv") {
      const ltvParams = parseLtvParams(search);
      if (typeof ltvParams === "string") return json({ error: ltvParams }, 400);
      const startedAt = Date.now();
      const months = ltvMonths(ltvParams.count, startedAt);
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: paymentsState, error: paymentsStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawPayments, error: paymentsError },
        { data: rawDays, error: daysError },
        { data: rawPay, error: payError },
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at, backfill_complete, backfilled_from").eq("id", true).maybeSingle(),
        db
          .from("stripe_payments_sync_state")
          .select("last_refreshed_at, backfilled_from, backfill_complete")
          .eq("id", true)
          .maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_stripe_payments"),
        db.rpc("admin_marketing_daily", { p_from: months[0], p_to: dublinDate(startedAt) }),
        db.from("therapist_pay").select("calendar_id, pay_per_session"),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (paymentsStateError) throw new Error(`Failed to read payments sync state: ${paymentsStateError.code}`);
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (daysError) throw new Error(`Failed to read marketing figures: ${daysError.code}`);
      if (payError && payError.code !== "42P01") throw new Error(`Failed to read therapist pay: ${payError.code}`);
      // Without the Stripe copy the page still shows sessions; cash stays blank.
      const paymentsReady = !!paymentsState?.last_refreshed_at && !paymentsError;
      const paymentsFrom = !paymentsReady
        ? "9999-12-31"
        : paymentsState.backfill_complete
          ? null
          : (paymentsState.backfilled_from as string | null)?.slice(0, 10) ?? null;

      const report = ltvReport({
        histories: buildHistories(parseSessionRows(rawSessions)),
        payments: paymentsReady ? parsePaymentRows(rawPayments) : [],
        days: parseMarketingRows(rawDays),
        params: ltvParams,
        now: startedAt,
        pay: parsePayRows(rawPay),
        paymentsFrom,
      });
      console.log("admin-analytics ltv", { cohorts: report.cohorts.length, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: {
          lastRefreshedAt: acuityState.last_refreshed_at,
          historyComplete: acuityState.backfill_complete,
          historyFrom: acuityState.backfilled_from,
          paymentsRefreshedAt: paymentsReady ? paymentsState.last_refreshed_at : null,
          paymentsFrom: paymentsReady ? paymentsFrom : null,
          paymentsReady,
        },
        params: ltvParams,
        ...report,
      });
    }

    // Not booked back page: clients who didn't book again within 24 hours.
    if (search.get("action") === "not-booked") {
      const params = parseNotBookedParams(search);
      if (typeof params === "string") return json({ error: params }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawCalendars, error: calendarsError },
        bundleSessionIds,
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at, backfill_complete").eq("id", true).maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_analytics_calendars"),
        fetchBundleSessionIds(db),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (calendarsError) throw new Error(`Failed to read calendars: ${calendarsError.code}`);

      const histories = buildHistories(parseSessionRows(rawSessions));
      const report = notBookedReport({
        histories,
        calendars: parseCalendars(rawCalendars),
        bundleSessionIds,
        params,
        now: startedAt,
      });
      const sessionIds = report.rows.map((r) => r.sessionId);
      const [details, checkins] = await Promise.all([
        fetchAppointments(db, sessionIds),
        fetchCheckins(db, sessionIds, params.range),
      ]);
      const checkinBySession = new Map(checkins.map((c) => [c.sessionId, c]));
      const clients = report.rows.map((r) => {
        const row = details.get(r.sessionId);
        const name = [row?.first_name, row?.last_name].map((p) => (p ?? "").trim()).filter(Boolean).join(" ");
        const checkin = checkinBySession.get(r.sessionId);
        return {
          ...r,
          name: name || null,
          email: normalizeEmail(row?.email),
          phone: row?.phone ?? null,
          sessionType: row?.type ?? null,
          checkin: checkin ? checkinView(checkin) : null,
        };
      });
      const checkinTotals = checkinSummary({
        records: checkins,
        histories,
        range: params.range,
        calendarId: params.calendarId,
        now: startedAt,
      });
      console.log("admin-analytics not-booked", { rows: clients.length, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: { lastRefreshedAt: acuityState.last_refreshed_at, historyComplete: acuityState.backfill_complete },
        ...report,
        rows: clients,
        checkins: checkinTotals,
      });
    }

    // Therapists page: each therapist's retention, churn and sessions per client.
    if (search.get("action") === "therapists") {
      const statsParams = parseTherapistStatsParams(search);
      if (typeof statsParams === "string") return json({ error: statsParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawCalendars, error: calendarsError },
        { data: rawPay, error: payError },
        rawFollowups,
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at, backfill_complete, backfilled_from").eq("id", true).maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_analytics_calendars"),
        db.from("therapist_pay").select("calendar_id, pay_per_session"),
        fetchFollowups(db),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (calendarsError) throw new Error(`Failed to read calendars: ${calendarsError.code}`);
      if (payError && payError.code !== "42P01") throw new Error(`Failed to read therapist pay: ${payError.code}`);

      const report = therapistStatsReport({
        histories: buildHistories(parseSessionRows(rawSessions)),
        followups: parseFollowups(rawFollowups ?? []),
        calendars: parseCalendars(rawCalendars),
        params: statsParams,
        now: startedAt,
        pay: parsePayRows(rawPay),
      });
      console.log("admin-analytics therapists", { therapists: report.therapists.length, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: {
          lastRefreshedAt: acuityState.last_refreshed_at,
          historyComplete: acuityState.backfill_complete,
          historyFrom: acuityState.backfilled_from,
        },
        ...report,
      });
    }

    // Cohorts page: retention of clients grouped by their first paid month.
    if (search.get("action") === "cohorts") {
      const cohortParams = parseCohortParams(search);
      if (typeof cohortParams === "string") return json({ error: cohortParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const [
        { data: acuityState, error: acuityStateError },
        { data: rawSessions, error: sessionsError },
        { data: rawCalendars, error: calendarsError },
        { data: rawCalls, error: callsError },
        bundleSessionIds,
        portalEmails,
      ] = await Promise.all([
        db.from("acuity_sync_state").select("last_refreshed_at, backfill_complete, backfilled_from").eq("id", true).maybeSingle(),
        db.rpc("admin_analytics_sessions"),
        db.rpc("admin_analytics_calendars"),
        db.rpc("admin_analytics_consultations"),
        fetchBundleSessionIds(db),
        fetchPortalEmails(db),
      ]);
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });
      if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
      if (calendarsError) throw new Error(`Failed to read calendars: ${calendarsError.code}`);
      if (callsError) throw new Error(`Failed to read free consultations: ${callsError.code}`);

      const freeCalls = new Map<string, number[]>();
      for (const call of parseConsultationRows(rawCalls)) {
        if (call.canceled) continue;
        if (!freeCalls.has(call.customerKey)) freeCalls.set(call.customerKey, []);
        freeCalls.get(call.customerKey)!.push(call.at);
      }
      const report = cohortReport({
        histories: buildHistories(parseSessionRows(rawSessions)),
        extras: { bundleSessionIds, freeCalls, portalEmails },
        calendars: parseCalendars(rawCalendars),
        params: cohortParams,
        now: startedAt,
      });
      console.log("admin-analytics cohorts", { clients: report.clients, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: {
          lastRefreshedAt: acuityState.last_refreshed_at,
          historyComplete: acuityState.backfill_complete,
          historyFrom: acuityState.backfilled_from,
        },
        params: cohortParams,
        ...report,
      });
    }

    // Period figures for the work-list pages (Hot leads, Psychiatry,
    // Assessments, Portal adoption), from the Acuity copy, for the date
    // picker's period and comparison.
    if (search.get("action") === "periods") {
      const periodsParams = parsePeriodsParams(search);
      if (typeof periodsParams === "string") return json({ error: periodsParams }, 400);
      const startedAt = Date.now();
      const db = createClient(supabaseUrl, supabaseServiceKey);
      const { data: acuityState, error: acuityStateError } = await db
        .from("acuity_sync_state")
        .select("last_refreshed_at")
        .eq("id", true)
        .maybeSingle();
      if (acuityStateError) throw new Error(`Failed to read sync state: ${acuityStateError.code}`);
      if (!acuityState?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });

      const { range, compareRange } = periodsParams;
      let totals: unknown;
      let compare: unknown;
      let joins: AdoptionJoins | undefined;
      if (periodsParams.list === "leads") {
        const { data: raw, error } = await db.rpc("admin_analytics_lead_rows");
        if (error) throw new Error(`Failed to read lead rows: ${error.code}`);
        const customers = parseLeadCustomers(raw);
        totals = leadPeriodTotals(customers, range, startedAt);
        compare = leadPeriodTotals(customers, compareRange, startedAt);
      } else if (periodsParams.list === "clinical") {
        const { data: raw, error } = await db.rpc("admin_analytics_clinical_rows");
        if (error) throw new Error(`Failed to read clinical rows: ${error.code}`);
        const rows = parseClinicalRows(raw);
        totals = clinicalPeriodTotals(rows, range, startedAt);
        compare = clinicalPeriodTotals(rows, compareRange, startedAt);
      } else {
        const [{ data: raw, error }, accounts] = await Promise.all([
          db.rpc("admin_analytics_sessions"),
          fetchPortalAccounts(db),
        ]);
        if (error) throw new Error(`Failed to read sessions: ${error.code}`);
        const histories = buildHistories(parseSessionRows(raw));
        totals = adoptionPeriodTotals(histories, accounts.emails, range, startedAt);
        compare = adoptionPeriodTotals(histories, accounts.emails, compareRange, startedAt);
        // New hub accounts per day, for the page's chart and its "All time" start.
        joins = adoptionJoins(accounts.createdAt, range);
      }
      console.log("admin-analytics periods", { list: periodsParams.list, durationMs: Date.now() - startedAt });
      return json({
        generatedAt: new Date(startedAt).toISOString(),
        data: { lastRefreshedAt: acuityState.last_refreshed_at },
        params: periodsParams,
        totals,
        compare,
        ...(joins ? { joins } : {}),
      });
    }

    const params = parseAnalyticsParams(search);
    if (typeof params === "string") return json({ error: params }, 400);

    const startedAt = Date.now();
    const now = startedAt;
    const db = createClient(supabaseUrl, supabaseServiceKey);

    const { data: state, error: stateError } = await db
      .from("acuity_sync_state")
      .select("last_refreshed_at, backfilled_from, backfill_complete")
      .eq("id", true)
      .maybeSingle();
    if (stateError) throw new Error(`Failed to read sync state: ${stateError.code}`);
    // The client shows `error` as the message; 200 so it reaches it.
    if (!state?.last_refreshed_at) return json({ error: NOT_BUILT_MESSAGE });

    const { data: raw, error: rowsError } = await db.rpc("admin_analytics_sessions");
    if (rowsError) throw new Error(`Failed to read sessions: ${rowsError.code}`);
    const histories = buildHistories(parseSessionRows(raw), params.filters);
    const minGapDays = returningMinGapDays(params.returning);

    if (search.get("action") === "customers") {
      const segment = search.get("segment") as CustomerSegment;
      if (!CUSTOMER_SEGMENTS.includes(segment)) return json({ error: "Unknown segment" }, 400);

      const members = segmentMembers(histories, params.range, params.basis, segment, now, minGapDays);
      const ids = [...new Set(members.flatMap((m) => [m.sessionId, m.firstSessionId]))];
      const [details, portalEmails] = await Promise.all([fetchAppointments(db, ids), fetchPortalEmails(db)]);

      const customers = members.map((member) => {
        const row = details.get(member.sessionId);
        const first = details.get(member.firstSessionId);
        const email = normalizeEmail(row?.email ?? first?.email);
        const name = [row?.first_name, row?.last_name].map((p) => (p ?? "").trim()).filter(Boolean).join(" ");
        return {
          customerKey: member.customerKey,
          name: name || null,
          email,
          phone: row?.phone ?? first?.phone ?? null,
          firstSessionAt: first?.datetime ?? new Date(member.firstSessionAt).toISOString(),
          sessionAt: row?.datetime ?? null,
          sessionType: row?.type ?? null,
          bookedBy: bookedBy(row),
          portalAccount: email ? portalEmails.has(email) : null,
          progressionFrom: member.progressionFrom,
        };
      });

      console.log("admin-analytics customers", { segment, rows: customers.length, durationMs: Date.now() - startedAt });
      return json({ generatedAt: new Date(now).toISOString(), segment, range: params.range, customers });
    }

    const compare = params.compareRange;
    const [{ count: pendingChecks, error: pendingError }, { data: rawCalendars, error: calendarsError }] =
      await Promise.all([
        db
          .from("acuity_appointments")
          .select("id", { count: "exact", head: true })
          .is("details_fetched_at", null)
          .eq("canceled", false)
          .in("kind", ["therapy", "intro", "assessment"]),
        db.rpc("admin_analytics_calendars"),
      ]);
    if (pendingError) throw new Error(`Failed to count lookups: ${pendingError.code}`);
    if (calendarsError) throw new Error(`Failed to read calendars: ${calendarsError.code}`);

    const body = {
      generatedAt: new Date(now).toISOString(),
      data: {
        lastRefreshedAt: state.last_refreshed_at,
        historyComplete: state.backfill_complete,
        historyFrom: state.backfilled_from,
        pendingBookedByChecks: pendingChecks ?? 0,
        calendars: parseCalendars(rawCalendars),
      },
      params: { ...params, compareRange: compare, returningMinGapDays: minGapDays },
      progression: {
        totals: progressionTotals(histories, params.range, now, params.windowDays),
        compare: progressionTotals(histories, compare, now, params.windowDays),
        series: progressionSeries(histories, params.range, params.groupBy, now, params.windowDays),
      },
      customers: {
        totals: customerTotals(histories, params.range, params.basis, minGapDays),
        compare: customerTotals(histories, compare, params.basis, minGapDays),
        series: customerSeries(histories, params.range, params.groupBy, params.basis, minGapDays),
      },
    };

    console.log("admin-analytics summary", {
      customers: histories.length,
      periods: body.progression.series.length,
      durationMs: Date.now() - startedAt,
    });
    return json(body);
  } catch (error) {
    // Messages here are built without client data.
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    console.error("admin-analytics failed:", message);
    return json({ error: message }, 500);
  }
});
