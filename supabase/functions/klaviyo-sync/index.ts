// klaviyo-sync: keeps Klaviyo in step with what the hub knows about each client.
//
// Called by .github/workflows/klaviyo-sync.yml (x-cron-secret) after each
// refresh of the Acuity copy. It builds every client's current state (sessions
// completed, next session booked, portal account yes/no, bundle sessions left
// and expiry...), compares it with what Klaviyo was last sent
// (klaviyo_sync_state) and sends only the differences:
//   - the profile, when any detail changed
//   - an event, when something happened (session completed, session booked,
//     portal account created, bundle used up)
// Klaviyo flows do the emailing and the waiting. docs/KLAVIYO_SYNC.md.
//
// SAFE BY DEFAULT: a dry run (counts only, nothing sent to Klaviyo, nothing
// saved) unless the secret KLAVIYO_SYNC_LIVE is exactly "true". Other secrets:
//   KLAVIYO_PRIVATE_KEY   Klaviyo private API key (profiles + events write)
//   KLAVIYO_SYNC_MAX      optional: profiles per run, at most 300
//
// Bodies:
//   {}                        a normal run
//   { "check": true }         read-only: counts how many of the hub's clients
//                             already have a Klaviyo profile. Sends and saves
//                             nothing, regardless of the live flag
//   { "testEmail": "..." }    sends one made-up profile and one of each event
//                             to that address only, to build the flows in
//                             Klaviyo; works regardless of the live flag
//
// The first time a client is seen only their profile is sent, never an event,
// so switching this on cannot start a flow for anyone's history.
//
// PRIVACY: Klaviyo receives an email, a first name and the fields listed in
// logic.ts profileProperties. Never session notes, the reason for therapy or
// payment details. Logs carry counts and masked emails only.
//
// DEPLOY: imports ../admin-analytics/logic.ts and ../_shared, so deploy with
// the Supabase CLI (`supabase functions deploy klaviyo-sync`). Needs the
// klaviyo_sync migration first.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { hasCronSecret } from "../_shared/auth.ts";
import { freeCallType } from "../admin-analytics/consultations.ts";
import {
  type ClientState,
  DAY_MS,
  FREE_CALL,
  FREE_CALL_LOOKBACK_DAYS,
  type PlannedUpdate,
  type SessionInput,
  buildStates,
  klaviyoEventBody,
  klaviyoProfileBody,
  maskEmail,
  parseBundleRows,
  parseStoredState,
  planSync,
  readConfig,
  sampleUpdate,
} from "./logic.ts";

const KLAVIYO_API = "https://a.klaviyo.com/api";
const KLAVIYO_REVISION = "2024-10-15";
const PAGE = 1000;
const CONCURRENCY = 4;
/** Emails per Klaviyo lookup in a check. */
const CHECK_BATCH = 100;

const logStep = (step: string, details?: unknown) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[KLAVIYO-SYNC] ${step}${detailsStr}`);
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" }, status });

async function readAll<T>(
  label: string,
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`Failed to read ${label}: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
}

async function postToKlaviyo(key: string, path: string, body: unknown): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${KLAVIYO_API}/${path}`, {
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
    throw new Error(`Klaviyo answered ${res.status} on ${path}`);
  }
}

/** How many of these emails already have a Klaviyo profile. Read-only. */
async function countExistingProfiles(key: string, emails: string[]): Promise<number> {
  const batches: string[][] = [];
  for (let i = 0; i < emails.length; i += CHECK_BATCH) batches.push(emails.slice(i, i + CHECK_BATCH));
  let found = 0;
  const worker = async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) {
      const filter = `any(email,[${batch.map((e) => JSON.stringify(e)).join(",")}])`;
      const url = `${KLAVIYO_API}/profiles?filter=${encodeURIComponent(filter)}&fields[profile]=email&page[size]=${CHECK_BATCH}`;
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(url, {
          headers: { Authorization: `Klaviyo-API-Key ${key}`, revision: KLAVIYO_REVISION, Accept: "application/vnd.api+json" },
        });
        if (res.ok) {
          const body = (await res.json()) as { data?: unknown[] };
          found += body.data?.length ?? 0;
          break;
        }
        if ((res.status === 429 || res.status >= 500) && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
          continue;
        }
        throw new Error(`Klaviyo answered ${res.status} on profiles`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return found;
}

/** Profile first, then its events. Throws if any call fails. */
async function sendUpdate(key: string, update: PlannedUpdate, now: number): Promise<void> {
  await postToKlaviyo(key, "profile-import", klaviyoProfileBody(update.email, update.state));
  for (const event of update.events) await postToKlaviyo(key, "events", klaviyoEventBody(update.email, event, now));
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

    let body: { testEmail?: unknown; check?: unknown } = {};
    try {
      body = await req.json();
    } catch (_e) {
      // No body is a normal run.
    }

    // A made-up client for building the flows in Klaviyo: one address only.
    if (body.testEmail !== undefined) {
      const email = typeof body.testEmail === "string" ? body.testEmail.trim().toLowerCase() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "testEmail isn't an email address." }, 400);
      if (!klaviyoKey) return json({ error: "KLAVIYO_PRIVATE_KEY isn't set." }, 500);
      const sample = sampleUpdate(email, now);
      await sendUpdate(klaviyoKey, sample, now);
      logStep("Sample sent", { to: maskEmail(email), events: sample.events.length });
      return json({ test: true, events: sample.events.map((e) => e.metric) });
    }

    // 1. What the hub knows.
    const sessionRows = await readAll<{
      id: number; customer_key: string; first_name: string | null; calendar: string | null; category: string | null; datetime: string;
      kind: string; labels: { name?: string | null }[] | null;
    }>("acuity_appointments", (from, to) =>
      admin
        .from("acuity_appointments")
        .select("id, customer_key, first_name, calendar, category, datetime, kind, labels")
        .eq("canceled", false)
        .in("kind", ["therapy", "intro", "assessment"])
        .like("customer_key", "email:%")
        .order("id")
        .range(from, to)
    );
    const { data: snapshot, error: snapshotError } = await admin
      .from("admin_snapshots").select("data, generated_at").eq("source", "admin-bundles").maybeSingle();
    if (snapshotError) throw new Error(`Failed to read the Bundles snapshot: ${snapshotError.message}`);

    // Half the picture would look like change (sessions gone, bundles used
    // up) and could start flows, so without both sources nothing is sent.
    const snapshotFresh = !!snapshot?.generated_at && now - Date.parse(snapshot.generated_at) < DAY_MS;
    if (sessionRows.length === 0 || !snapshotFresh) {
      logStep("Skipped", { sessions: sessionRows.length, snapshotFresh });
      return json({ skipped: true, reason: sessionRows.length === 0 ? "No sessions in the Acuity copy." : "The Bundles snapshot is over a day old." });
    }

    // Free 20-minute calls, for Plan 4 only. The hub files them as "excluded"
    // (never a session), so they are read apart and marked FREE_CALL.
    const callRows = (await readAll<{
      id: number; customer_key: string; first_name: string | null; calendar: string | null; datetime: string;
      type: string | null; labels: { name?: string | null }[] | null;
    }>("acuity_appointments", (from, to) =>
      admin
        .from("acuity_appointments")
        .select("id, customer_key, first_name, calendar, datetime, type, labels")
        .eq("canceled", false)
        .eq("kind", "excluded")
        .gte("datetime", new Date(now - FREE_CALL_LOOKBACK_DAYS * DAY_MS).toISOString())
        .like("customer_key", "email:%")
        .order("id")
        .range(from, to)
    )).filter((row) => freeCallType(row.type) !== null);

    const labelNames = (labels: { name?: string | null }[] | null) =>
      (Array.isArray(labels) ? labels : []).map((l) => (l?.name ?? "").trim()).filter(Boolean);
    const calls: SessionInput[] = callRows.map((row) => ({
      id: row.id,
      customerKey: row.customer_key,
      firstName: row.first_name,
      calendar: row.calendar,
      category: null,
      kind: FREE_CALL,
      labels: labelNames(row.labels),
      at: Date.parse(row.datetime),
    }));
    const sessions: SessionInput[] = sessionRows.map((row) => ({
      id: row.id,
      customerKey: row.customer_key,
      firstName: row.first_name,
      calendar: row.calendar,
      category: row.category,
      kind: row.kind,
      labels: labelNames(row.labels),
      at: Date.parse(row.datetime),
    })).concat(calls);

    const bundles = parseBundleRows((snapshot?.data as { bundles?: { rows?: unknown } } | null)?.bundles?.rows);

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

    const stored = new Map<string, ClientState>();
    for (const row of await readAll<{ email: string; state: unknown }>("klaviyo_sync_state", (from, to) =>
      admin.from("klaviyo_sync_state").select("email, state").order("email").range(from, to)
    )) {
      const state = parseStoredState(row.state);
      if (state) stored.set(row.email, state);
    }

    // 2. What changed.
    const states = buildStates({ now, sessions, bundles, portalEmails, suppressed, notContinuing });

    // Read-only question: are these people already in Klaviyo?
    if (body.check === true) {
      if (!klaviyoKey) return json({ error: "KLAVIYO_PRIVATE_KEY isn't set." }, 500);
      const emails = [...states.keys()].filter((email) => /^[^\s@,"\\]+@[^\s@,"\\]+$/.test(email));
      const alreadyInKlaviyo = await countExistingProfiles(klaviyoKey, emails);
      const result = { check: true, clients: states.size, checked: emails.length, alreadyInKlaviyo, notInKlaviyo: emails.length - alreadyInKlaviyo };
      logStep("Check", result);
      return json(result);
    }

    const plan = planSync(states, stored, now, config.max);
    const eventCounts: Record<string, number> = {};
    for (const update of plan.updates) for (const event of update.events) eventCounts[event.metric] = (eventCounts[event.metric] ?? 0) + 1;
    const summary = {
      live: config.live,
      clients: states.size,
      unchanged: plan.unchanged,
      toSend: plan.updates.length,
      firstTime: plan.updates.filter((u) => u.isNew).length,
      waitingForNextRun: plan.waiting,
      events: eventCounts,
    };

    if (!config.live) {
      logStep("Dry run", summary);
      return json({ ...summary, dryRun: true, sent: 0 });
    }
    if (!klaviyoKey) return json({ error: "KLAVIYO_PRIVATE_KEY isn't set." }, 500);

    // 3. Send, then remember what was sent. A client whose send fails is not
    //    remembered, so the next run tries again; Klaviyo ignores an event it
    //    already has (unique_id).
    let sent = 0;
    let failed = 0;
    const queue = [...plan.updates];
    const worker = async () => {
      for (let update = queue.shift(); update; update = queue.shift()) {
        try {
          await sendUpdate(klaviyoKey, update, now);
          const { error } = await admin
            .from("klaviyo_sync_state")
            .upsert({ email: update.email, state: update.state, synced_at: new Date().toISOString() });
          if (error) throw new Error(`state save failed (${error.code})`);
          if (update.events.length > 0) {
            // The hub's own record, for measuring the flows. Best effort.
            await admin.from("klaviyo_events").upsert(
              update.events.map((event) => ({ unique_id: event.uniqueId, email: update.email, metric: event.metric })),
              { onConflict: "unique_id", ignoreDuplicates: true }
            );
          }
          sent++;
        } catch (error) {
          failed++;
          logStep("Send failed", { to: maskEmail(update.email), reason: error instanceof Error ? error.message : "unknown" });
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    logStep("Done", { ...summary, sent, failed });
    return json({ ...summary, dryRun: false, sent, failed });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[KLAVIYO-SYNC] failed:", message);
    return json({ error: message }, 500);
  }
});
