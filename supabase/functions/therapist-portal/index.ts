// therapist-portal — data for the therapist area (/therapist).
//
// Who may call it: a signed-in user whose account an admin has linked to an
// Acuity calendar (public.therapist_accounts). Every answer is about that one
// calendar only: Acuity is asked for that calendar's bookings, and
// logic.ts drops anything from another calendar as a second check.
//
// Actions (GET):
//   ?action=me                          the linked calendar
//   ?action=schedule&from=&to=          bookings between two dates (YYYY-MM-DD)
//   ?action=client&appointment=<id>     sessions with that booking's client
//
// PRIVACY: answers hold client names and booking form answers, never client
// email addresses or phone numbers (see logic.ts). Requests name bookings,
// not clients. Logs stay counts-only: never log names, emails, phones, form
// answers or booking ids.
//
// DEPLOY: imports ../admin-customer-insights/logic.ts and ../_shared, so
// deploy with the Supabase CLI, which bundles them.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { forbidden, getCaller, unauthorized } from "../_shared/auth.ts";
import { customerKey } from "../admin-customer-insights/logic.ts";
import {
  type MirrorSessionRow,
  type PortalAcuityAppointment,
  buildClientHistory,
  buildSchedule,
  parseAppointmentId,
  parseRange,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
/** Bookings per Acuity request; a therapist has far fewer in 62 days. */
const ACUITY_MAX = 500;
const MIRROR_PAGE = 1000;
// No email or phone: therapists never get them (see logic.ts).
const MIRROR_COLUMNS = "id, customer_key, datetime, canceled, kind, type, first_name, last_name";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized(corsHeaders);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey);

    const { data: link, error: linkError } = await admin
      .from("therapist_accounts")
      .select("calendar_id, calendar_name")
      .eq("user_id", caller.userId)
      .maybeSingle();
    if (linkError) {
      console.error("therapist-portal: link lookup failed", linkError.code ?? "");
      return json({ error: "Could not check your therapist access." }, 500);
    }
    if (!link) {
      return forbidden(corsHeaders, "This account isn't set up for the therapist area.");
    }
    const calendarId = Number(link.calendar_id);
    const calendarName: string | null = link.calendar_name ?? null;

    const params = new URL(req.url).searchParams;
    const action = params.get("action");

    // Every mirror row for this calendar (optionally one client), paged so
    // nothing is cut off at the API's row limit.
    async function mirrorRows(filter: { keys?: string[]; key?: string }): Promise<MirrorSessionRow[]> {
      const rows: MirrorSessionRow[] = [];
      for (let from = 0; ; from += MIRROR_PAGE) {
        let query = admin
          .from("acuity_appointments")
          .select(MIRROR_COLUMNS)
          .eq("calendar_id", calendarId)
          .order("id", { ascending: true })
          .range(from, from + MIRROR_PAGE - 1);
        if (filter.key) query = query.eq("customer_key", filter.key);
        if (filter.keys) query = query.in("customer_key", filter.keys);
        const { data, error } = await query;
        if (error) throw new Error(`mirror read failed ${error.code ?? ""}`);
        rows.push(...((data ?? []) as MirrorSessionRow[]));
        if (!data || data.length < MIRROR_PAGE) return rows;
      }
    }

    // The client key of one of this calendar's bookings, from the mirror.
    // Null when the booking isn't on this calendar or isn't mirrored yet.
    async function mirrorClientKey(appointmentId: number): Promise<string | null> {
      const { data, error } = await admin
        .from("acuity_appointments")
        .select("customer_key")
        .eq("id", appointmentId)
        .eq("calendar_id", calendarId)
        .maybeSingle();
      if (error) throw new Error(`mirror read failed ${error.code ?? ""}`);
      return data?.customer_key ?? null;
    }

    switch (action) {
      case "me":
        return json({ calendarId, calendarName });

      case "schedule": {
        const range = parseRange(params.get("from"), params.get("to"));
        if (!range.ok) return json({ error: range.error }, 400);
        const { from, to } = range;

        const acuityUserId = Deno.env.get("ACUITY_USER_ID");
        const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
        if (!acuityUserId || !acuityApiKey) {
          return json({ error: "Acuity credentials not configured" }, 500);
        }
        const acuityAuth = `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`;

        // Retries rate limits and server errors. Errors carry only the status.
        async function acuityAppointments(canceled: boolean): Promise<PortalAcuityAppointment[]> {
          const query = new URLSearchParams({
            calendarID: String(calendarId),
            minDate: from,
            maxDate: to,
            max: String(ACUITY_MAX),
          });
          if (canceled) query.set("canceled", "true");
          for (let attempt = 0; ; attempt++) {
            const response = await fetch(`${ACUITY_API_BASE}/appointments?${query}`, {
              headers: { Authorization: acuityAuth, "Content-Type": "application/json" },
            });
            if (response.ok) return await response.json();
            const retryable = response.status === 429 || response.status >= 500;
            await response.body?.cancel();
            if (!retryable || attempt >= 2) throw new Error(`Acuity API error: ${response.status}`);
            await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
          }
        }

        const [active, cancelled] = await Promise.all([acuityAppointments(false), acuityAppointments(true)]);
        const live = [...active, ...cancelled];
        const keys = [...new Set(live.map((appt) => customerKey(appt)))];
        const history = keys.length > 0 ? await mirrorRows({ keys }) : [];
        const schedule = buildSchedule({
          calendarId,
          calendarName,
          from,
          to,
          live,
          mirrorRows: history,
        });
        console.log("therapist-portal schedule", {
          sessions: schedule.sessions.length,
          historyRows: history.length,
          truncated: active.length >= ACUITY_MAX || cancelled.length >= ACUITY_MAX,
        });
        return json(schedule);
      }

      case "client": {
        // Asked for by booking: the client key holds their email or phone.
        const appointmentId = parseAppointmentId(params.get("appointment"));
        if (appointmentId === null) return json({ error: "Unknown session." }, 400);
        const key = await mirrorClientKey(appointmentId);
        if (!key) return json({ error: "No sessions with this client yet." }, 404);
        const rows = await mirrorRows({ key });
        const history = buildClientHistory(rows, key, Date.now());
        if (!history) return json({ error: "No sessions with this client." }, 404);
        console.log("therapist-portal client", { sessions: history.sessions.length });
        return json(history);
      }

      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (error) {
    console.error("therapist-portal error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Something went wrong loading your sessions. Please try again." }, 500);
  }
});
