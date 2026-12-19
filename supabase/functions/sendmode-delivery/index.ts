// sendmode-delivery — Sendmode's delivery reports for the review texts.
//
// Set in the Sendmode portal (Settings > API Settings > "Post Delivery
// Reports to URL") as
//   https://gxeoillrmjezpehmcvrh.supabase.co/functions/v1/sendmode-delivery?k=<SENDMODE_CALLBACK_SECRET>
// Sendmode adds EventID, Phonenumber, DataType, Status and CustomerID (the
// review_sms row id we sent). Its docs show the fields in the query string
// but call it a post, so both GET and POST (form body) are read. The page
// must answer True, or Sendmode treats the report as not received.
//
// AUTH (see docs/edge-function-auth.md): Sendmode signs nothing, so the
// unguessable k in the URL is the check (SENDMODE_CALLBACK_SECRET, set by
// Fettle). No JWT (config.toml).
//
// PRIVACY: the phone number in the report is never read, stored or logged.
// A number Sendmode reports as on its opt-out list is added to
// sms_suppressions by the hash already on the row.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { type Delivery, parseDeliveryStatus, replacesDelivery } from "../review-sms/logic.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const answer = (status = 200, body = "True") =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readParams(req: Request): Promise<URLSearchParams> {
  const params = new URL(req.url).searchParams;
  if (req.method === "POST") {
    const text = await req.text().catch(() => "");
    for (const [key, value] of new URLSearchParams(text)) if (!params.has(key)) params.set(key, value);
  }
  return params;
}

serve(async (req) => {
  if (req.method !== "GET" && req.method !== "POST") return answer(405, "False");

  const secret = Deno.env.get("SENDMODE_CALLBACK_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || secret.length < 24 || !supabaseUrl || !serviceKey) {
    console.error("sendmode-delivery: missing env");
    return answer(500, "False");
  }

  const params = await readParams(req);
  if (!constantTimeEqual(params.get("k") ?? "", secret)) return answer(403, "False");

  const id = params.get("CustomerID") ?? "";
  const delivery = parseDeliveryStatus(params.get("Status"));
  const eventId = (params.get("EventID") ?? "").trim();
  // Reports we can't place (the test text, an unknown status) are still
  // answered True so Sendmode doesn't keep sending them.
  if (!UUID.test(id) || delivery === null) {
    console.log("sendmode-delivery ignored", { known: UUID.test(id), status: delivery });
    return answer();
  }

  try {
    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const { data: row, error } = await db.from("review_sms").select("id, phone_hash, delivery").eq("id", id).maybeSingle();
    if (error) throw new Error(`read ${error.code}`);
    if (!row) {
      console.log("sendmode-delivery: no such text");
      return answer();
    }
    if (replacesDelivery((row.delivery as Delivery | null) ?? null, delivery)) {
      const { error: updateError } = await db
        .from("review_sms")
        .update({
          delivery,
          delivery_at: new Date().toISOString(),
          event_id: /^[0-9A-Za-z_-]{1,40}$/.test(eventId) ? eventId : null,
        })
        .eq("id", id);
      if (updateError) throw new Error(`update ${updateError.code}`);
    }
    if (delivery === "blocked") {
      const { error: blockError } = await db
        .from("sms_suppressions")
        .upsert({ phone_hash: row.phone_hash, reason: "blocked" }, { onConflict: "phone_hash", ignoreDuplicates: true });
      if (blockError) throw new Error(`suppress ${blockError.code}`);
    }
    console.log("sendmode-delivery recorded", { delivery });
    return answer();
  } catch (error) {
    // Not True, so Sendmode tries again later.
    console.error("sendmode-delivery failed:", error instanceof Error ? error.message : "unknown");
    return answer(500, "False");
  }
});
