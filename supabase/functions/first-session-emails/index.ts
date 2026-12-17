import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { isMachineRequest } from "../_shared/auth.ts";
import { sendHubEmail } from "../_shared/hubEmail.ts";
import { failureCode, postToResend } from "../_shared/hubEmailCore.ts";
import {
  type PublicTypeIds,
  type TherapistRow,
  calendarIdOf,
  isBookable,
  offersService,
  sessionTypeId,
} from "../_shared/therapists.ts";
import { unsubscribeQuery } from "../_shared/unsubscribe.ts";
import { buildHistories, parseSessionRows } from "../admin-analytics/logic.ts";
import {
  DAY_MS,
  type FirstSessionArm,
  type FirstSessionCandidate,
  type FirstSessionService,
  HUB_URL,
  type LiveSession,
  type OfferedTimes,
  type RunSummary,
  type SkipContext,
  type SkipReason,
  allTimesLink,
  daysToLookUp,
  emptySummary,
  firstSessionArm,
  firstSessionCandidates,
  labelNames,
  liveSkip,
  maxPerRun,
  monthsToLookUp,
  offeredTimes,
  parseLabelList,
  skipReason,
  slotLink,
  withinSendingHours,
} from "./logic.ts";
import { FIRST_SESSION_FROM, FIRST_SESSION_REPLY_TO, firstSessionEmail } from "./templates.ts";

// First-session emails (retention plan element 1). See logic.ts for who is
// due one and templates.ts for the email.
//
// Soon after a client's first paid therapy session, with nothing booked
// since, they get one email with their therapist's next free times, each a
// link that opens the booking page with that time chosen ("same time next
// week" first when it's free). One in five clients (the same hold-out as the
// day-7 check-in) get nothing, so the effect can be measured.
//
// Before each client, Acuity is asked live for anything booked since and
// whether the session still stands, because the session copy can be hours
// old. Free times come live from Acuity too, as on the booking page.
//
// AUTH (see docs/edge-function-auth.md): machine only, x-cron-secret
// (REMINDER_CRON_SECRET, sent by pg_cron every 30 minutes through the day)
// or the service-role key. It emails clients, so nothing else may call it.
//   {}                     a run (does nothing outside 08:00 to 21:00 Irish time)
//   { testEmail: "..." }   one sample email with made-up details and times
//                          to that address, subject starting [TEST]; not
//                          recorded, and no Acuity calls
//
// LIVE SWITCH: env FIRST_SESSION_EMAILS_LIVE === "true" sends and records.
// Otherwise dry run: the log and the response say who would have been
// emailed or held out (Acuity ids only), and nothing is written or sent.
// Other settings: CHECKIN_PLANNED_ENDING_LABELS (shared with the check-in)
// and FIRST_SESSION_MAX_PER_RUN (default 25: more due than that sends
// nothing).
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
  console.log(`[FIRST-SESSION-EMAILS] ${step}${details ? ` - ${JSON.stringify(details)}` : ""}`);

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
    live: Deno.env.get("FIRST_SESSION_EMAILS_LIVE") === "true",
    plannedEndingLabels: parseLabelList(Deno.env.get("CHECKIN_PLANNED_ENDING_LABELS")),
    maxPerRun: maxPerRun(Deno.env.get("FIRST_SESSION_MAX_PER_RUN")),
  };
}

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

/** GET from Acuity; null when it didn't answer properly. */
async function acuityGet(env: Env, path: string, params: Record<string, string>): Promise<unknown | null> {
  try {
    const resp = await fetch(`${ACUITY_API_BASE}${path}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Basic ${env.acuityAuth}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

/** The client's appointments from the day before the session onwards, or null if Acuity didn't answer. */
async function liveAppointments(env: Env, email: string, sessionAt: number): Promise<LiveSession[] | null> {
  const minDate = new Date(sessionAt - DAY_MS).toISOString().slice(0, 10);
  const data = await acuityGet(env, "/appointments", { email, minDate, max: "100" });
  if (!Array.isArray(data)) return null;
  return data
    .filter((a) => a && typeof a.id === "number" && typeof a.datetime === "string")
    .map((a) => ({ id: a.id, datetime: a.datetime, canceled: a.canceled === true, labels: labelNames(a.labels) }));
}

/** Public Acuity session types (not private, not switched off), as the booking page counts them. */
async function publicTypeIds(env: Env): Promise<PublicTypeIds | null> {
  const data = await acuityGet(env, "/appointment-types", {});
  if (!Array.isArray(data)) return null;
  const ids = new Set<string>();
  for (const t of data) if (t && t.id != null && !t.private && t.active !== false) ids.add(String(t.id));
  return ids;
}

/** Looks up and remembers free dates and times for the run, so one therapist is asked once. */
function availabilityCache(env: Env) {
  const dates = new Map<string, Promise<string[] | null>>();
  const times = new Map<string, Promise<string[] | null>>();
  const openDates = (typeId: string, calendarId: number, month: string) => {
    const key = `${typeId}:${calendarId}:${month}`;
    if (!dates.has(key)) {
      dates.set(
        key,
        acuityGet(env, "/availability/dates", { appointmentTypeID: typeId, month, calendarID: String(calendarId) }).then(
          (data) => (Array.isArray(data) ? data.map((d) => d?.date).filter((d): d is string => typeof d === "string") : null),
        ),
      );
    }
    return dates.get(key)!;
  };
  const dayTimes = (typeId: string, calendarId: number, date: string) => {
    const key = `${typeId}:${calendarId}:${date}`;
    if (!times.has(key)) {
      times.set(
        key,
        acuityGet(env, "/availability/times", { appointmentTypeID: typeId, date, calendarID: String(calendarId) }).then(
          (data) => (Array.isArray(data) ? data.map((t) => t?.time).filter((t): t is string => typeof t === "string") : null),
        ),
      );
    }
    return times.get(key)!;
  };
  /** The times to offer after this session, or null if Acuity didn't answer. */
  return async (typeId: string, calendarId: number, sessionAt: number, now: number): Promise<OfferedTimes | null> => {
    const open: string[] = [];
    for (const month of monthsToLookUp(now)) {
      const list = await openDates(typeId, calendarId, month);
      if (list === null) return null;
      open.push(...list);
    }
    const slots: string[] = [];
    for (const date of daysToLookUp(open, sessionAt, now)) {
      const list = await dayTimes(typeId, calendarId, date);
      if (list === null) return null;
      slots.push(...list);
    }
    return offeredTimes(sessionAt, slots, now);
  };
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

async function skipContext(
  db: SupabaseClient,
  env: Env,
  candidates: FirstSessionCandidate[],
  details: Map<number, SessionDetail>,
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
    const { data, error } = await db.from("first_session_emails").select("session_id").in("session_id", part);
    if (error) throw new Error(`Failed to read first-session emails: ${error.code}`);
    for (const row of data ?? []) doneSessions.add(row.session_id);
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

  return { doneSessions, labels, plannedEndingLabels: env.plannedEndingLabels, emails, suppressed, outcomes };
}

/** The directory row for each calendar id. */
async function therapistsByCalendar(db: SupabaseClient): Promise<Map<number, TherapistRow>> {
  const { data, error } = await db.schema("fettleschema").from("therapists_duplicate").select("*");
  if (error) {
    // Without the directory no times can be offered: every candidate is skipped.
    logStep("Couldn't read the therapist directory", { code: error.code });
    return new Map();
  }
  const byCalendar = new Map<number, TherapistRow>();
  for (const row of (data ?? []) as TherapistRow[]) {
    const id = calendarIdOf(row);
    if (id !== null) byCalendar.set(id, row);
  }
  return byCalendar;
}

interface Due {
  candidate: FirstSessionCandidate;
  arm: FirstSessionArm;
  detail: SessionDetail;
  calendarId: number;
  times: OfferedTimes;
}

async function composeEmail(
  env: Env,
  input: {
    email: string;
    firstName: string | null;
    therapist: string | null;
    calendarId: number;
    service: FirstSessionService;
    times: OfferedTimes;
  },
) {
  const query = await unsubscribeQuery(input.email, env.unsubscribeSecret);
  const offer = (slot: string) => ({ slot, href: slotLink(input.calendarId, input.service, slot) });
  const rendered = firstSessionEmail({
    firstName: input.firstName,
    therapistName: input.therapist,
    sameTimeNextWeek: input.times.sameTimeNextWeek ? offer(input.times.sameTimeNextWeek) : null,
    others: input.times.others.map(offer),
    allTimesUrl: allTimesLink(input.calendarId, input.service),
    unsubscribeUrl: `${HUB_URL}/unsubscribe?${query}`,
  });
  return {
    from: FIRST_SESSION_FROM,
    to: input.email,
    replyTo: FIRST_SESSION_REPLY_TO,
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
  if (!withinSendingHours(now)) {
    summary.quiet = true;
    return summary;
  }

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
  const { candidates, counts } = firstSessionCandidates(buildHistories(parseSessionRows(raw)), now);
  summary.counts = counts;
  summary.candidates = candidates.length;
  if (candidates.length === 0) return summary;

  const details = await sessionDetails(db, candidates.map((c) => c.sessionId));
  const [ctx, directory] = await Promise.all([skipContext(db, env, candidates, details), therapistsByCalendar(db)]);
  const lookTimes = availabilityCache(env);
  let publicIds: PublicTypeIds | null | undefined;

  const due: Due[] = [];
  for (const candidate of candidates) {
    const skip = (reason: SkipReason) => {
      summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
    };
    const reason = skipReason(candidate, ctx);
    if (reason) {
      skip(reason);
      continue;
    }

    // The therapist must still be bookable online for this service.
    if (publicIds === undefined) publicIds = await publicTypeIds(env);
    if (publicIds === null) {
      skip("acuity_unavailable");
      continue;
    }
    const row = candidate.calendarId === null ? undefined : directory.get(candidate.calendarId);
    const typeId = row ? sessionTypeId(row, candidate.service) : null;
    if (!row || !typeId || !isBookable(row) || !offersService(row, candidate.service, publicIds)) {
      skip("therapist_unavailable");
      continue;
    }

    const detail = details.get(candidate.sessionId)!;
    const appointments = await liveAppointments(env, detail.email!, candidate.sessionAt);
    if (appointments === null) {
      skip("acuity_unavailable");
      continue;
    }
    const live = liveSkip(candidate, appointments, env.plannedEndingLabels);
    if (live) {
      skip(live);
      continue;
    }

    const times = await lookTimes(typeId, candidate.calendarId!, candidate.sessionAt, now);
    if (times === null) {
      skip("acuity_unavailable");
      continue;
    }
    if (!times.sameTimeNextWeek && times.others.length === 0) {
      skip("no_times");
      continue;
    }

    due.push({
      candidate,
      arm: await firstSessionArm(candidate.customerKey),
      detail,
      calendarId: candidate.calendarId!,
      times,
    });
  }

  summary.due = due.length;
  summary.email = due.filter((d) => d.arm === "email").length;
  summary.holdout = due.length - summary.email;
  summary.sessions = due.map((d) => ({
    sessionId: d.candidate.sessionId,
    arm: d.arm,
    minutesSinceEnd: d.candidate.minutesSinceEnd,
    times: d.times.others.length + (d.times.sameTimeNextWeek ? 1 : 0),
    sameTimeNextWeek: d.times.sameTimeNextWeek !== null,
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
      calendar_id: d.calendarId,
      service: c.service,
      arm: d.arm,
      times_offered: d.times.others.length + (d.times.sameTimeNextWeek ? 1 : 0),
      same_time_next_week: d.times.sameTimeNextWeek !== null,
    };
    if (d.arm === "holdout") {
      const { error } = await db.from("first_session_emails").insert({ ...base, status: "held_out" });
      if (error && error.code !== "23505") logStep("Hold-out not recorded", { sessionId: c.sessionId, code: error.code });
      continue;
    }

    // Claim first: the unique session_id stops a second run sending again.
    const { error: claimError } = await db.from("first_session_emails").insert({ ...base, status: "claimed" });
    if (claimError) {
      if (claimError.code !== "23505") logStep("Claim failed", { sessionId: c.sessionId, code: claimError.code });
      continue;
    }
    const message = await composeEmail(env, {
      email: d.detail.email!,
      firstName: d.detail.firstName,
      therapist: d.detail.therapist,
      calendarId: d.calendarId,
      service: c.service,
      times: d.times,
    });
    const result = await sendHubEmail(env.resendApiKey, "first_session", message);
    if (result.ok) summary.sent++;
    else summary.failed++;
    const { error: updateError } = await db
      .from("first_session_emails")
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

/** Made-up times for the test email: tomorrow and the next few days, Irish evening and morning. */
function sampleTimes(now: number): OfferedTimes {
  const day = (offset: number, hourUtc: number) => {
    const d = new Date(now + offset * DAY_MS);
    d.setUTCHours(hourUtc, 0, 0, 0);
    return d.toISOString().replace(/\.\d{3}Z$/, "+0000");
  };
  return { sameTimeNextWeek: day(7, 18), others: [day(2, 10), day(2, 19), day(3, 9), day(3, 17), day(5, 12)] };
}

async function sendTest(env: Env, to: string): Promise<boolean> {
  const message = await composeEmail(env, {
    email: to,
    firstName: "Sam",
    therapist: "Alex Sample",
    calendarId: 1234567,
    service: "individual",
    times: sampleTimes(Date.now()),
  });
  const result = await postToResend(env.resendApiKey, "first_session", {
    ...message,
    subject: `[TEST] ${message.subject}`,
  });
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
    if (result.quiet) {
      logStep("Outside sending hours - nothing checked");
      return json(result);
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
