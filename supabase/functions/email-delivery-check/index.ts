// email-delivery-check: the hub's daily email delivery check (Admin > Email >
// Delivery check). Runs at 10:30 UTC from pg_cron, or when staff press
// "Run check now", and saves one row in email_delivery_checks.
//
// It checks (rules in logic.ts):
//   1. every hub email and portal invite sent in the 24 hours before the last
//      15 minutes was delivered; for any without a delivery report it asks
//      Resend directly (up to RESEND_LOOKUP_MAX)
//   2. the scheduled email jobs are on, ran when planned, and got good replies
//   3. Resend accepts a test email to its own test inbox and delivers it
//   4. notifications.fettle.ie is verified with Resend
// It only reads, apart from its own row: it never changes another table.
//
// When a scheduled run fails, it emails ALERT_TO (or EMAIL_CHECK_ALERT_TO,
// comma-separated, when set). Manual runs don't alert: staff are looking.
//
// Auth: machine (pg_cron's x-cron-secret or the service role) or a signed-in
// admin with POST { action: "run" }.
//
// PRIVACY: reads no addresses, names or content; saves and logs counts only.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { getCaller, isMachineRequest, unauthorized } from "../_shared/auth.ts";
import { RESEND_EMAILS_URL } from "../_shared/hubEmailCore.ts";
import {
  alertRecipients,
  checkDomain,
  checkSchedules,
  checkSends,
  checkTestSend,
  type CheckResult,
  DAY_MS,
  type DomainState,
  EMAIL_JOBS,
  inviteType,
  MIN_GAP_MS,
  needsLookup,
  REPLY_HOURS,
  RESEND_LOOKUP_MAX,
  runResult,
  type ScheduledJob,
  type SendRow,
  SENDING_DOMAIN,
  sendsWindow,
  type TestSend,
  unreadable,
} from "./logic.ts";
import { alertEmail, CHECK_TAG, type CheckEmail, testEmail } from "./templates.ts";

/** Who gets an email when a scheduled run fails. Empty: nobody, the page only. */
const ALERT_TO: string[] = [];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const RESEND_API = "https://api.resend.com";
/** Resend allows a few requests a second; stay under it. */
const RESEND_GAP_MS = 550;
const TEST_WAIT_MS = 20_000;
const ROW_LIMIT = 5000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function resendGet(apiKey: string, path: string): Promise<{ status: number; body: unknown }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${RESEND_API}${path}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 429) {
        await response.body?.cancel();
        await sleep(1200 * (attempt + 1));
        continue;
      }
      const body = await response.json().catch(() => null);
      return { status: response.status, body };
    } catch {
      return { status: 0, body: null };
    }
  }
  return { status: 429, body: null };
}

/** Resend's last event for one email, or null when it couldn't say. */
async function lastEvent(apiKey: string, id: string): Promise<string | null> {
  const { status, body } = await resendGet(apiKey, `/emails/${encodeURIComponent(id)}`);
  if (status !== 200) return null;
  const event = (body as { last_event?: unknown } | null)?.last_event;
  return typeof event === "string" ? event : null;
}

/** Sends a check email straight to Resend, untagged as a hub email so it isn't recorded. */
async function postCheckEmail(apiKey: string, email: CheckEmail): Promise<{ id: string | null; status: number }> {
  try {
    const response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...email, tags: [CHECK_TAG] }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await response.json().catch(() => null)) as { id?: unknown } | null;
    return { id: response.ok && typeof data?.id === "string" ? data.id : null, status: response.status };
  } catch {
    return { id: null, status: 0 };
  }
}

async function readSends(db: SupabaseClient, from: Date, to: Date): Promise<SendRow[] | null> {
  const [hub, invites, stuck] = await Promise.all([
    db
      .from("hub_email_sends")
      .select("email_type, status, resend_id, delivered_at, bounced_at, complained_at")
      .eq("source", "live")
      .gte("sent_at", from.toISOString())
      .lt("sent_at", to.toISOString())
      .limit(ROW_LIMIT),
    db
      .from("email_sends")
      .select("campaign, resend_message_id, delivered_at, bounced_at, complained_at")
      .eq("status", "sent")
      .gte("sent_at", from.toISOString())
      .lt("sent_at", to.toISOString())
      .limit(ROW_LIMIT),
    db
      .from("email_sends")
      .select("campaign")
      .eq("status", "claimed")
      .gte("created_at", from.toISOString())
      .lt("created_at", to.toISOString())
      .limit(ROW_LIMIT),
  ]);
  if (hub.error || invites.error || stuck.error) {
    console.error("email-delivery-check: read sends failed", hub.error?.code, invites.error?.code, stuck.error?.code);
    return null;
  }
  return [
    ...(hub.data ?? []).map((row) => ({
      type: row.email_type,
      state: row.status === "failed" ? ("refused" as const) : ("sent" as const),
      delivered: !!row.delivered_at,
      bounced: !!row.bounced_at,
      complained: !!row.complained_at,
      resendId: row.resend_id ?? null,
    })),
    ...(invites.data ?? []).map((row) => ({
      type: inviteType(row.campaign),
      state: "sent" as const,
      delivered: !!row.delivered_at,
      bounced: !!row.bounced_at,
      complained: !!row.complained_at,
      resendId: row.resend_message_id ?? null,
    })),
    ...(stuck.data ?? []).map((row) => ({
      type: inviteType(row.campaign),
      state: "stuck" as const,
      delivered: false,
      bounced: false,
      complained: false,
      resendId: null,
    })),
  ];
}

async function sendsCheck(db: SupabaseClient, apiKey: string | undefined, nowMs: number): Promise<CheckResult> {
  const window = sendsWindow(nowMs);
  const rows = await readSends(db, new Date(window.from), new Date(window.to));
  if (!rows) return unreadable("sends", "the record of sent emails");
  const events = new Map<string, string | null>();
  const toLookUp = rows.filter(needsLookup);
  if (apiKey) {
    for (const row of toLookUp.slice(0, RESEND_LOOKUP_MAX)) {
      events.set(row.resendId!, await lastEvent(apiKey, row.resendId!));
      await sleep(RESEND_GAP_MS);
    }
  }
  const result = checkSends(rows, events);
  result.counts.lookedUp = events.size;
  result.counts.notLookedUp = toLookUp.length - events.size;
  return result;
}

async function schedulesCheck(db: SupabaseClient, nowMs: number): Promise<CheckResult> {
  const since = nowMs - DAY_MS;
  const [jobs, replies] = await Promise.all([
    db.rpc("email_check_schedules", { p_since: new Date(since).toISOString() }),
    db.rpc("email_check_replies", {
      p_since: new Date(nowMs - REPLY_HOURS * 60 * 60 * 1000).toISOString(),
      p_functions: [...EMAIL_JOBS],
    }),
  ]);
  if (jobs.error) {
    console.error("email-delivery-check: read schedules failed", jobs.error.code);
    return unreadable("schedules", "the scheduled jobs");
  }
  const list: ScheduledJob[] = (jobs.data ?? []).map((row: Record<string, unknown>) => ({
    jobname: String(row.jobname ?? ""),
    schedule: String(row.schedule ?? ""),
    active: row.active === true,
    functionName: typeof row.function_name === "string" ? row.function_name : null,
    runs: Number(row.runs ?? 0) || 0,
    failedRuns: Number(row.failed_runs ?? 0) || 0,
  }));
  const reply = replies.error ? null : (replies.data ?? [])[0];
  if (replies.error) console.error("email-delivery-check: read replies failed", replies.error.code);
  return checkSchedules(
    list,
    reply
      ? { replies: Number(reply.replies) || 0, errors: Number(reply.errors) || 0, timedOut: Number(reply.timed_out) || 0 }
      : null,
    since,
    nowMs,
  );
}

async function testSendCheck(apiKey: string | undefined, now: Date): Promise<TestSend> {
  if (!apiKey) return { keyMissing: true, accepted: false, httpStatus: 0, lastEvent: null };
  const sent = await postCheckEmail(apiKey, testEmail(now));
  if (!sent.id) return { accepted: false, httpStatus: sent.status, lastEvent: null };
  const deadline = Date.now() + TEST_WAIT_MS;
  let event: string | null = null;
  while (Date.now() < deadline) {
    await sleep(2500);
    event = await lastEvent(apiKey, sent.id);
    if (event === "delivered" || event === "bounced" || event === "failed") break;
  }
  return { accepted: true, httpStatus: sent.status, lastEvent: event };
}

async function domainState(apiKey: string | undefined): Promise<DomainState> {
  if (!apiKey) return { checked: false, status: null };
  const { status, body } = await resendGet(apiKey, "/domains");
  if (status === 401 || status === 403) return { checked: false, status: null };
  if (status !== 200) return { checked: false, status: null };
  const list = (body as { data?: { name?: unknown; status?: unknown }[] } | null)?.data ?? [];
  const domain = list.find((d) => d?.name === SENDING_DOMAIN);
  return { checked: true, status: domain ? String(domain.status ?? "unknown") : null };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    let trigger: "schedule" | "manual";
    if (isMachineRequest(req)) {
      trigger = "schedule";
    } else {
      const caller = await getCaller(req);
      if (!caller) return unauthorized(corsHeaders);
      const asCaller = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: req.headers.get("Authorization")! } },
      });
      const { data: isAdmin, error: roleError } = await asCaller.rpc("has_role", { check_role: "admin" });
      if (roleError || !isAdmin) return json({ error: "Forbidden: Admin access required" }, 403);
      const body = await req.json().catch(() => null);
      if (body?.action !== "run") return json({ error: "Unknown action" }, 400);
      trigger = "manual";
    }

    const db = createClient(supabaseUrl, serviceKey);

    if (trigger === "manual") {
      const { data: latest } = await db
        .from("email_delivery_checks")
        .select("*")
        .order("ran_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latest && Date.now() - Date.parse(latest.ran_at) < MIN_GAP_MS) {
        return json({ check: latest, recent: true });
      }
    }

    const apiKey = Deno.env.get("RESEND_API_KEY") || undefined;
    const now = new Date();
    const nowMs = now.getTime();
    const window = sendsWindow(nowMs);

    const [sends, schedules, test, domain] = await Promise.all([
      sendsCheck(db, apiKey, nowMs),
      schedulesCheck(db, nowMs),
      testSendCheck(apiKey, now),
      domainState(apiKey),
    ]);
    const run = runResult([sends, schedules, checkTestSend(test), checkDomain(domain)]);

    let alerted = false;
    const alertTo = alertRecipients(Deno.env.get("EMAIL_CHECK_ALERT_TO") ?? ALERT_TO.join(","));
    if (trigger === "schedule" && run.status === "fail" && alertTo.length > 0 && apiKey) {
      const sent = await postCheckEmail(apiKey, alertEmail(run, now, alertTo));
      alerted = sent.id !== null;
      if (!alerted) console.error("email-delivery-check: alert not sent", sent.status);
    }

    const { data: saved, error: saveError } = await db
      .from("email_delivery_checks")
      .insert({
        ran_at: now.toISOString(),
        trigger,
        status: run.status,
        window_from: new Date(window.from).toISOString(),
        window_to: new Date(window.to).toISOString(),
        checks: run.checks,
        alerted,
      })
      .select("*")
      .single();
    if (saveError) throw new Error(`save failed ${saveError.code ?? ""}`);

    console.log("email-delivery-check", {
      trigger,
      status: run.status,
      checks: Object.fromEntries(run.checks.map((c) => [c.id, c.status])),
      sent: sends.counts.sent ?? 0,
      lookedUp: sends.counts.lookedUp ?? 0,
      alerted,
    });
    return json({ check: saved });
  } catch (error) {
    console.error("email-delivery-check failed:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
});
