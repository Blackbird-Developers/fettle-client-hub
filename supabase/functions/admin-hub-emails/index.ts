// admin-hub-emails — staff only. POST { action: "import" } brings Resend's
// last 30 days of sent hub emails into hub_email_sends (see logic.ts), so
// Admin > Email > Hub emails has figures from before sends were recorded.
// POST { action: "switches" } says which emails' on/off settings are on
// (switches.ts), as true or false only, so the page shows each email's real
// state.
// POST { action: "first_session", from, to } counts the bookings after the
// first-session email for emails sent in those dates, next to the 1 in 5 who
// got none (firstSession.ts). Counts only.
//
// Safe to run again: emails already recorded are left as they are. It works
// through Resend's list for up to TIME_BUDGET_MS; if there's more, the answer
// carries `next`, and calling again with { action: "import", after: next }
// carries on from there.
//
// PRIVACY: recipients and subjects are read from Resend only to hash and to
// classify; neither is stored or logged. Logs carry counts only.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { getCaller, unauthorized } from "../_shared/auth.ts";
import { buildHistories, parseSessionRows } from "../admin-analytics/logic.ts";
import { FIRST_SESSION_CAMPAIGN } from "../first-session-emails/logic.ts";
import { firstSessionBookings, parseFirstSessionRows, taggedBookingIds } from "./firstSession.ts";
import { emptyTally, IMPORT_DAYS, type ResendListedEmail, rowsFromPage } from "./logic.ts";
import { readEmailSwitches } from "./switches.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAGE_SIZE = 100;
/** Resend allows a few requests a second; stay under it. */
const PAGE_GAP_MS = 550;
const TIME_BUDGET_MS = 90_000;
const MAX_PAGES = 300;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class ResendError extends Error {
  constructor(readonly status: number) {
    super(`Resend answered ${status}`);
  }
}

async function listPage(apiKey: string, after: string | null): Promise<{ data: ResendListedEmail[]; hasMore: boolean }> {
  const url = `https://api.resend.com/emails?limit=${PAGE_SIZE}${after ? `&after=${encodeURIComponent(after)}` : ""}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
    if (response.status === 429) {
      await response.body?.cancel();
      await sleep(1200 * (attempt + 1));
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ResendError(response.status);
    }
    const body = await response.json();
    return { data: Array.isArray(body?.data) ? body.data : [], hasMore: body?.has_more === true };
  }
  throw new ResendError(429);
}

const MAX_RANGE_MS = 400 * 86_400_000;

/** Reads every page of a query (PostgREST returns at most 1000 rows a time). */
async function allRows(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { code?: string } | null }>,
  what: string,
): Promise<unknown[]> {
  const rows: unknown[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await page(offset, offset + 999);
    if (error) throw new Error(`Failed to read ${what}: ${error.code ?? ""}`);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

/** Bookings after the first-session email, for emails sent from `from` up to `to` (ms). */
async function firstSessionFigures(db: SupabaseClient, from: number, to: number) {
  const fromIso = new Date(from).toISOString();
  const toIso = new Date(to).toISOString();
  const [records, sessions, tagged, state] = await Promise.all([
    allRows(
      (a, b) =>
        db
          .from("first_session_emails")
          .select("session_id, customer_key, calendar_id, arm, status, created_at")
          .gte("created_at", fromIso)
          .lt("created_at", toIso)
          .order("created_at")
          .range(a, b),
      "first-session emails",
    ),
    db.rpc("admin_analytics_sessions"),
    // Finished bookings from a visit that came through the email's links.
    allRows(
      (a, b) =>
        db
          .from("booking_funnel_events")
          .select("booking_id")
          .eq("event", "booking_completed")
          .eq("utm_campaign", FIRST_SESSION_CAMPAIGN)
          .eq("is_test", false)
          .not("booking_id", "is", null)
          .gte("occurred_at", fromIso)
          .order("occurred_at")
          .range(a, b),
      "booking funnel",
    ),
    db.from("acuity_sync_state").select("last_refreshed_at").eq("id", true).maybeSingle(),
  ]);
  if (sessions.error) throw new Error(`Failed to read sessions: ${sessions.error.code ?? ""}`);
  if (state.error) throw new Error(`Failed to read sync state: ${state.error.code ?? ""}`);
  const refreshed = Date.parse(state.data?.last_refreshed_at ?? "");
  const summary = firstSessionBookings({
    records: parseFirstSessionRows(records),
    histories: buildHistories(parseSessionRows(sessions.data)),
    taggedBookings: taggedBookingIds(tagged),
    from,
    to,
    asOf: Number.isFinite(refreshed) ? Math.min(refreshed, Date.now()) : Date.now(),
  });
  console.log("admin-hub-emails first_session", {
    email: summary.email.clients,
    holdout: summary.holdout.clients,
    failed: summary.failed,
  });
  return summary;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized(corsHeaders);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const asCaller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: req.headers.get("Authorization")! } },
    });
    const { data: isAdmin, error: roleError } = await asCaller.rpc("has_role", { check_role: "admin" });
    if (roleError || !isAdmin) return json({ error: "Forbidden: Admin access required" }, 403);

    const body = await req.json().catch(() => null);
    if (body?.action === "switches") {
      // Which emails' on/off settings are on: true or false only, never a value.
      return json({ switches: readEmailSwitches((name) => Deno.env.get(name)) });
    }
    if (body?.action === "first_session") {
      const from = Date.parse(typeof body.from === "string" ? body.from : "");
      const to = Date.parse(typeof body.to === "string" ? body.to : "");
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_RANGE_MS) {
        return json({ error: "Please choose a period of up to a year." }, 400);
      }
      const bookings = await firstSessionFigures(createClient(supabaseUrl, serviceKey), from, to);
      return json({ bookings });
    }
    if (body?.action !== "import") return json({ error: "Unknown action" }, 400);
    const after = typeof body.after === "string" && /^[A-Za-z0-9-]{1,100}$/.test(body.after) ? body.after : null;

    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) return json({ error: "Resend isn't set up for this function." }, 500);

    const admin = createClient(supabaseUrl, serviceKey);
    const cutoffMs = Date.now() - IMPORT_DAYS * 86_400_000;
    const started = Date.now();
    const tally = emptyTally();
    let recorded = 0;
    let pages = 0;
    let cursor = after;
    let next: string | null = null;

    while (true) {
      const page = await listPage(apiKey, cursor);
      pages++;
      const { rows, pastCutoff } = await rowsFromPage(page.data, cutoffMs, tally);
      if (rows.length > 0) {
        const { data, error } = await admin
          .from("hub_email_sends")
          .upsert(rows, { onConflict: "resend_id", ignoreDuplicates: true })
          .select("id");
        if (error) throw new Error(`save failed ${error.code ?? ""}`);
        recorded += data?.length ?? 0;
      }
      const last = page.data[page.data.length - 1];
      if (pastCutoff || !page.hasMore || !last) break;
      cursor = last.id;
      if (Date.now() - started > TIME_BUDGET_MS || pages >= MAX_PAGES) {
        next = cursor;
        break;
      }
      await sleep(PAGE_GAP_MS);
    }

    console.log("admin-hub-emails import", { pages, ...tally, recorded, more: next !== null });
    return json({ ...tally, recorded, alreadyRecorded: tally.rows - recorded, next });
  } catch (error) {
    if (error instanceof ResendError) {
      console.error("admin-hub-emails: Resend list failed", error.status);
      return json({ error: `Resend didn't answer as expected (${error.status}). Please try again later.` }, 502);
    }
    console.error("admin-hub-emails failed:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
});
