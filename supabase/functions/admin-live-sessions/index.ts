// admin-live-sessions: data for the admin "Live sessions" page: client
// sessions happening now, starting soon or ended in the last day, and whether
// each client has their next one booked.
//
// Reads Acuity directly rather than the hub's mirror, which can be hours old.
// Fettle has a few hundred bookings ahead at most, so one request covers it.
// The page asks every minute from every open admin tab, so the answer is kept
// in memory for CACHE_MS and shared.
//
// Admin-only: the caller's JWT and admin role are checked before any client
// data is read, cached or not. Acuity and service-role keys stay server-side.
//
// PRIVACY: responses contain client names, emails and phones for admins, but
// logs must stay counts-only: never log names, emails, phones or appointments.
// The rules live in ./logic.ts (tested).
//
// DEPLOY: imports ../admin-customer-insights/logic.ts, so deploy with the
// Supabase CLI (`supabase functions deploy admin-live-sessions`), which bundles it.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  type AcuityAppointment,
  addDays,
  customerKey,
  fetchAppointmentsInWindows,
  isSession,
  toDateString,
} from "../admin-customer-insights/logic.ts";
import { type LiveSessionsResponse, buildLiveSessions } from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
const WINDOW_LIMIT = 500;
/** Covers sessions that ended in the last 24 hours, in any time zone. */
const PAST_DAYS = 2;
/** How far ahead to look for a client's next session. */
const FUTURE_DAYS = 180;
const CACHE_MS = 20_000;
const PAGE = 1000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

let cached: { at: number; body: LiveSessionsResponse } | null = null;
let loading: Promise<LiveSessionsResponse> | null = null;

/** The latest answer, shared by requests that arrive together or within CACHE_MS. */
function liveSessions(acuityAuth: string): Promise<LiveSessionsResponse> {
  if (cached && Date.now() - cached.at < CACHE_MS) return Promise.resolve(cached.body);
  loading ??= load(acuityAuth)
    .then((body) => {
      cached = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

async function load(acuityAuth: string): Promise<LiveSessionsResponse> {
  const now = Date.now();
  const from = addDays(toDateString(now), -PAST_DAYS);
  let acuityRequests = 0;

  // Retries rate limits and server errors, then gives up: the page asks again
  // in a minute anyway. Errors carry only the status.
  async function acuityAppointments(minDate: string, maxDate: string): Promise<AcuityAppointment[]> {
    const params = new URLSearchParams({ minDate, maxDate, max: String(WINDOW_LIMIT), excludeForms: "true" });
    for (let attempt = 0; ; attempt++) {
      acuityRequests++;
      const response = await fetch(`${ACUITY_API_BASE}/appointments?${params}`, {
        headers: { Authorization: acuityAuth, "Content-Type": "application/json" },
      });
      if (response.ok) return await response.json();
      const retryable = response.status === 429 || response.status >= 500;
      await response.body?.cancel();
      if (!retryable || attempt >= 2) throw new Error(`Acuity API error: ${response.status}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }

  const { appointments, incompleteDates } = await fetchAppointmentsInWindows(
    acuityAppointments,
    from,
    addDays(toDateString(now), FUTURE_DAYS),
    { limit: WINDOW_LIMIT, chunkDays: PAST_DAYS + FUTURE_DAYS + 1, concurrency: 2 }
  );

  const upTo = addDays(toDateString(now), 2);
  const keys = new Set(
    appointments.filter((a) => isSession(a) && a.datetime.slice(0, 10) < upTo).map(customerKey)
  );
  const earlier = await earlierTherapyCounts([...keys], from);
  const sessions = buildLiveSessions(appointments, earlier, now);

  console.log("admin-live-sessions refreshed", {
    appointments: appointments.length,
    sessions: sessions.length,
    sessionNumbers: earlier !== null,
    incompleteDates: incompleteDates.length,
    acuityRequests,
    durationMs: Date.now() - now,
  });
  return { generatedAt: new Date(now).toISOString(), sessions, incompleteDates };
}

/**
 * Therapy sessions each client had before `before`, from the Acuity mirror.
 * Sessions from that date on come from Acuity itself, so a mirror that is a
 * few hours behind doesn't matter. Null if it can't be read: the page then
 * leaves session numbers out rather than failing.
 */
async function earlierTherapyCounts(keys: string[], before: string): Promise<Map<string, number> | null> {
  const counts = new Map<string, number>();
  if (keys.length === 0) return counts;
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db
      .from("acuity_appointments")
      .select("customer_key")
      .in("customer_key", keys)
      .eq("kind", "therapy")
      .eq("canceled", false)
      .lt("datetime", `${before}T00:00:00Z`)
      .order("id")
      .range(offset, offset + PAGE - 1);
    if (error) {
      console.error("admin-live-sessions: session numbers unavailable", { code: error.code });
      return null;
    }
    for (const row of data ?? []) counts.set(row.customer_key, (counts.get(row.customer_key) ?? 0) + 1);
    if (!data || data.length < PAGE) return counts;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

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

    const acuityUserId = Deno.env.get("ACUITY_USER_ID");
    const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
    if (!acuityUserId || !acuityApiKey) return json({ error: "Acuity credentials not configured" }, 500);

    return json(await liveSessions(`Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("admin-live-sessions failed", { error: message.slice(0, 200) });
    return json({ error: "Couldn't get the live sessions from Acuity. Trying again shortly." }, 502);
  }
});
