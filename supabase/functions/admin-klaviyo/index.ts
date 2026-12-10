// admin-klaviyo — data for the admin "Klaviyo" pages: how each email flow and
// each campaign performed over a chosen period. Admin-only: the caller's JWT
// and admin role are checked before Klaviyo is asked anything. The Klaviyo
// key stays server-side; the browser only receives the finished tables.
//
// READ-ONLY: every Klaviyo request here is a read (lists and reports). This
// function never creates, changes, sends or switches on anything in Klaviyo.
//
// PRIVACY: the tables are totals from Klaviyo's reports. `?action=bookings`
// also reads who opened or clicked each email, matches them in memory to the
// hub's own booking records (acuity_appointments), and returns counts only.
// Nothing about a person is stored, logged or returned, and nothing is sent
// to Klaviyo.
//
//   GET ?timeframe=…                  → the flow and campaign tables
//   GET ?action=bookings&timeframe=…  → "booked after" counts (slower)
//
// RATE LIMIT: Klaviyo allows 2 report requests a minute and 225 a day per
// report type, so answers are kept for CACHE_MS and the page caches them too.
// All table rules live in ./logic.ts (tested).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  ATTRIBUTION_DAYS,
  type Booking,
  bookingService,
  type Engagement,
  type KlaviyoBookingsResponse,
  type KlaviyoCampaign,
  type KlaviyoEngagementEvent,
  OPENS_MAX_DAYS,
  TIMEFRAME_DAYS,
  countBookedAfter,
  parseEngagement,
  type KlaviyoFlow,
  type KlaviyoPerformanceResponse,
  type ReportKind,
  type ReportRow,
  type TimeframeKey,
  buildCampaignRows,
  buildFlowRows,
  klaviyoErrorMessage,
  parseTimeframe,
  reportBody,
  sumStats,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const KLAVIYO_API = "https://a.klaviyo.com/api";
const KLAVIYO_REVISION = "2026-10-15";
/** The hub event counted as "booked after an email". */
const CONVERSION_METRIC_NAME = "Hub Session Booked";
/** That metric's id in Fettle's Klaviyo account, used when the metric list can't be read. */
const CONVERSION_METRIC_FALLBACK_ID = "UgjbuH";
/** How long an answer is reused before Klaviyo is asked again. */
const CACHE_MS = 10 * 60 * 1000;
/** Most list pages read per request, so a huge account can't stall the page. */
const MAX_PAGES = 10;

const cache = new Map<TimeframeKey, { at: number; body: KlaviyoPerformanceResponse }>();
const bookingsCache = new Map<TimeframeKey, { at: number; body: KlaviyoBookingsResponse }>();

/** Klaviyo's own email metrics in Fettle's account. */
const CLICKED_EMAIL_METRIC_ID = Deno.env.get("KLAVIYO_CLICKED_METRIC_ID") ?? "UFswTY";
const OPENED_EMAIL_METRIC_ID = Deno.env.get("KLAVIYO_OPENED_METRIC_ID") ?? "ST2Dpv";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Events are read in slices of this many days, a few slices at a time. */
const SLICE_DAYS = 3;
const SLICES_AT_ONCE = 4;
/** How long reading clicks and opens may take before giving up on them. */
const CLICKS_BUDGET_MS = 30_000;
const OPENS_BUDGET_MS = 70_000;
/** Only these parts of an event are asked for. */
const EVENT_FIELDS = [
  "datetime",
  "event_properties.$message",
  "event_properties.$flow",
  "event_properties.$campaign",
  "event_properties.machine_open",
  "event_properties.Recipient Email Address",
].join(",");
const BOOKING_KINDS = ["therapy", "intro", "assessment"];

class KlaviyoError extends Error {
  /** `step` is which request failed; `detail` is Klaviyo's own reason (about the request, never a person). */
  constructor(public status: number, public step: string, public detail: string) {
    super(`Klaviyo answered ${status} on ${step}`);
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface KlaviyoPage {
  data?: { id: string; attributes?: Record<string, unknown> }[];
  links?: { next?: string | null };
}

async function klaviyoFetch(key: string, step: string, url: string, body?: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Klaviyo-API-Key ${key}`,
      revision: KLAVIYO_REVISION,
      Accept: "application/vnd.api+json",
      ...(body ? { "Content-Type": "application/vnd.api+json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = "";
    try {
      const failed = (await res.json()) as { errors?: { detail?: string }[] };
      detail = String(failed.errors?.[0]?.detail ?? "").slice(0, 300);
    } catch (_e) {
      // No readable reason; the status is enough.
    }
    throw new KlaviyoError(res.status, step, detail);
  }
  return await res.json();
}

/** Every item of a Klaviyo list, following its "next" links. */
async function klaviyoList(key: string, step: string, path: string): Promise<NonNullable<KlaviyoPage["data"]>> {
  const items: NonNullable<KlaviyoPage["data"]> = [];
  let url: string | null | undefined = `${KLAVIYO_API}/${path}`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const body = (await klaviyoFetch(key, step, url)) as KlaviyoPage;
    items.push(...(body.data ?? []));
    url = body.links?.next;
  }
  return items;
}

async function klaviyoReport(
  key: string,
  kind: ReportKind,
  timeframe: TimeframeKey,
  metricId: string
): Promise<ReportRow[]> {
  const body = (await klaviyoFetch(
    key,
    `the ${kind} report`,
    `${KLAVIYO_API}/${kind}-values-reports`,
    reportBody(kind, timeframe, metricId)
  )) as { data?: { attributes?: { results?: ReportRow[] } } };
  return body.data?.attributes?.results ?? [];
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const klaviyoTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * Real opens or clicks between two moments, kept only for people in `wanted`
 * (those with a booking). False when the time budget ran out first.
 */
async function readEngagements(
  key: string,
  metricId: string,
  click: boolean,
  startMs: number,
  endMs: number,
  wanted: Map<string, Booking[]>,
  deadline: number,
  out: Engagement[]
): Promise<boolean> {
  const step = click ? "email clicks" : "email opens";
  const slices: [number, number][] = [];
  for (let from = startMs; from < endMs; from += SLICE_DAYS * DAY_MS) {
    slices.push([from, Math.min(from + SLICE_DAYS * DAY_MS, endMs)]);
  }
  let complete = true;
  const worker = async () => {
    for (let slice = slices.pop(); slice; slice = slices.pop()) {
      const filter = `and(equals(metric_id,"${metricId}"),greater-or-equal(datetime,${klaviyoTime(slice[0])}),less-than(datetime,${klaviyoTime(slice[1])}))`;
      let url: string | null | undefined =
        `${KLAVIYO_API}/events?filter=${encodeURIComponent(filter)}&sort=datetime` +
        `&${encodeURIComponent("page[size]")}=1000&${encodeURIComponent("fields[event]")}=${encodeURIComponent(EVENT_FIELDS)}`;
      while (url) {
        if (Date.now() > deadline) {
          complete = false;
          return;
        }
        const page = (await klaviyoFetch(key, step, url)) as {
          data?: KlaviyoEngagementEvent[];
          links?: { next?: string | null };
        };
        for (const event of page.data ?? []) {
          const engagement = parseEngagement(event, click);
          if (engagement && wanted.has(engagement.email)) out.push(engagement);
        }
        url = page.links?.next;
      }
    }
  };
  await Promise.all(Array.from({ length: SLICES_AT_ONCE }, worker));
  return complete;
}

/** What each person (lowercase email) booked since `startMs`, and when. Stays in memory. */
async function readBookings(startMs: number): Promise<Map<string, Booking[]>> {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const bookings = new Map<string, Booking[]>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("acuity_appointments")
      .select("id, email, datetime_created, kind, category")
      .gte("datetime_created", new Date(startMs).toISOString())
      .eq("canceled", false)
      .in("kind", BOOKING_KINDS)
      .not("email", "is", null)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(`Failed to read bookings: ${error.code}`);
    for (const row of data ?? []) {
      const email = String(row.email).trim().toLowerCase();
      const at = Date.parse(row.datetime_created);
      if (!email || Number.isNaN(at)) continue;
      const booking: Booking = { at, service: bookingService(row.kind, row.category) };
      const list = bookings.get(email);
      if (list) list.push(booking);
      else bookings.set(email, [booking]);
    }
    if (!data || data.length < 1000) return bookings;
  }
}

async function bookedAfter(key: string, timeframe: TimeframeKey): Promise<KlaviyoBookingsResponse> {
  const startedAt = Date.now();
  const days = TIMEFRAME_DAYS[timeframe];
  const startMs = startedAt - days * DAY_MS;
  const warnings: string[] = [];

  const bookings = await readBookings(startMs);
  const engagements: Engagement[] = [];
  let basis: KlaviyoBookingsResponse["basis"] = "clicked";

  if (bookings.size > 0) {
    const clicksDone = await readEngagements(
      key, CLICKED_EMAIL_METRIC_ID, true, startMs, startedAt, bookings, startedAt + CLICKS_BUDGET_MS, engagements
    );
    if (!clicksDone) warnings.push("There were too many clicks to read in time, so these counts are too low.");

    if (days <= OPENS_MAX_DAYS && clicksDone) {
      const opens: Engagement[] = [];
      const opensDone = await readEngagements(
        key, OPENED_EMAIL_METRIC_ID, false, startMs, startedAt, bookings, Date.now() + OPENS_BUDGET_MS, opens
      );
      if (opensDone) {
        for (const open of opens) engagements.push(open);
        basis = "opened_or_clicked";
      } else {
        warnings.push("There were too many opens to read in time, so this counts clicks only.");
      }
    }
  }

  const body: KlaviyoBookingsResponse = {
    generatedAt: new Date().toISOString(),
    timeframe,
    basis,
    windowDays: ATTRIBUTION_DAYS,
    warnings,
    ...countBookedAfter(engagements, bookings),
  };
  // Counts only: never who.
  console.log("admin-klaviyo bookings completed", {
    timeframe,
    basis,
    peopleWithBookings: bookings.size,
    matchedEvents: engagements.length,
    flows: body.flows.people,
    campaigns: body.campaigns.people,
    durationMs: Date.now() - startedAt,
  });
  return body;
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

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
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

    // Klaviyo key scopes can't be changed after a key is made, and the sync's
    // key only writes profiles and events. So a separate read-only key can be
    // set as KLAVIYO_READ_KEY; without it the sync's key is tried.
    const key = Deno.env.get("KLAVIYO_READ_KEY") ?? Deno.env.get("KLAVIYO_PRIVATE_KEY");
    if (!key) {
      // 200 with an error message: the admin page shows the text as it is.
      return json({ error: "The hub has no Klaviyo key set, so it can't read Klaviyo yet." });
    }

    const timeframe = parseTimeframe(new URL(req.url).searchParams.get("timeframe"));

    if (new URL(req.url).searchParams.get("action") === "bookings") {
      const kept = bookingsCache.get(timeframe);
      if (kept && Date.now() - kept.at < CACHE_MS) return json(kept.body);
      try {
        const body = await bookedAfter(key, timeframe);
        if (body.warnings.length === 0) bookingsCache.set(timeframe, { at: Date.now(), body });
        return json(body);
      } catch (error) {
        if (!(error instanceof KlaviyoError)) throw error;
        console.error("admin-klaviyo: Klaviyo refused", { step: error.step, status: error.status, detail: error.detail });
        if (kept) return json(kept.body);
        return json({
          error:
            error.status === 401 || error.status === 403
              ? "The hub's Klaviyo key is not allowed to read email opens and clicks (events), so bookings after an email can't be counted."
              : klaviyoErrorMessage(error.status, error.step, error.detail),
        });
      }
    }
    const cached = cache.get(timeframe);
    if (cached && Date.now() - cached.at < CACHE_MS) {
      return json(cached.body);
    }

    const startedAt = Date.now();
    try {
      const metricOverride = Deno.env.get("KLAVIYO_CONVERSION_METRIC_ID");
      // The reports alone can fill both tables. The two lists only add each
      // flow's status, flows that sent nothing, and campaign send dates, so a
      // list Klaviyo refuses becomes a note on the page instead of an error.
      const warnings: string[] = [];
      const optionalList = async (step: string, path: string) => {
        try {
          return await klaviyoList(key, step, path);
        } catch (error) {
          if (!(error instanceof KlaviyoError)) throw error;
          console.error("admin-klaviyo: list refused", { step, status: error.status, detail: error.detail });
          warnings.push(klaviyoErrorMessage(error.status, error.step, error.detail));
          return null;
        }
      };
      const [flowItems, campaignItems, metricItems] = await Promise.all([
        optionalList("the list of flows", "flows"),
        // No filter: this version of Klaviyo's API refuses one on the channel.
        // Only campaigns in the email report are shown, so other channels drop out.
        optionalList("the list of campaigns", "campaigns"),
        metricOverride ? Promise.resolve([]) : optionalList("the list of metrics", "metrics"),
      ]);

      const metricId =
        metricOverride ??
        (metricItems === null
          ? CONVERSION_METRIC_FALLBACK_ID
          : metricItems.find((metric) => metric.attributes?.name === CONVERSION_METRIC_NAME)?.id);
      if (!metricId) {
        return json({
          error: `Klaviyo has no "${CONVERSION_METRIC_NAME}" metric yet, so bookings after an email can't be counted.`,
        });
      }

      // One at a time: Klaviyo allows one report request a second.
      const flowReport = await klaviyoReport(key, "flow", timeframe, metricId);
      const campaignReport = await klaviyoReport(key, "campaign", timeframe, metricId);

      const flows: KlaviyoFlow[] = (flowItems ?? []).map((flow) => ({
        id: flow.id,
        name: text(flow.attributes?.name) || "Untitled flow",
        status: text(flow.attributes?.status) || "unknown",
        archived: flow.attributes?.archived === true,
      }));
      const campaigns: KlaviyoCampaign[] = (campaignItems ?? []).map((campaign) => ({
        id: campaign.id,
        name: text(campaign.attributes?.name),
        sentAt: text(campaign.attributes?.send_time) || null,
      }));

      const body: KlaviyoPerformanceResponse = {
        generatedAt: new Date().toISOString(),
        timeframe,
        conversionMetric: CONVERSION_METRIC_NAME,
        warnings,
        flows: { totals: sumStats(flowReport), rows: buildFlowRows(flows, flowReport, flowItems !== null) },
        campaigns: { totals: sumStats(campaignReport), rows: buildCampaignRows(campaigns, campaignReport) },
      };
      // A partial answer is not kept, so the next visit tries the lists again.
      if (warnings.length === 0) cache.set(timeframe, { at: Date.now(), body });

      console.log("admin-klaviyo completed", {
        timeframe,
        flows: body.flows.rows.length,
        campaigns: body.campaigns.rows.length,
        durationMs: Date.now() - startedAt,
      });
      return json(body);
    } catch (error) {
      if (error instanceof KlaviyoError) {
        console.error("admin-klaviyo: Klaviyo refused", { step: error.step, status: error.status, detail: error.detail });
        // An older answer is better than none when Klaviyo is rate limiting.
        if (cached) return json(cached.body);
        return json({ error: klaviyoErrorMessage(error.status, error.step, error.detail) });
      }
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    console.error("admin-klaviyo failed:", message);
    return json({ error: message }, 500);
  }
});
