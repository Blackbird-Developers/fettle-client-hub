import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { isMachineRequest } from "../_shared/auth.ts";
import { sendHubEmail } from "../_shared/hubEmail.ts";
import { failureCode, postToResend } from "../_shared/hubEmailCore.ts";
import type { TherapistRow } from "../_shared/therapists.ts";
import { unsubscribeQuery } from "../_shared/unsubscribe.ts";
import { buildHistories, parseSessionRows } from "../admin-analytics/logic.ts";
import {
  CHECKIN_GAP_DAYS,
  type CheckinArm,
  type CheckinCandidate,
  DAY_MS,
  HUB_URL,
  type LiveAppointment,
  type RunSummary,
  type SkipContext,
  bookableKeys,
  checkinArm,
  checkinCandidates,
  checkinLinks,
  emptySummary,
  labelNames,
  liveCheck,
  maxPerRun,
  newCheckinToken,
  parseLabelList,
  skipReason,
} from "./logic.ts";
import { CHECKIN_FROM, CHECKIN_REPLY_TO, checkinEmail } from "./templates.ts";

// Day-7 check-in emails (retention plan element 2). See logic.ts for who is
// due one and templates.ts for the email.
//
// A week after a paid therapy session with nothing booked since, the client
// gets one email from the care team: book again with the same therapist, see
// other times, or stop for now. One in five clients (the hold-out) get
// nothing, so the Not booked back page can compare the two groups. From day
// 10 the client is on that page's call list as before.
//
// Before each client, Acuity is asked live for anything booked since the
// session, because the session copy can be hours old.
//
// AUTH (see docs/edge-function-auth.md): machine only, x-cron-secret
// (REMINDER_CRON_SECRET, sent by pg_cron on weekdays at 10:00 UTC) or the
// service-role key. It emails clients, so nothing else may call it.
//   {}                     the daily run
//   { testEmail: "..." }   one sample email with made-up details to that
//                          address, subject starting [TEST]; not recorded
//
// LIVE SWITCH: env CHECKIN_EMAILS_LIVE === "true" sends and records.
// Otherwise dry run: the log and the response say who would have been
// emailed or held out (Acuity ids only), and nothing is written or sent.
// Other settings: CHECKIN_PLANNED_ENDING_LABELS (comma-separated Acuity label
// names that mark a planned ending; empty until Fettle picks one) and
// CHECKIN_MAX_PER_RUN (default 40: more due than that sends nothing).
//
// PRIVACY: logs and responses carry Acuity ids, counts and groups only,
// never an email address or a name. The send is recorded in hub_email_sends
// with a hash of the address, like every hub email.

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
/** The session copy must have been refreshed within this long. */
const MAX_COPY_AGE_MS = 48 * 60 * 60 * 1000;
const CHUNK = 200;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const logStep = (step: string, details?: Record<string, unknown>) =>
  console.log(`[CHECKIN-EMAILS] ${step}${details ? ` - ${JSON.stringify(details)}` : ""}`);

interface Env {
  acuityAuth: string;
  supabaseUrl: string;
  serviceKey: string;
  resendApiKey: string;
  unsubscribeSecret: string;
  live: boolean;
  plannedEndingLabels: Set<string>;
  maxPerRun: number;
}

function readEnv(): Env | null {
  const acuityUserId = Deno.env.get("ACUITY_USER_ID");
  const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const unsubscribeSecret = Deno.env.get("EMAIL_UNSUBSCRIBE_SECRET");
  if (!acuityUserId || !acuityApiKey || !supabaseUrl || !serviceKey || !resendApiKey || !unsubscribeSecret) return null;
  return {
    acuityAuth: btoa(`${acuityUserId}:${acuityApiKey}`),
    supabaseUrl,
    serviceKey,
    resendApiKey,
    unsubscribeSecret,
    live: Deno.env.get("CHECKIN_EMAILS_LIVE") === "true",
    plannedEndingLabels: parseLabelList(Deno.env.get("CHECKIN_PLANNED_ENDING_LABELS")),
    maxPerRun: maxPerRun(Deno.env.get("CHECKIN_MAX_PER_RUN")),
  };
}

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

/** The client's appointments from the day before the session onwards, or null if Acuity didn't answer. */
async function liveAppointments(env: Env, email: string, sessionAt: number): Promise<LiveAppointment[] | null> {
  const minDate = new Date(sessionAt - DAY_MS).toISOString().slice(0, 10);
  try {
    const resp = await fetch(
      `${ACUITY_API_BASE}/appointments?${new URLSearchParams({ email, minDate, max: "100" })}`,
      {
        headers: { Authorization: `Basic ${env.acuityAuth}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!Array.isArray(data)) return null;
    return data
      .filter((a) => a && typeof a.id === "number" && typeof a.datetime === "string")
      .map((a) => ({ id: a.id, datetime: a.datetime, canceled: a.canceled === true }));
  } catch {
    return null;
  }
}

interface SessionDetail {
  email: string | null;
  firstName: string | null;
  therapist: string | null;
  labels: string[];
}

async function sessionDetails(db: SupabaseClient, ids: number[]): Promise<Map<number, SessionDetail>> {
  const byId = new Map<number, SessionDetail>();
  for (const part of chunks(ids)) {
    const { data, error } = await db
      .from("acuity_appointments")
      .select("id, email, first_name, calendar, labels")
      .in("id", part);
    if (error) throw new Error(`Failed to read sessions: ${error.code}`);
    for (const row of data ?? []) {
      const email = typeof row.email === "string" && row.email.trim() ? row.email.trim().toLowerCase() : null;
      byId.set(row.id, {
        email,
        firstName: typeof row.first_name === "string" ? row.first_name : null,
        therapist: typeof row.calendar === "string" ? row.calendar : null,
        labels: labelNames(row.labels),
      });
    }
  }
  return byId;
}

async function checkinContext(
  db: SupabaseClient,
  env: Env,
  candidates: CheckinCandidate[],
  details: Map<number, SessionDetail>,
  now: number,
): Promise<SkipContext> {
  const ids = candidates.map((c) => c.sessionId);
  const keys = [...new Set(candidates.map((c) => c.customerKey))];
  const emails = new Map<number, string | null>();
  const labels = new Map<number, string[]>();
  for (const id of ids) {
    emails.set(id, details.get(id)?.email ?? null);
    labels.set(id, details.get(id)?.labels ?? []);
  }

  const doneSessions = new Set<number>();
  for (const part of chunks(ids)) {
    const { data, error } = await db.from("checkin_emails").select("session_id").in("session_id", part);
    if (error) throw new Error(`Failed to read check-ins: ${error.code}`);
    for (const row of data ?? []) doneSessions.add(row.session_id);
  }

  const since = new Date(now - CHECKIN_GAP_DAYS * DAY_MS).toISOString();
  const recentClients = new Set<string>();
  for (const part of chunks(keys)) {
    const { data, error } = await db
      .from("checkin_emails")
      .select("customer_key")
      .in("customer_key", part)
      .gte("created_at", since);
    if (error) throw new Error(`Failed to read recent check-ins: ${error.code}`);
    for (const row of data ?? []) recentClients.add(row.customer_key);
  }

  const suppressed = new Set<string>();
  const addresses = [...new Set([...emails.values()].filter((e): e is string => !!e))];
  for (const part of chunks(addresses)) {
    const { data, error } = await db.from("email_suppressions").select("email").in("email", part);
    if (error) throw new Error(`Failed to read suppressions: ${error.code}`);
    for (const row of data ?? []) suppressed.add(String(row.email).trim().toLowerCase());
  }

  const outcomes = new Map<string, { outcome: string; at: number }[]>();
  for (const part of chunks(keys)) {
    const { data, error } = await db
      .from("customer_followups")
      .select("customer_key, outcome, outcome_at")
      .in("customer_key", part);
    if (error) {
      // No follow-ups table yet: nothing to skip on.
      if (error.code === "42P01" || error.code === "42703") break;
      throw new Error(`Failed to read follow-ups: ${error.code}`);
    }
    for (const row of data ?? []) {
      const at = Date.parse(row.outcome_at ?? "");
      if (!row.outcome || !Number.isFinite(at)) continue;
      const list = outcomes.get(row.customer_key) ?? [];
      list.push({ outcome: row.outcome, at });
      outcomes.set(row.customer_key, list);
    }
  }

  return {
    doneSessions,
    recentClients,
    labels,
    plannedEndingLabels: env.plannedEndingLabels,
    emails,
    suppressed,
    outcomes,
  };
}

async function bookableTherapists(db: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await db.schema("fettleschema").from("therapists_duplicate").select("*");
  if (error) {
    // Without the directory nobody gets a "Book with" button; they get "See available times".
    logStep("Couldn't read the therapist directory", { code: error.code });
    return new Set();
  }
  return bookableKeys((data ?? []) as TherapistRow[]);
}

interface Due {
  candidate: CheckinCandidate;
  arm: CheckinArm;
  detail: SessionDetail;
}

async function composeEmail(env: Env, input: {
  email: string;
  firstName: string | null;
  therapist: string | null;
  token: string;
  candidate: Pick<CheckinCandidate, "calendarId" | "service">;
  therapistBookable: boolean;
}) {
  const query = await unsubscribeQuery(input.email, env.unsubscribeSecret);
  const rendered = checkinEmail({
    firstName: input.firstName,
    therapistName: input.therapist,
    links: checkinLinks(input.token, {
      calendarId: input.candidate.calendarId,
      service: input.candidate.service,
      therapistBookable: input.therapistBookable,
    }),
    unsubscribeUrl: `${HUB_URL}/unsubscribe?${query}`,
  });
  return {
    from: CHECKIN_FROM,
    to: input.email,
    replyTo: CHECKIN_REPLY_TO,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: {
      // One-click unsubscribe straight from the inbox (RFC 8058).
      "List-Unsubscribe": `<${env.supabaseUrl}/functions/v1/email-unsubscribe?${query}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

async function run(db: SupabaseClient, env: Env, now: number): Promise<RunSummary | { error: string }> {
  const summary = emptySummary(env.live);

  const { data: state, error: stateError } = await db
    .from("acuity_sync_state")
    .select("last_refreshed_at")
    .eq("id", true)
    .maybeSingle();
  if (stateError) throw new Error(`Failed to read sync state: ${stateError.code}`);
  const refreshed = Date.parse(state?.last_refreshed_at ?? "");
  if (!Number.isFinite(refreshed) || now - refreshed > MAX_COPY_AGE_MS) {
    return { error: "The session copy hasn't been refreshed in 48 hours, so nothing was checked." };
  }

  const { data: raw, error: rowsError } = await db.rpc("admin_analytics_sessions");
  if (rowsError) throw new Error(`Failed to read sessions: ${rowsError.code}`);
  const { candidates, counts } = checkinCandidates(buildHistories(parseSessionRows(raw)), now);
  summary.counts = counts;
  summary.candidates = candidates.length;
  if (candidates.length === 0) return summary;

  const details = await sessionDetails(db, candidates.map((c) => c.sessionId));
  const [ctx, bookable] = await Promise.all([checkinContext(db, env, candidates, details, now), bookableTherapists(db)]);

  const due: (Due & { bookable: boolean })[] = [];
  for (const candidate of candidates) {
    const skip = (reason: keyof RunSummary["skipped"]) => {
      summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
    };
    const reason = skipReason(candidate, ctx);
    if (reason) {
      skip(reason);
      continue;
    }
    const detail = details.get(candidate.sessionId)!;
    const appointments = await liveAppointments(env, detail.email!, candidate.sessionAt);
    if (appointments === null) {
      skip("acuity_unavailable");
      continue;
    }
    const live = liveCheck(candidate, appointments);
    if (live) {
      skip(live);
      continue;
    }
    const arm = await checkinArm(candidate.customerKey);
    due.push({
      candidate,
      arm,
      detail,
      bookable: candidate.calendarId !== null && bookable.has(`${candidate.calendarId}:${candidate.service}`),
    });
  }

  summary.due = due.length;
  summary.email = due.filter((d) => d.arm === "email").length;
  summary.holdout = due.length - summary.email;
  summary.sessions = due.map((d) => ({
    sessionId: d.candidate.sessionId,
    arm: d.arm,
    days: d.candidate.days,
    sessionNumber: d.candidate.sessionNumber,
  }));
  if (due.length > env.maxPerRun) {
    summary.overCap = true;
    return summary;
  }
  if (!env.live) return summary;

  for (const d of due) {
    const c = d.candidate;
    const base = {
      session_id: c.sessionId,
      customer_key: c.customerKey,
      calendar_id: c.calendarId,
      service: c.service,
      session_number: c.sessionNumber,
      arm: d.arm,
    };
    if (d.arm === "holdout") {
      const { error } = await db.from("checkin_emails").insert({ ...base, status: "held_out" });
      if (error && error.code !== "23505") logStep("Hold-out not recorded", { sessionId: c.sessionId, code: error.code });
      continue;
    }

    const token = newCheckinToken();
    // Claim first: the unique session_id stops a second run sending again.
    const { error: claimError } = await db.from("checkin_emails").insert({ ...base, status: "claimed", token });
    if (claimError) {
      if (claimError.code !== "23505") logStep("Claim failed", { sessionId: c.sessionId, code: claimError.code });
      continue;
    }
    const message = await composeEmail(env, {
      email: d.detail.email!,
      firstName: d.detail.firstName,
      therapist: d.detail.therapist,
      token,
      candidate: c,
      therapistBookable: d.bookable,
    });
    const resendKey = env.resendApiKey;
    const result = await sendHubEmail(resendKey, "checkin", message);
    if (result.ok) summary.sent++;
    else summary.failed++;
    const { error: updateError } = await db
      .from("checkin_emails")
      .update({
        status: result.ok ? "sent" : "failed",
        resend_id: result.id,
        error: result.ok ? null : failureCode(result.status),
        sent_at: new Date().toISOString(),
      })
      .eq("session_id", c.sessionId);
    if (updateError) logStep("Send not recorded", { sessionId: c.sessionId, code: updateError.code });
  }
  return summary;
}

async function sendTest(env: Env, to: string): Promise<boolean> {
  const message = await composeEmail(env, {
    email: to,
    firstName: "Sam",
    therapist: "Alex Sample",
    token: newCheckinToken(),
    candidate: { calendarId: 1234567, service: "individual" },
    therapistBookable: true,
  });
  const result = await postToResend(env.resendApiKey, "checkin", { ...message, subject: `[TEST] ${message.subject}` });
  return result.ok;
}

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!isMachineRequest(req)) return json({ error: "Unauthorized" }, 401);

  const env = readEnv();
  if (!env) {
    logStep("Missing env - aborting");
    return json({ error: "Function not fully configured" }, 500);
  }

  try {
    const body = await req.json().catch(() => ({}));
    if (typeof body?.testEmail === "string") {
      const to = body.testEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ error: "testEmail must be an email address" }, 400);
      const ok = await sendTest(env, to);
      logStep(ok ? "Test email sent" : "Test email failed");
      return json({ testSent: ok });
    }

    const db = createClient(env.supabaseUrl, env.serviceKey, { auth: { persistSession: false } });
    const result = await run(db, env, Date.now());
    if ("error" in result) {
      logStep("Nothing checked", { reason: result.error });
      return json(result, 503);
    }
    logStep(
      result.overCap
        ? `Over the cap of ${env.maxPerRun} - nothing sent`
        : env.live
          ? "Run complete"
          : "DRY RUN - nothing sent or recorded",
      { ...result },
    );
    return json(result);
  } catch (error) {
    logStep("Failed", { message: error instanceof Error ? error.message : "unknown" });
    return json({ error: "Internal error" }, 500);
  }
});
