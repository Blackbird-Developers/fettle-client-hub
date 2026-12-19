// admin-review-sms — staff only. POST {} returns what Admin > Reviews shows
// about the Trustpilot texts: whether they're live, which clients they go
// to, whether Sendmode and the Trustpilot link are set up (true or false
// only, never a value), the Sendmode credit balance, and the texts so far.
//
// PRIVACY: no customer key, number, hash or token leaves here; each text is
// its dates, statuses and service only.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { getCaller, unauthorized } from "../_shared/auth.ts";
import { creditBalance } from "../_shared/sendmode.ts";
import { type ReviewSmsRow, parseAudience, senderId, trustpilotUrl } from "../review-sms/logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** The texts the page lists and counts: the last 400 days. */
const HISTORY_DAYS = 400;
const MAX_ROWS = 5000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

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

    const accessKey = Deno.env.get("SENDMODE_ACCESS_KEY")?.trim() || null;
    const callbackSecret = Deno.env.get("SENDMODE_CALLBACK_SECRET") ?? "";
    const settings = {
      live: Deno.env.get("REVIEW_SMS_LIVE") === "true",
      audience: parseAudience(Deno.env.get("REVIEW_SMS_AUDIENCE")),
      sendmodeKeySet: accessKey !== null,
      trustpilotUrlSet: trustpilotUrl(Deno.env.get("TRUSTPILOT_REVIEW_URL")) !== null,
      deliveryReportsSet: callbackSecret.length >= 24,
      senderId: senderId(Deno.env.get("SENDMODE_SENDER_ID")),
    };

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();
    const [texts, optOuts, credits] = await Promise.all([
      admin
        .from("review_sms")
        .select("created_at, sent_at, status, delivery, opted_out_at, service, error")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(MAX_ROWS),
      admin.from("sms_suppressions").select("phone_hash", { count: "exact", head: true }),
      accessKey ? creditBalance(accessKey) : Promise.resolve(null),
    ]);
    if (texts.error) {
      // Before the migration is applied.
      if (texts.error.code === "42P01") return json({ settings, credits, notSetUp: true, rows: [], optOutsTotal: 0 });
      throw new Error(`read ${texts.error.code}`);
    }
    if (optOuts.error) throw new Error(`read opt-outs ${optOuts.error.code}`);

    const rows: ReviewSmsRow[] = (texts.data ?? []).map((r) => ({
      createdAt: r.created_at,
      sentAt: r.sent_at,
      status: r.status,
      delivery: r.delivery,
      optedOut: r.opted_out_at !== null,
      service: r.service,
      error: r.error,
    }));
    return json({ settings, credits, notSetUp: false, rows, optOutsTotal: optOuts.count ?? 0 });
  } catch (error) {
    console.error("admin-review-sms failed:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
});
