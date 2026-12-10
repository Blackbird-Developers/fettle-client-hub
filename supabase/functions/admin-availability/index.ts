// admin-availability: therapist availability over time, next to the booking
// funnel and bookings (logic.ts explains the figures).
//
// Two callers:
//   - The scheduled job (.github/scripts/snapshot-availability.mjs, POST with
//     x-cron-secret), one step at a time so each call stays short:
//       { step: "plan" }                      → { takenAt, sources, perStep }
//       { step: "snapshot", takenAt, sources } → counts open times in Acuity
//                                                and saves availability_snapshots rows
//   - The admin Availability page (GET with an admin's token):
//       ?from=YYYY-MM-DD&to=YYYY-MM-DD&service=all|individual|couples|youth|psychologist
// Only counts reach the logs, never client data.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { TherapistRow } from "../_shared/therapists.ts";
import { mapWithConcurrency } from "../admin-customer-insights/logic.ts";
import { dublinDate, parseSessionRows } from "../admin-analytics/logic.ts";
import { parseFunnelRows, queryBounds } from "../admin-analytics/funnel.ts";
import {
  type SlotSource,
  type SnapshotRow,
  RETENTION_DAYS,
  availabilityReport,
  availabilitySources,
  datesToFetch,
  isSlotSource,
  monthsToSearch,
  parseAvailabilityParams,
  parseSnapshotRows,
  searchDone,
  summariseSlots,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
/** Sources per "snapshot" call (each is ~3–17 Acuity requests). */
const SOURCES_PER_STEP = 6;
/** Acuity requests in flight at once; clients booking share Acuity's limit. */
const ACUITY_CONCURRENCY = 3;
const PAGE = 1000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function fetchSnapshots(db: SupabaseClient, fromDay: string): Promise<SnapshotRow[]> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("availability_snapshots")
      .select("taken_at, taken_on, therapist_id, therapist, service, calendar_id, slots_7d, slots_14d, days_open_14d, morning_14d, afternoon_14d, evening_14d, slots_by_time_14d, first_slot_at, error")
      .gte("taken_on", fromDay)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Failed to read snapshots: ${error.code}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return parseSnapshotRows(rows);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const db = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const cronSecret = Deno.env.get("REMINDER_CRON_SECRET");
    const isCron = req.method === "POST" && Boolean(cronSecret) && req.headers.get("x-cron-secret") === cronSecret;

    // -----------------------------------------------------------------------
    // The admin page
    // -----------------------------------------------------------------------
    if (!isCron) {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) return json({ error: "Missing authorization header" }, 401);
      const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { headers: { Authorization: authHeader } } });
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) return json({ error: "Unauthorized" }, 401);
      const { data: hasAdminRole, error: roleError } = await supabase.rpc("has_role", { check_role: "admin" });
      if (roleError || !hasAdminRole) return json({ error: "Forbidden: Admin access required" }, 403);

      const params = parseAvailabilityParams(new URL(req.url).searchParams);
      if (typeof params === "string") return json({ error: params }, 400);

      const bounds = queryBounds(params.range);
      const [snapshots, first, funnel, sessions] = await Promise.all([
        // From the start of the range to now, so "latest" is always today's.
        fetchSnapshots(db, params.range.from),
        db.from("availability_snapshots").select("taken_on").order("taken_on").limit(1).maybeSingle(),
        db.rpc("admin_funnel_sessions", { p_from: bounds.from, p_to: bounds.to }),
        db.rpc("admin_analytics_sessions"),
      ]);
      if (first.error) throw new Error(`Failed to read snapshots: ${first.error.code}`);
      if (funnel.error) throw new Error(`Failed to read the funnel: ${funnel.error.code}`);
      if (sessions.error) throw new Error(`Failed to read sessions: ${sessions.error.code}`);

      const report = availabilityReport(snapshots, parseFunnelRows(funnel.data), parseSessionRows(sessions.data), params);
      return json({ ...report, trackingSince: first.data?.taken_on ?? null, generatedAt: new Date().toISOString() });
    }

    // -----------------------------------------------------------------------
    // The scheduled snapshot
    // -----------------------------------------------------------------------
    const body = await req.json().catch(() => ({}));
    const acuityUserId = Deno.env.get("ACUITY_USER_ID");
    const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
    if (!acuityUserId || !acuityApiKey) return json({ error: "Acuity credentials not configured" }, 500);
    const acuityAuth = `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`;
    let acuityRequests = 0;

    async function acuityGet<T>(path: string): Promise<T> {
      for (let attempt = 0; ; attempt++) {
        acuityRequests++;
        const response = await fetch(`${ACUITY_API_BASE}${path}`, {
          headers: { Authorization: acuityAuth, "Content-Type": "application/json" },
        });
        if (response.ok) return await response.json();
        const retryable = response.status === 429 || response.status >= 500;
        await response.body?.cancel();
        if (!retryable || attempt >= 2) throw new Error(`Acuity API error: ${response.status}`);
        await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
      }
    }

    if (body?.step === "plan") {
      const takenAt = Date.now();
      const [therapists, types] = await Promise.all([
        db.schema("fettleschema").from("therapists_duplicate").select("*"),
        acuityGet<{ id: number; private?: boolean; active?: boolean }[]>("/appointment-types"),
      ]);
      if (therapists.error) throw new Error(`Failed to read therapists: ${therapists.error.code}`);
      const publicTypeIds = new Set(
        (Array.isArray(types) ? types : []).filter((t) => !t.private && t.active !== false).map((t) => String(t.id))
      );
      const sources = availabilitySources((therapists.data ?? []) as TherapistRow[], publicTypeIds);

      // Old snapshots go once a day, with the plan.
      const cutoff = dublinDate(takenAt - RETENTION_DAYS * 86_400_000);
      const { error: purgeError } = await db.from("availability_snapshots").delete().lt("taken_on", cutoff);
      if (purgeError) console.error("admin-availability purge failed:", purgeError.code);

      console.log("admin-availability plan", { sources: sources.length });
      return json({ takenAt: new Date(takenAt).toISOString(), sources, perStep: SOURCES_PER_STEP });
    }

    if (body?.step === "snapshot") {
      const takenAt = Date.parse(String(body.takenAt ?? ""));
      const sources = Array.isArray(body.sources) ? body.sources.filter(isSlotSource) : [];
      if (Number.isNaN(takenAt) || sources.length === 0 || sources.length > SOURCES_PER_STEP * 2) {
        return json({ error: "snapshot needs takenAt and 1–12 sources" }, 400);
      }
      const started = Date.now();
      const today = dublinDate(takenAt);

      async function countSource(source: SlotSource): Promise<SnapshotRow> {
        const calendar = source.calendarId ? `&calendarID=${source.calendarId}` : "";
        const type = `appointmentTypeID=${encodeURIComponent(source.typeId)}`;
        try {
          const listed: string[] = [];
          for (const month of monthsToSearch(today)) {
            const dates = await acuityGet<{ date?: string }[]>(`/availability/dates?${type}&month=${month}${calendar}`);
            for (const d of Array.isArray(dates) ? dates : []) if (typeof d?.date === "string") listed.push(d.date.slice(0, 10));
            if (searchDone(listed, today)) break;
          }
          const days = datesToFetch(listed, today);
          const perDay = await mapWithConcurrency(days, ACUITY_CONCURRENCY, (date) =>
            acuityGet<{ time?: string }[]>(`/availability/times?${type}&date=${date}${calendar}`)
          );
          const times = perDay.flatMap((list) =>
            (Array.isArray(list) ? list : []).map((t) => t?.time).filter((t): t is string => typeof t === "string")
          );
          return summariseSlots(source, times, takenAt);
        } catch (error) {
          return summariseSlots(source, [], takenAt, error instanceof Error ? error.message.slice(0, 200) : "failed");
        }
      }

      const rows: SnapshotRow[] = [];
      for (const source of sources) rows.push(await countSource(source));
      const { error: saveError } = await db
        .from("availability_snapshots")
        .upsert(rows, { onConflict: "taken_at,therapist_id,service" });
      if (saveError) throw new Error(`Failed to save snapshot rows: ${saveError.code}`);

      const failed = rows.filter((r) => r.error).length;
      console.log("admin-availability snapshot", { sources: sources.length, failed, acuityRequests });
      return json({ saved: rows.length, failed, acuityRequests, durationMs: Date.now() - started });
    }

    return json({ error: "Unknown step" }, 400);
  } catch (error) {
    console.error("admin-availability failed:", error instanceof Error ? error.message : error);
    return json({ error: "Couldn't load the availability figures." }, 500);
  }
});
