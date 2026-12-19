import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { isMachineRequest } from "../_shared/auth.ts";
import { sendSms } from "../_shared/sendmode.ts";
import { buildHistories, parseSessionRows } from "../admin-analytics/logic.ts";
import {
  type Audience,
  type ReviewCandidate,
  type RunSummary,
  type SkipContext,
  emptySummary,
  irishMobile,
  isSendingHour,
  maxPerRun,
  nationalNumber,
  newOptOutToken,
  optOutUrl,
  parseAudience,
  phoneHash,
  reviewCandidates,
  reviewText,
  senderId,
  skipReason,
  trustpilotUrl,
} from "./logic.ts";

// Trustpilot review request texts. See logic.ts for who is due one.
//
// The day after a client's third paid therapy session, one text through
// Sendmode with Fettle's Trustpilot link and an opt-out link. Everyone who
// reaches that point is asked once, the same way, whatever they thought of
// their sessions: Trustpilot doesn't allow choosing who to ask.
//
// AUTH (see docs/edge-function-auth.md): machine only, x-cron-secret
// (REMINDER_CRON_SECRET, sent by pg_cron on weekdays at 11:00 UTC) or the
// service-role key. It texts clients, so nothing else may call it.
//   {}                     the daily run
//   { testPhone: "087..." } one sample text, with a made-up name, to that
//                          Irish mobile; not recorded
//
// LIVE SWITCH: env REVIEW_SMS_LIVE === "true" sends and records. Otherwise
// dry run: the log and the response say who would have been texted (Acuity
// ids only), and nothing is written or sent. A dry run needs no Sendmode key
// or Trustpilot link, so it can be read before Sendmode is set up.
// Settings:
//   SENDMODE_ACCESS_KEY    Sendmode access key (needed to send)
//   TRUSTPILOT_REVIEW_URL  Fettle's Trustpilot review link (needed to send)
//   SENDMODE_SENDER_ID     the name the text comes from (default Fettle)
//   REVIEW_SMS_AUDIENCE    "consented" (default): only clients who ticked
//                          marketing consent on my.fettle.ie; "everyone":
//                          every client due, with the opt-out link
//   REVIEW_SMS_MAX_PER_RUN default 30: more due than that sends nothing
//
// PRIVACY: logs and responses carry Acuity ids and counts only, never a
// number, a name or the text. review_sms keeps a hash of the number.

/** The session copy must have been refreshed within this long. */
const MAX_COPY_AGE_MS = 6 * 60 * 60 * 1000;
const CHUNK = 200;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const logStep = (step: string, details?: Record<string, unknown>) =>
  console.log(`[REVIEW-SMS] ${step}${details ? ` - ${JSON.stringify(details)}` : ""}`);

interface Env {
  supabaseUrl: string;
  serviceKey: string;
  accessKey: string | null;
  trustpilotUrl: string | null;
  senderId: string;
  live: boolean;
  audience: Audience;
  maxPerRun: number;
}

function readEnv(): Env | null {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return null;
  return {
    supabaseUrl,
    serviceKey,
    accessKey: Deno.env.get("SENDMODE_ACCESS_KEY")?.trim() || null,
    trustpilotUrl: trustpilotUrl(Deno.env.get("TRUSTPILOT_REVIEW_URL")),
    senderId: senderId(Deno.env.get("SENDMODE_SENDER_ID")),
    live: Deno.env.get("REVIEW_SMS_LIVE") === "true",
    audience: parseAudience(Deno.env.get("REVIEW_SMS_AUDIENCE")),
    maxPerRun: maxPerRun(Deno.env.get("REVIEW_SMS_MAX_PER_RUN")),
  };
}

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

interface SessionDetail {
  /** The booking's Irish mobile in 353... form, or null. */
  mobile: string | null;
  phoneHash: string | null;
  firstName: string | null;
}

async function sessionDetails(db: SupabaseClient, ids: number[]): Promise<Map<number, SessionDetail>> {
  const byId = new Map<number, SessionDetail>();
  for (const part of chunks(ids)) {
    const { data, error } = await db.from("acuity_appointments").select("id, phone, first_name").in("id", part);
    if (error) throw new Error(`Failed to read sessions: ${error.code}`);
    for (const row of data ?? []) {
      const mobile = irishMobile(typeof row.phone === "string" ? row.phone : null);
      byId.set(row.id, {
        mobile,
        phoneHash: mobile ? await phoneHash(mobile) : null,
        firstName: typeof row.first_name === "string" ? row.first_name : null,
      });
    }
  }
  return byId;
}

/** Clients (email:... keys) who ticked marketing consent on my.fettle.ie and haven't turned it off. */
async function consentedClients(db: SupabaseClient, keys: string[]): Promise<Set<string>> {
  const consented = new Set<string>();
  const emails = keys.filter((k) => k.startsWith("email:")).map((k) => k.slice("email:".length));
  for (const part of chunks(emails)) {
    const { data: profiles, error } = await db.from("profiles").select("user_id, email").in("email", part);
    if (error) throw new Error(`Failed to read profiles: ${error.code}`);
    const byUser = new Map<string, string>();
    for (const p of profiles ?? []) {
      if (typeof p.email === "string") byUser.set(p.user_id, `email:${p.email.trim().toLowerCase()}`);
    }
    if (byUser.size === 0) continue;
    const { data: consents, error: consentError } = await db
      .from("user_consent")
      .select("user_id")
      .in("user_id", [...byUser.keys()])
      .eq("consent_type", "marketing")
      .eq("consented", true);
    if (consentError) throw new Error(`Failed to read consent: ${consentError.code}`);
    for (const c of consents ?? []) {
      const key = byUser.get(c.user_id);
      if (key) consented.add(key);
    }
  }
  return consented;
}

async function skipContext(
  db: SupabaseClient,
  env: Env,
  candidates: ReviewCandidate[],
  details: Map<number, SessionDetail>,
): Promise<SkipContext> {
  const keys = [...new Set(candidates.map((c) => c.customerKey))];
  const phones = new Map<number, string | null>();
  for (const c of candidates) phones.set(c.sessionId, details.get(c.sessionId)?.phoneHash ?? null);
  const hashes = [...new Set([...phones.values()].filter((h): h is string => !!h))];

  const askedClients = new Set<string>();
  for (const part of chunks(keys)) {
    const { data, error } = await db.from("review_sms").select("customer_key").in("customer_key", part);
    if (error) throw new Error(`Failed to read texts: ${error.code}`);
    for (const row of data ?? []) askedClients.add(row.customer_key);
  }

  const askedPhones = new Set<string>();
  const suppressed = new Set<string>();
  for (const part of chunks(hashes)) {
    const [asked, opted] = await Promise.all([
      db.from("review_sms").select("phone_hash").in("phone_hash", part),
      db.from("sms_suppressions").select("phone_hash").in("phone_hash", part),
    ]);
    if (asked.error) throw new Error(`Failed to read texts: ${asked.error.code}`);
    if (opted.error) throw new Error(`Failed to read opt-outs: ${opted.error.code}`);
    for (const row of asked.data ?? []) askedPhones.add(row.phone_hash);
    for (const row of opted.data ?? []) suppressed.add(row.phone_hash);
  }

  return {
    askedClients,
    askedPhones,
    phones,
    suppressed,
    consented: await consentedClients(db, keys),
    audience: env.audience,
  };
}

async function run(db: SupabaseClient, env: Env, now: number): Promise<RunSummary | { error: string }> {
  const summary = emptySummary(env.live, env.audience);
  if (!isSendingHour(now)) {
    summary.quiet = true;
    return summary;
  }
  if (env.live && (!env.accessKey || !env.trustpilotUrl)) {
    return { error: "REVIEW_SMS_LIVE is on but SENDMODE_ACCESS_KEY or TRUSTPILOT_REVIEW_URL isn't set, so nothing was sent." };
  }

  const { data: state, error: stateError } = await db
    .from("acuity_sync_state")
    .select("last_refreshed_at")
    .eq("id", true)
    .maybeSingle();
  if (stateError) throw new Error(`Failed to read sync state: ${stateError.code}`);
  const refreshed = Date.parse(state?.last_refreshed_at ?? "");
  if (!Number.isFinite(refreshed) || now - refreshed > MAX_COPY_AGE_MS) {
    return { error: "The session copy hasn't been refreshed in 6 hours, so nothing was checked." };
  }

  const { data: raw, error: rowsError } = await db.rpc("admin_analytics_sessions");
  if (rowsError) throw new Error(`Failed to read sessions: ${rowsError.code}`);
  const { candidates, counts } = reviewCandidates(buildHistories(parseSessionRows(raw)), now);
  summary.counts = counts;
  summary.candidates = candidates.length;
  if (candidates.length === 0) return summary;

  const details = await sessionDetails(db, candidates.map((c) => c.sessionId));
  const ctx = await skipContext(db, env, candidates, details);

  const due: ReviewCandidate[] = [];
  for (const candidate of candidates) {
    const reason = skipReason(candidate, ctx);
    if (reason) {
      summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
      continue;
    }
    due.push(candidate);
  }

  summary.due = due.length;
  summary.sessions = due.map((c) => ({ sessionId: c.sessionId, days: c.days, service: c.service }));
  if (due.length > env.maxPerRun) {
    summary.overCap = true;
    return summary;
  }
  if (!env.live) return summary;

  // Two clients sharing one number (a couple, say) get one text between them.
  const claimedPhones = new Set<string>();
  for (const c of due) {
    const detail = details.get(c.sessionId)!;
    const hash = detail.phoneHash!;
    if (claimedPhones.has(hash)) {
      summary.skipped.already_asked = (summary.skipped.already_asked ?? 0) + 1;
      continue;
    }
    claimedPhones.add(hash);

    const token = newOptOutToken();
    // Claim first: the unique customer_key and session_id stop a second run
    // sending again.
    const { data: claimed, error: claimError } = await db
      .from("review_sms")
      .insert({
        customer_key: c.customerKey,
        session_id: c.sessionId,
        calendar_id: c.calendarId,
        service: c.service,
        session_number: c.sessionNumber,
        phone_hash: hash,
        status: "claimed",
        token,
      })
      .select("id")
      .single();
    if (claimError || !claimed) {
      if (claimError?.code !== "23505") logStep("Claim failed", { sessionId: c.sessionId, code: claimError?.code });
      continue;
    }

    const text = reviewText({ firstName: detail.firstName, trustpilotUrl: env.trustpilotUrl!, optOutUrl: optOutUrl(token) });
    const result = await sendSms(env.accessKey!, {
      to: nationalNumber(detail.mobile!),
      text: text.text,
      senderId: env.senderId,
      customerId: claimed.id,
    });
    if (result.ok) summary.sent++;
    else summary.failed++;
    const { error: updateError } = await db
      .from("review_sms")
      .update({
        status: result.ok ? "sent" : "failed",
        error: result.error,
        parts: text.parts,
        sent_at: new Date().toISOString(),
      })
      .eq("id", claimed.id);
    if (updateError) logStep("Send not recorded", { sessionId: c.sessionId, code: updateError.code });
  }
  return summary;
}

async function sendTest(env: Env, mobile: string): Promise<{ sent: boolean; error: string | null; parts: number }> {
  const text = reviewText({ firstName: "Sam", trustpilotUrl: env.trustpilotUrl!, optOutUrl: optOutUrl(newOptOutToken()) });
  const result = await sendSms(env.accessKey!, {
    to: nationalNumber(mobile),
    text: text.text,
    senderId: env.senderId,
    customerId: "test",
  });
  return { sent: result.ok, error: result.error, parts: text.parts };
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
    if (typeof body?.testPhone === "string") {
      const mobile = irishMobile(body.testPhone);
      if (!mobile) return json({ error: "testPhone must be an Irish mobile number" }, 400);
      if (!env.accessKey || !env.trustpilotUrl) {
        return json({ error: "Set SENDMODE_ACCESS_KEY and TRUSTPILOT_REVIEW_URL first" }, 400);
      }
      const result = await sendTest(env, mobile);
      logStep(result.sent ? "Test text sent" : "Test text failed", { error: result.error, parts: result.parts });
      return json({ testSent: result.sent, error: result.error, parts: result.parts });
    }

    const db = createClient(env.supabaseUrl, env.serviceKey, { auth: { persistSession: false } });
    const result = await run(db, env, Date.now());
    if ("error" in result) {
      logStep("Nothing checked", { reason: result.error });
      return json(result, 503);
    }
    logStep(
      result.quiet
        ? "Outside sending hours - nothing checked"
        : result.overCap
          ? `Over the cap of ${env.maxPerRun} - nothing sent`
          : env.live
            ? "Run complete"
            : "DRY RUN - nothing sent or recorded",
      { ...result, sendmodeKeySet: env.accessKey !== null, trustpilotUrlSet: env.trustpilotUrl !== null },
    );
    return json({ ...result, sendmodeKeySet: env.accessKey !== null, trustpilotUrlSet: env.trustpilotUrl !== null });
  } catch (error) {
    logStep("Failed", { message: error instanceof Error ? error.message : "unknown" });
    return json({ error: "Internal error" }, 500);
  }
});
