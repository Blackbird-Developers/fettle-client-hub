// sms-optout — the opt-out link in each review text. The hub's /stop/<token>
// page calls it after the person presses the button (POST { token }); just
// opening the link does nothing, because link previews in messaging apps
// open links too.
//
// The number goes on sms_suppressions (by the hash on the text's row), so it
// gets no more texts from the hub. Appointment reminders that Acuity sends
// itself aren't affected.
//
// AUTH (see docs/edge-function-auth.md): the random token in the link (one
// per text) is the key. No JWT (config.toml).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { isOptOutToken } from "../review-sms/logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      console.error("sms-optout: missing env");
      return json({ error: "Function not fully configured" }, 500);
    }

    const body = await req.json().catch(() => ({}));
    const token = body?.token;
    if (!isOptOutToken(token)) return json({ error: "invalid_link" }, 400);

    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const { data: row, error } = await db.from("review_sms").select("id, phone_hash").eq("token", token).maybeSingle();
    if (error) throw new Error(`read ${error.code}`);
    if (!row) return json({ error: "invalid_link" }, 400);

    // An existing "blocked" row is kept as it is.
    const { error: suppressError } = await db
      .from("sms_suppressions")
      .upsert({ phone_hash: row.phone_hash, reason: "opted_out" }, { onConflict: "phone_hash", ignoreDuplicates: true });
    if (suppressError) throw new Error(`suppress ${suppressError.code}`);
    const { error: updateError } = await db
      .from("review_sms")
      .update({ opted_out_at: new Date().toISOString() })
      .eq("id", row.id)
      .is("opted_out_at", null);
    if (updateError) throw new Error(`update ${updateError.code}`);

    console.log("sms-optout recorded");
    return json({ ok: true });
  } catch (error) {
    console.error("sms-optout failed:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
});
