import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { isMachineRequest } from "../_shared/auth.ts";
import { sendHubEmail } from "../_shared/hubEmail.ts";
import { lowCreditEmail } from "../book-with-package/templates.ts";
import { creditsDepletedEmail } from "../send-credits-depleted/templates.ts";
import {
  type AcuityAppointment,
  type AcuityCertificate,
  CLAIM_TTL_SECONDS,
  appointmentSkipReason,
  bundleStage,
  claimKey,
  exactIlikePattern,
  findCertificate,
  isBookingAction,
  isValidAcuitySignature,
  parseWebhookBody,
  therapistFor,
} from "./logic.ts";

// Bundle emails for every bundle, wherever its sessions are booked.
//
// The hub sends "bundle running low" (1 or 2 sessions left) and "bundle used
// up" (0 left) only for bookings made in My Fettle. Most bundle sessions are
// booked by the team in Acuity, on the website or on Acuity's own page, and
// those clients got neither. Acuity calls this function for every new booking
// (an appointment.scheduled webhook). When the booking used one of Fettle's
// session bundles and leaves it at 2, 1 or 0 sessions, the client gets the
// same email the hub sends, with a My Fettle part: manage the bundle there,
// or make a free account with the same email address.
//
// Skipped: My Fettle bookings (book-with-package's note is on them; the hub
// sends its own), bookings without a code, single-session credits, coupons.
// One email per bundle per balance (booking_claims), so a retried webhook or
// a session cancelled and booked again doesn't send twice.
//
// AUTH (see docs/edge-function-auth.md):
//   Acuity's webhook: X-Acuity-Signature, the base64 HMAC-SHA256 of the raw
//     body keyed with ACUITY_API_KEY. Unsigned or wrongly signed: 401.
//   JSON { action } from a machine caller (x-cron-secret or the service-role
//     key):
//       "status"    this function's webhook entries in Acuity
//       "register"  adds this function as Acuity's appointment.scheduled
//                   webhook, once
//       "check"     { appointmentId }: what a booking would get, sending
//                   nothing (stage and account only)
//
// LIVE SWITCH: env BUNDLE_EMAILS_LIVE === "true" sends. Otherwise dry run:
// the log says what would have gone out, and nothing is claimed.
//
// PRIVACY: logs and responses carry Acuity ids, stages and reasons only,
// never an email address, name or bundle code.

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
const FROM = "Fettle <noreply@notifications.fettle.ie>";
const WEBHOOK_EVENT = "appointment.scheduled";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const logStep = (step: string, details?: Record<string, unknown>) =>
  console.log(`[ACUITY-BUNDLE-WEBHOOK] ${step}${details ? ` - ${JSON.stringify(details)}` : ""}`);

interface Env {
  acuityAuth: string;
  acuityApiKey: string;
  supabaseUrl: string;
  serviceKey: string;
  resendApiKey: string | null;
  live: boolean;
}

function readEnv(): Env | null {
  const acuityUserId = Deno.env.get("ACUITY_USER_ID");
  const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!acuityUserId || !acuityApiKey || !supabaseUrl || !serviceKey) return null;
  return {
    acuityAuth: btoa(`${acuityUserId}:${acuityApiKey}`),
    acuityApiKey,
    supabaseUrl,
    serviceKey,
    resendApiKey: Deno.env.get("RESEND_API_KEY") ?? null,
    live: Deno.env.get("BUNDLE_EMAILS_LIVE") === "true",
  };
}

async function acuity<T>(env: Env, path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T | null }> {
  try {
    const resp = await fetch(`${ACUITY_API_BASE}${path}`, {
      ...init,
      headers: { Authorization: `Basic ${env.acuityAuth}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    const text = await resp.text();
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

// The certificate a booking used. Found by the client's email first (Acuity
// lists a client's bundles there even when the bundle's own email is blank),
// then by checking the code, which works only while it has sessions left.
async function certificateFor(env: Env, appt: AcuityAppointment): Promise<AcuityCertificate | null> {
  const email = (appt.email ?? "").trim();
  const byEmail = await acuity<AcuityCertificate[]>(env, `/certificates?${new URLSearchParams({ email })}`);
  if (byEmail.ok && Array.isArray(byEmail.data)) {
    const found = findCertificate(byEmail.data, appt.certificate);
    if (found) return found;
  }
  if (!appt.appointmentTypeID) return null;
  const check = await acuity<AcuityCertificate>(
    env,
    `/certificates/check?${new URLSearchParams({
      certificate: (appt.certificate ?? "").trim(),
      appointmentTypeID: String(appt.appointmentTypeID),
    })}`,
  );
  return check.ok && check.data && typeof check.data.id === "number" ? check.data : null;
}

type Admin = SupabaseClient;

async function hasPortalAccount(admin: Admin, email: string): Promise<boolean> {
  const trimmed = email.trim();
  const query = admin.from("profiles").select("user_id", { count: "exact", head: true });
  // Case-blind match. PostgREST reads "*" in an ilike pattern as a wildcard,
  // so an address with one is matched exactly instead.
  const { count, error } = await (trimmed.includes("*")
    ? query.in("email", [trimmed, trimmed.toLowerCase()])
    : query.ilike("email", exactIlikePattern(trimmed)));
  if (error) {
    logStep("Account lookup failed", { code: error.code ?? "" });
    // Unknown: invite to make an account. Someone who has one can sign in instead.
    return false;
  }
  return (count ?? 0) > 0;
}

// One live email per bundle per balance. Fails closed: no claim, no email.
async function claim(admin: Admin, key: string): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("claim_booking", {
      p_payment_intent_id: key,
      p_ttl_seconds: CLAIM_TTL_SECONDS,
    });
    if (error) {
      logStep("Claim failed", { code: error.code ?? "" });
      return false;
    }
    return data === true;
  } catch {
    return false;
  }
}

type Outcome =
  | { result: "skipped"; reason: string; appointmentId: number; certificateId?: number }
  | {
    result: "sent" | "send_failed" | "already_sent" | "dry_run" | "would_send";
    appointmentId: number;
    certificateId: number;
    stage: "low" | "used_up";
    remaining: number;
    hasAccount: boolean;
  };

async function handleBooking(env: Env, appointmentId: number, mode: "webhook" | "check"): Promise<Outcome> {
  const fetched = await acuity<AcuityAppointment>(env, `/appointments/${appointmentId}`);
  if (!fetched.ok || !fetched.data) {
    return { result: "skipped", reason: `appointment_lookup_${fetched.status || "failed"}`, appointmentId };
  }
  const appt = fetched.data;

  const skip = appointmentSkipReason(appt);
  if (skip) return { result: "skipped", reason: skip, appointmentId };

  const cert = await certificateFor(env, appt);
  if (!cert) return { result: "skipped", reason: "certificate_not_found", appointmentId };

  const stage = bundleStage(cert);
  if ("skip" in stage) return { result: "skipped", reason: stage.skip, appointmentId, certificateId: cert.id };

  const admin = createClient(env.supabaseUrl, env.serviceKey, { auth: { persistSession: false } });
  const email = (appt.email ?? "").trim();
  const hasAccount = await hasPortalAccount(admin, email);
  const base = { appointmentId, certificateId: cert.id, stage: stage.stage, remaining: stage.remaining, hasAccount };

  if (mode === "check") return { result: "would_send", ...base };
  if (!env.live) return { result: "dry_run", ...base };
  if (!env.resendApiKey) return { result: "skipped", reason: "no_resend_key", appointmentId, certificateId: cert.id };
  if (!(await claim(admin, claimKey(cert.id, stage.remaining)))) return { result: "already_sent", ...base };

  const firstName = (appt.firstName ?? "").trim();
  const message = stage.stage === "low"
    ? lowCreditEmail({
      firstName,
      packageName: stage.packageName,
      remainingSessions: stage.remaining,
      hasAccount,
      bundleCode: appt.certificate,
    })
    : creditsDepletedEmail({
      firstName,
      packageName: stage.packageName,
      totalSessionsCompleted: stage.totalSessions,
      therapistName: therapistFor(appt),
      hasAccount,
    });
  const sent = await sendHubEmail(env.resendApiKey, stage.stage === "low" ? "bundle_low" : "bundle_used_up", {
    from: FROM,
    to: [email],
    ...message,
  });
  return { result: sent.ok ? "sent" : "send_failed", ...base };
}

interface AcuityWebhook {
  id: number;
  event?: string;
  target?: string;
  status?: string;
}

async function ourWebhooks(env: Env, target: string): Promise<{ ok: boolean; status: number; hooks: AcuityWebhook[] }> {
  const list = await acuity<AcuityWebhook[]>(env, "/webhooks");
  const hooks = Array.isArray(list.data) ? list.data : [];
  return { ok: list.ok, status: list.status, hooks: hooks.filter((h) => h.target === target) };
}

async function handleMachine(env: Env, req: Request): Promise<Response> {
  let body: { action?: string; appointmentId?: number } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Send JSON: { action }" }, 400);
  }
  const target = `${env.supabaseUrl}/functions/v1/acuity-bundle-webhook`;

  if (body.action === "status") {
    const mine = await ourWebhooks(env, target);
    if (!mine.ok) return json({ error: `Acuity answered ${mine.status}` }, 502);
    return json({ live: env.live, webhooks: mine.hooks.map(({ id, event, status }) => ({ id, event, status })) });
  }

  if (body.action === "register") {
    const mine = await ourWebhooks(env, target);
    if (!mine.ok) return json({ error: `Acuity answered ${mine.status}` }, 502);
    const existing = mine.hooks.find((h) => h.event === WEBHOOK_EVENT);
    if (existing) return json({ registered: true, already: true, id: existing.id, status: existing.status });
    const created = await acuity<AcuityWebhook>(env, "/webhooks", {
      method: "POST",
      body: JSON.stringify({ event: WEBHOOK_EVENT, target }),
    });
    if (!created.ok || !created.data) return json({ error: `Acuity answered ${created.status}` }, 502);
    logStep("Webhook registered", { id: created.data.id });
    return json({ registered: true, already: false, id: created.data.id, status: created.data.status });
  }

  if (body.action === "check") {
    const id = Number(body.appointmentId);
    if (!Number.isInteger(id) || id <= 0) return json({ error: "check needs appointmentId" }, 400);
    return json(await handleBooking(env, id, "check"));
  }

  return json({ error: "action must be status, register or check" }, 400);
}

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const env = readEnv();
  if (!env) {
    logStep("Missing Acuity or Supabase settings");
    return json({ error: "Not configured" }, 500);
  }

  if (isMachineRequest(req)) return handleMachine(env, req);

  const raw = await req.text();
  if (!(await isValidAcuitySignature(raw, req.headers.get("x-acuity-signature"), env.acuityApiKey))) {
    return json({ error: "Unauthorized" }, 401);
  }

  const hook = parseWebhookBody(raw);
  if (!hook) return json({ error: "Unrecognised webhook" }, 400);
  if (!isBookingAction(hook.action)) return json({ ok: true, ignored: hook.action });

  // Always 200 once signed: a lookup that fails is logged, and Acuity isn't
  // asked to retry (the claim would stop a double send, but not a late one).
  const outcome = await handleBooking(env, hook.appointmentId, "webhook");
  logStep(env.live ? "Booking handled" : "DRY RUN - nothing sent", outcome);
  return json({ ok: true });
});
