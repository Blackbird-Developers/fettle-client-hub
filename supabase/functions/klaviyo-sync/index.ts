// klaviyo-sync: tells Klaviyo which client is due which email today.
//
// Run on weekday mornings by .github/workflows/klaviyo-sync.yml (x-cron-secret).
// It reads what the hub already knows (the Acuity copy, the Bundles snapshot,
// hub accounts), works out today's "signals" with ./logic.ts and sends each
// one to Klaviyo as an event. A Klaviyo flow triggered by that event sends the
// email whose `step` matches. docs/KLAVIYO_SYNC.md has the full picture.
//
// SAFE BY DEFAULT: a dry run (counts only, nothing sent to Klaviyo) unless the
// secret KLAVIYO_SYNC_LIVE is exactly "true". Other secrets:
//   KLAVIYO_PRIVATE_KEY   Klaviyo private API key (events + profiles write)
//   KLAVIYO_SYNC_SIGNALS  optional: "next_session,bundle,portal" (default all)
//   KLAVIYO_SYNC_MAX      optional: signals per run, at most 100
//
// Bodies:
//   {}                        the daily run
//   { "testEmail": "..." }    sends one sample of every step to that address
//                             only (to build and test the flows in Klaviyo),
//                             regardless of the live flag
//
// Nobody is sent the same step twice (klaviyo_signals.dedupe_key is unique and
// the row is claimed before Klaviyo is called), nobody suppressed or marked
// Not continuing gets anything, and nobody gets two signals within 5 days.
//
// PRIVACY: Klaviyo receives an email, a first name and the few fields the
// emails show. Never session notes, the reason for therapy or payment details.
// Logs carry counts and masked emails only.
//
// DEPLOY: imports ../admin-analytics/logic.ts and ../_shared, so deploy with
// the Supabase CLI (`supabase functions deploy klaviyo-sync`). Needs the
// klaviyo_signals migration first.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { hasCronSecret } from "../_shared/auth.ts";
import {
  DAY_MS,
  type PlannedSignal,
  type SentSignal,
  type SessionInput,
  klaviyoEventBody,
  maskEmail,
  parseBundleRows,
  planSignals,
  readConfig,
  sampleSignals,
} from "./logic.ts";

const KLAVIYO_EVENTS_URL = "https://a.klaviyo.com/api/events";
const KLAVIYO_REVISION = "2024-10-15";
const PAGE = 1000;
/** The hub's own portal invitation counts as an email for this many days. */
const HUB_INVITE_GAP_DAYS = 14;

const logStep = (step: string, details?: unknown) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[KLAVIYO-SYNC] ${step}${detailsStr}`);
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" }, status });

async function readAll<T>(label: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`Failed to read ${label}: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
}

async function postToKlaviyo(key: string, body: unknown): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(KLAVIYO_EVENTS_URL, {
      method: "POST",
      headers: {
        Authorization: `Klaviyo-API-Key ${key}`,
        revision: KLAVIYO_REVISION,
        "Content-Type": "application/vnd.api+json",
        Accept: "application/vnd.api+json",
      },
      body: JSON.stringify(body),
    });
    if (res.ok) return;
    // Rate limits and server errors are retried; the status is all we log.
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    throw new Error(`Klaviyo answered ${res.status}`);
  }
}

serve(async (req) => {
  try {
    if (!hasCronSecret(req)) return json({ error: "Unauthorized" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "Supabase isn't configured." }, 500);
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

    const config = readConfig((name) => Deno.env.get(name));
    const klaviyoKey = Deno.env.get("KLAVIYO_PRIVATE_KEY") ?? "";
    const now = Date.now();

    let body: { testEmail?: unknown } = {};
    try {
      body = await req.json();
    } catch (_e) {
      // No body is the daily run.
    }

    // Samples for building the flows in Klaviyo: one address, never clients.
    if (body.testEmail !== undefined) {
      const email = typeof body.testEmail === "string" ? body.testEmail.trim().toLowerCase() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "testEmail isn't an email address." }, 400);
      if (!klaviyoKey) return json({ error: "KLAVIYO_PRIVATE_KEY isn't set." }, 500);
      const samples = sampleSignals(email, now);
      for (const sample of samples) await postToKlaviyo(klaviyoKey, klaviyoEventBody(sample, now));
      logStep("Samples sent", { to: maskEmail(email), count: samples.length });
      return json({ test: true, sent: samples.length, steps: samples.map((s) => s.step) });
    }

    // 1. What the hub knows.
    const sessionRows = await readAll<{
      id: number; customer_key: string; first_name: string | null; calendar: string | null; category: string | null; datetime: string;
    }>("acuity_appointments", (from, to) =>
      admin
        .from("acuity_appointments")
        .select("id, customer_key, first_name, calendar, category, datetime")
        .eq("canceled", false)
        .in("kind", ["therapy", "intro", "assessment"])
        .like("customer_key", "email:%")
        .order("id")
        .range(from, to)
    );
    const sessions: SessionInput[] = sessionRows.map((row) => ({
      id: row.id,
      customerKey: row.customer_key,
      firstName: row.first_name,
      calendar: row.calendar,
      category: row.category,
      at: Date.parse(row.datetime),
    }));

    const { data: snapshot, error: snapshotError } = await admin
      .from("admin_snapshots").select("data, generated_at").eq("source", "admin-bundles").maybeSingle();
    if (snapshotError) throw new Error(`Failed to read the Bundles snapshot: ${snapshotError.message}`);
    // A stale snapshot would send expiry emails about sessions already used.
    const snapshotFresh = !!snapshot?.generated_at && now - Date.parse(snapshot.generated_at) < DAY_MS;
    const bundles = snapshotFresh ? parseBundleRows(snapshot?.data?.bundles?.rows) : [];
    if (!snapshotFresh) config.signals.delete("bundle");

    const profiles = await readAll<{ email: string | null }>("profiles", (from, to) =>
      admin.from("profiles").select("email").order("id").range(from, to)
    );
    const portalEmails = new Set<string>();
    for (const p of profiles) if (p.email?.trim()) portalEmails.add(p.email.trim().toLowerCase());

    const suppressed = new Set(
      (await readAll<{ email: string }>("email_suppressions", (from, to) =>
        admin.from("email_suppressions").select("email").order("email").range(from, to)
      )).map((row) => row.email)
    );

    const notContinuing = new Set<string>();
    {
      const { data, error } = await admin.from("customer_followups").select("customer_key").eq("outcome", "not_continuing");
      // 42703 = the outcomes migration isn't applied, so nobody can be marked.
      if (error && error.code !== "42703") throw new Error(`Failed to read follow-ups: ${error.message}`);
      for (const row of data ?? []) notContinuing.add(row.customer_key);
    }

    const inviteSince = new Date(now - HUB_INVITE_GAP_DAYS * DAY_MS).toISOString();
    const recentlyInvited = new Set(
      (await readAll<{ email: string }>("email_sends", (from, to) =>
        admin.from("email_sends").select("email").eq("status", "sent").gte("sent_at", inviteSince).order("id").range(from, to)
      )).map((row) => row.email)
    );

    const sentRows = await readAll<{ email: string; dedupe_key: string; step: string; sent_at: string | null; created_at: string }>(
      "klaviyo_signals",
      (from, to) =>
        admin.from("klaviyo_signals").select("email, dedupe_key, step, sent_at, created_at").order("created_at").range(from, to)
    );
    const sent: SentSignal[] = sentRows.map((row) => ({
      email: row.email,
      dedupeKey: row.dedupe_key,
      step: row.step,
      sentAt: Date.parse(row.sent_at ?? row.created_at),
    }));

    // 2. Today's signals.
    const plan = planSignals({ now, sessions, bundles, portalEmails, suppressed, notContinuing, recentlyInvited, sent, config });
    const bySteps: Record<string, number> = {};
    for (const signal of plan.signals) bySteps[signal.step] = (bySteps[signal.step] ?? 0) + 1;
    const summary = {
      live: config.live,
      signals: [...config.signals],
      bundlesSnapshotFresh: snapshotFresh,
      planned: plan.signals.length,
      bySteps,
      held: plan.held,
    };

    if (!config.live) {
      logStep("Dry run", summary);
      return json({ ...summary, dryRun: true, sent: 0 });
    }
    if (!klaviyoKey) return json({ error: "KLAVIYO_PRIVATE_KEY isn't set." }, 500);

    // 3. Claim, then send. A failed send releases the claim for the next run.
    let delivered = 0;
    let failed = 0;
    for (const signal of plan.signals as PlannedSignal[]) {
      const { data: claim, error: claimError } = await admin
        .from("klaviyo_signals")
        .insert({
          dedupe_key: signal.dedupeKey,
          email: signal.email,
          customer_key: signal.customerKey,
          signal_type: signal.type,
          step: signal.step,
          metric: signal.metric,
        })
        .select("id")
        .maybeSingle();
      if (claimError?.code === "23505") continue; // another run has it
      if (claimError || !claim) {
        failed++;
        logStep("Claim failed", { step: signal.step, code: claimError?.code });
        continue;
      }
      try {
        await postToKlaviyo(klaviyoKey, klaviyoEventBody(signal, now));
        await admin.from("klaviyo_signals").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", claim.id);
        delivered++;
      } catch (error) {
        failed++;
        await admin.from("klaviyo_signals").delete().eq("id", claim.id);
        logStep("Send failed", { step: signal.step, to: maskEmail(signal.email), reason: error instanceof Error ? error.message : "unknown" });
      }
    }

    logStep("Done", { ...summary, sent: delivered, failed });
    return json({ ...summary, dryRun: false, sent: delivered, failed });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[KLAVIYO-SYNC] failed:", message);
    return json({ error: message }, 500);
  }
});
