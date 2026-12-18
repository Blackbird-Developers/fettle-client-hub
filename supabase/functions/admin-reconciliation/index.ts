// admin-reconciliation: the admin "Reconciliation" page, which checks every
// booked session against Stripe (paid, still in time, past the 48-hour
// deadline, or held and never paid), and the Cancel / Reschedule actions on
// the Live page's "not paid" list.
//
//   GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD
//        → ReconciliationResponse (logic.ts): every session in the range with
//          its status, the year overview by month, and how fresh the copies
//          are. Defaults to the overview's 13 months up to 60 days ahead.
//   POST { action: "slots", appointmentId, date? }
//        → { dates } open in the next 4 weeks, or { times } on `date`, for the
//          session's therapist and type
//   POST { action: "reschedule", appointmentId, datetime, emailClient }
//   POST { action: "cancel", appointmentId, emailClient, reason? }
//        → change the booking in Acuity and log it in admin_activity
//
// Reads the copies (acuity_appointments, stripe_payments) through
// admin_reconciliation_data(); Acuity itself only for the actions.
//
// Admin-only: the caller's JWT and admin role are checked first. Acuity and
// service-role keys stay server-side.
//
// PRIVACY: responses carry client names, emails and phones for admins; logs
// stay counts-only.
//
// DEPLOY: imports ../admin-customer-insights, ../admin-receipts,
// ../admin-bundles and ../acuity-appointments-mirror logic, so deploy with the
// Supabase CLI (`supabase functions deploy admin-reconciliation`), which
// bundles them. Needs the payment_reconciliation migration first.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { addDays, customerKey, toDateString } from "../admin-customer-insights/logic.ts";
import {
  type ReconciliationResponse,
  OVERVIEW_MONTHS,
  monthOf,
  monthlyTotals,
  monthsUpTo,
  parseReconData,
  reconcile,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Sessions before the range that matching still looks at, so earlier payments go to earlier sessions. */
const CONTEXT_DAYS = 150;
/** Payments before the first session looked at (a booking can be made months ahead). */
const PAYMENT_CONTEXT_DAYS = 180;
const MAX_RANGE_DAYS = 800;
const DEFAULT_AHEAD_DAYS = 60;
const SLOT_DAYS = 28;
const CACHE_MS = 60_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const iso = (ms: number) => new Date(ms).toISOString();
const later = (a: string | null | undefined, b: string | null | undefined) =>
  !a ? b ?? null : !b ? a : a > b ? a : b;

let cache: { key: string; at: number; body: ReconciliationResponse } | null = null;

async function loadReport(from: string, to: string): Promise<ReconciliationResponse> {
  const key = `${from}|${to}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.body;

  const now = Date.now();
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const contextFrom = addDays(from, -CONTEXT_DAYS);
  const [{ data, error }, acuityState, stripeState] = await Promise.all([
    db.rpc("admin_reconciliation_data", {
      p_from: `${contextFrom}T00:00:00Z`,
      p_to: `${addDays(to, 2)}T00:00:00Z`,
      p_pay_from: `${addDays(contextFrom, -PAYMENT_CONTEXT_DAYS)}T00:00:00Z`,
      p_pay_to: iso(now + 60_000),
    }),
    db.from("acuity_sync_state").select("last_refreshed_at, payments_filled_from").eq("id", true).maybeSingle(),
    db
      .from("stripe_payments_sync_state")
      .select("last_refreshed_at, recent_refreshed_at, appointments_filled_from")
      .eq("id", true)
      .maybeSingle(),
  ]);
  if (error) throw new Error(`admin_reconciliation_data failed: ${error.code}`);

  const { appointments, payments } = parseReconData(data);
  const all = reconcile(appointments, payments, now);
  // Sessions in the range, by Dublin date (the copy holds UTC times).
  const dublinDate = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Europe/Dublin" });
  const rows = all.filter((row) => {
    const date = dublinDate(row.at);
    return date >= from && date <= to;
  });
  const months = monthlyTotals(rows, monthsUpTo(monthOf(now), OVERVIEW_MONTHS)).filter(
    (m) => m.month >= from.slice(0, 7)
  );
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const paymentsWithoutEmail = payments.filter((p) => p.email === null && p.created >= fromMs).length;

  const acuityFilledFrom = acuityState.data?.payments_filled_from ?? null;
  const stripeFilledFrom = stripeState.data?.appointments_filled_from ?? null;
  const body: ReconciliationResponse = {
    generatedAt: iso(now),
    from,
    to,
    rows,
    months,
    freshness: {
      acuityAt: acuityState.data?.last_refreshed_at ?? null,
      stripeAt: later(stripeState.data?.last_refreshed_at, stripeState.data?.recent_refreshed_at),
      // Null once the refill has reached the start of the range.
      acuityFilledFrom: acuityFilledFrom && acuityFilledFrom > addDays(from, -CONTEXT_DAYS) ? acuityFilledFrom : null,
      stripeFilledFrom: stripeFilledFrom && stripeFilledFrom > addDays(from, -CONTEXT_DAYS) ? stripeFilledFrom : null,
    },
    paymentsWithoutEmail,
  };
  console.log("admin-reconciliation report", {
    appointments: appointments.length,
    payments: payments.length,
    rows: rows.length,
    durationMs: Date.now() - now,
  });
  cache = { key, at: Date.now(), body };
  return body;
}

// ---------------------------------------------------------------------------
// Actions on one booking
// ---------------------------------------------------------------------------

interface AcuityBooking {
  id: number;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  datetime: string;
  type?: string | null;
  appointmentTypeID?: number | null;
  calendar?: string | null;
  calendarID?: number | null;
  canceled?: boolean | null;
}

class ActionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

async function acuity<T>(auth: string, path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T | null; text: string }> {
  const response = await fetch(`${ACUITY_API_BASE}${path}`, {
    ...init,
    headers: { Authorization: auth, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await response.text();
  let body: T | null = null;
  try {
    body = text ? (JSON.parse(text) as T) : null;
  } catch {
    body = null;
  }
  return { ok: response.ok, status: response.status, body, text };
}

/** The booking, if it can still be changed: not cancelled and not started. */
async function changeableBooking(auth: string, appointmentId: unknown): Promise<AcuityBooking> {
  const id = Number(appointmentId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ActionError("Missing appointment.");
  const result = await acuity<AcuityBooking>(auth, `/appointments/${id}`);
  if (result.status === 404) throw new ActionError("That booking wasn't found in Acuity.", 404);
  if (!result.ok || !result.body) throw new ActionError("Couldn't read the booking from Acuity. Try again.", 502);
  if (result.body.canceled) throw new ActionError("This session is already cancelled in Acuity.", 409);
  if (Date.parse(result.body.datetime) <= Date.now()) {
    throw new ActionError("This session has already started, so it can't be changed here.", 409);
  }
  return result.body;
}

const clientName = (b: AcuityBooking) => [b.firstName, b.lastName].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || null;

async function logActivity(
  actor: { id: string; email: string | null },
  action: "appointment.cancelled" | "appointment.rescheduled",
  booking: AcuityBooking,
  details: Record<string, unknown>
) {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error } = await db.from("admin_activity").insert({
    actor_id: actor.id,
    actor_email: actor.email,
    action,
    customer_key: customerKey(booking).slice(0, 320),
    customer_name: clientName(booking)?.slice(0, 200) ?? null,
    details: {
      appointment_id: booking.id,
      session_at: iso(Date.parse(booking.datetime)),
      therapist: booking.calendar ?? null,
      type: booking.type ?? null,
      ...details,
    },
    source_ref: `acuity:${action}:${booking.id}:${Date.now()}`,
  });
  // The change already happened in Acuity; a missing log line mustn't hide that.
  if (error) console.error("admin-reconciliation: activity log failed", { code: error.code });
}

async function handleAction(auth: string, actor: { id: string; email: string | null }, body: Record<string, unknown>) {
  const action = body.action;
  const emailClient = body.emailClient !== false;

  if (action === "slots") {
    const booking = await changeableBooking(auth, body.appointmentId);
    if (!booking.appointmentTypeID || !booking.calendarID) throw new ActionError("This booking has no therapist or type in Acuity.");
    const base = `appointmentTypeID=${booking.appointmentTypeID}&calendarID=${booking.calendarID}`;
    if (typeof body.date === "string") {
      if (!DATE_PATTERN.test(body.date)) throw new ActionError("Pick a date.");
      const result = await acuity<{ time?: string }[]>(auth, `/availability/times?${base}&date=${body.date}`);
      if (!result.ok) throw new ActionError("Couldn't read the open times from Acuity.", 502);
      return { times: (result.body ?? []).map((t) => t.time).filter((t): t is string => typeof t === "string") };
    }
    const today = toDateString(Date.now());
    const last = addDays(today, SLOT_DAYS);
    const months = [...new Set([today.slice(0, 7), last.slice(0, 7)])];
    const dates: string[] = [];
    for (const month of months) {
      const result = await acuity<{ date?: string }[]>(auth, `/availability/dates?${base}&month=${month}`);
      if (!result.ok) throw new ActionError("Couldn't read the open dates from Acuity.", 502);
      for (const d of result.body ?? []) if (d.date && d.date >= today && d.date <= last) dates.push(d.date);
    }
    return { dates: [...new Set(dates)].sort() };
  }

  if (action === "reschedule") {
    const booking = await changeableBooking(auth, body.appointmentId);
    const datetime = String(body.datetime ?? "");
    const newMs = Date.parse(datetime);
    if (!datetime || Number.isNaN(newMs)) throw new ActionError("Pick a new time.");
    if (newMs <= Date.now()) throw new ActionError("Pick a time in the future.");
    // Without admin=true Acuity checks the new time is still free.
    const result = await acuity<AcuityBooking>(
      auth,
      `/appointments/${booking.id}/reschedule?noEmail=${emailClient ? "false" : "true"}`,
      { method: "PUT", body: JSON.stringify({ datetime, calendarID: booking.calendarID }) }
    );
    if (!result.ok || !result.body) {
      const taken = /not available|no longer available|already booked|conflict/i.test(result.text);
      console.error("admin-reconciliation: reschedule failed", { status: result.status });
      throw new ActionError(
        taken ? "That time is no longer free. Pick another." : "Acuity didn't move the session. Try again, or move it in Acuity.",
        taken ? 409 : 502
      );
    }
    await logActivity(actor, "appointment.rescheduled", booking, {
      new_at: iso(Date.parse(result.body.datetime)),
      client_emailed: emailClient,
    });
    cache = null;
    return { ok: true, datetime: result.body.datetime };
  }

  if (action === "cancel") {
    const booking = await changeableBooking(auth, body.appointmentId);
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    // admin=true: staff can cancel inside the window clients can't.
    const result = await acuity<AcuityBooking>(
      auth,
      `/appointments/${booking.id}/cancel?admin=true&noEmail=${emailClient ? "false" : "true"}`,
      { method: "PUT", body: JSON.stringify(reason ? { cancelNote: reason } : {}) }
    );
    if (!result.ok) {
      console.error("admin-reconciliation: cancel failed", { status: result.status });
      throw new ActionError("Acuity didn't cancel the session. Try again, or cancel it in Acuity.", 502);
    }
    await logActivity(actor, "appointment.cancelled", booking, {
      reason: reason || "Not paid",
      client_emailed: emailClient,
    });
    cache = null;
    return { ok: true };
  }

  throw new ActionError("Unknown action.");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization header" }, 401);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);
    const { data: isAdmin, error: roleError } = await supabase.rpc("has_role", { check_role: "admin" });
    if (roleError || !isAdmin) return json({ error: "Forbidden: Admin access required" }, 403);

    if (req.method === "POST") {
      const acuityUserId = Deno.env.get("ACUITY_USER_ID");
      const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
      if (!acuityUserId || !acuityApiKey) return json({ error: "Acuity credentials not configured" }, 500);
      const body = await req.json().catch(() => ({}));
      try {
        const result = await handleAction(
          `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`,
          { id: user.id, email: user.email ?? null },
          body && typeof body === "object" ? body : {}
        );
        return json(result);
      } catch (error) {
        if (error instanceof ActionError) return json({ error: error.message }, error.status);
        throw error;
      }
    }

    const url = new URL(req.url);
    const today = toDateString(Date.now());
    const firstMonth = monthsUpTo(monthOf(Date.now()), OVERVIEW_MONTHS)[0];
    const from = url.searchParams.get("from") ?? `${firstMonth}-01`;
    const to = url.searchParams.get("to") ?? addDays(today, DEFAULT_AHEAD_DAYS);
    if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to) || from > to) {
      return json({ error: "from and to must be dates, from first" }, 400);
    }
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_RANGE_DAYS) {
      return json({ error: "That range is too long." }, 400);
    }
    return json(await loadReport(from, to));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("admin-reconciliation failed", { error: message.slice(0, 200) });
    return json({ error: "Couldn't load the reconciliation. Try again shortly." }, 500);
  }
});
