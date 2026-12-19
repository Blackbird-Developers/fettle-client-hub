// admin-changes — Admin > Changes: the log of website and hub changes, and
// the daily figures to judge each one against (see ./readout.ts). Admin-only:
// the caller's JWT and admin role are checked before anything is read.
//
//   GET                           → { changes, series }: the log (newest first,
//                                   removed ones left out) and two years of
//                                   daily figures up to yesterday. Totals only:
//                                   no client names, emails or bookings.
//   POST { action: "add", change } → logs a change (see parseNewChange)
//   POST { action: "remove", id }  → takes a change off the log (kept, marked removed)
//
// DEPLOY: imports ../admin-analytics/*.ts, so deploy with the Supabase CLI.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dublinDate, parseSessionRows } from "../admin-analytics/logic.ts";
import { parseFunnelRows, queryBounds } from "../admin-analytics/funnel.ts";
import { parseRevenuePayments } from "../admin-analytics/revenue.ts";
import { parseMarketingRows } from "../admin-analytics/marketing.ts";
import { parseChanges, parseNewChange, shiftDate } from "./readout.ts";
import { buildSeries, parseFreeCallBookings } from "./series.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

/** Two years, so each change can be set against the same weeks a year earlier. */
const SERIES_DAYS = 730;
/** The booking funnel was first recorded in November 2026. */
const FUNNEL_FROM = "2026-11-01";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANGE_COLUMNS = "id, changed_on, area, title, details, page, metric, link, source, created_by_email, created_at";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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

    const db = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const today = dublinDate(Date.now());

    if (req.method === "POST") {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (body?.action === "add") {
        const change = parseNewChange(body.change, today);
        if (typeof change === "string") return json({ error: change }, 400);
        const { data, error } = await db
          .from("site_changes")
          .insert({
            changed_on: change.changedOn,
            area: change.area,
            title: change.title,
            details: change.details,
            page: change.page,
            metric: change.metric,
            link: change.link,
            source: "manual",
            created_by: user.id,
            created_by_email: user.email?.slice(0, 320) ?? null,
          })
          .select(CHANGE_COLUMNS)
          .single();
        if (error) throw new Error(`Failed to log the change: ${error.code}`);
        console.log("admin-changes add", { area: change.area });
        return json({ change: parseChanges([data])[0] ?? null });
      }
      if (body?.action === "remove") {
        const id = body.id;
        if (typeof id !== "string" || !UUID_PATTERN.test(id)) return json({ error: "That change wasn't found." }, 400);
        const { data, error } = await db
          .from("site_changes")
          .update({ hidden_at: new Date().toISOString(), hidden_by: user.id })
          .eq("id", id)
          .is("hidden_at", null)
          .select("id");
        if (error) throw new Error(`Failed to remove the change: ${error.code}`);
        if (!data?.length) return json({ error: "That change wasn't found, or was already removed." }, 404);
        console.log("admin-changes remove");
        return json({ removed: id });
      }
      return json({ error: "Unknown action" }, 400);
    }

    if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

    const startedAt = Date.now();
    const to = shiftDate(today, -1);
    const from = shiftDate(to, -(SERIES_DAYS - 1));
    const bounds = queryBounds({ from: FUNNEL_FROM, to });
    const [
      { data: rawChanges, error: changesError },
      { data: rawSessions, error: sessionsError },
      { data: rawCalls, error: callsError },
      { data: rawVisits, error: visitsError },
      { data: rawPayments, error: paymentsError },
      { data: rawAdDays, error: adDaysError },
    ] = await Promise.all([
      db
        .from("site_changes")
        .select(CHANGE_COLUMNS)
        .is("hidden_at", null)
        .order("changed_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(2000),
      db.rpc("admin_analytics_sessions"),
      db.rpc("admin_analytics_consultations"),
      db.rpc("admin_funnel_sessions", { p_from: bounds.from, p_to: bounds.to }),
      db.rpc("admin_stripe_revenue"),
      db.rpc("admin_marketing_daily", { p_from: from, p_to: to }),
    ]);
    if (changesError) throw new Error(`Failed to read changes: ${changesError.code}`);
    if (sessionsError) throw new Error(`Failed to read sessions: ${sessionsError.code}`);
    if (callsError) throw new Error(`Failed to read free calls: ${callsError.code}`);
    if (visitsError) throw new Error(`Failed to read funnel visits: ${visitsError.code}`);
    if (paymentsError) throw new Error(`Failed to read payments: ${paymentsError.code}`);
    if (adDaysError) throw new Error(`Failed to read ad spend: ${adDaysError.code}`);

    const changes = parseChanges(rawChanges);
    const series = buildSeries({
      from,
      to,
      sessions: parseSessionRows(rawSessions),
      freeCalls: parseFreeCallBookings(rawCalls),
      visits: parseFunnelRows(rawVisits),
      payments: parseRevenuePayments(rawPayments),
      adDays: parseMarketingRows(rawAdDays),
    });
    console.log("admin-changes", { changes: changes.length, durationMs: Date.now() - startedAt });
    return json({ generatedAt: new Date().toISOString(), changes, series });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("admin-changes failed", { error: message.slice(0, 200) });
    return json({ error: "Couldn't load the changes. Try again shortly." }, 500);
  }
});
