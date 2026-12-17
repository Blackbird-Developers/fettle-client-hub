// checkin-response: records what a client chose in their day-7 check-in
// email (see ../checkin-emails). Called by the hub's /check-in page:
//   POST { t, c }           c = "book" or "times", when the page opens
//                           (before it sends them on to booking)
//   POST { t, c: "stop", reason }
//                           when they pick why they're stopping for now
// The latest choice is kept; a reason is kept only with "stop".
//
// AUTH (see docs/edge-function-auth.md): none. The random token in the link
// (24 bytes, one per email) is the only key, and it can only set the choice
// and reason of its own check-in. The answer is the same whether or not the
// token exists, so it can't be used to test tokens.
//
// GET does nothing on purpose: link scanners open links in emails.
//
// PRIVACY: logs carry the choice only, never the token or the client.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { parseCheckinResponse } from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      console.error("checkin-response: missing env");
      return json({ error: "Function not fully configured" }, 500);
    }

    const parsed = parseCheckinResponse(await req.json().catch(() => null));
    if (!parsed) return json({ error: "invalid_link" }, 400);

    const now = new Date().toISOString();
    const update: Record<string, string> = { choice: parsed.choice, choice_at: now };
    if (parsed.reason) {
      update.reason = parsed.reason;
      update.reason_at = now;
    }
    const { error } = await createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
      .from("checkin_emails")
      .update(update)
      .eq("token", parsed.token)
      .eq("arm", "email");
    if (error) throw new Error(error.code ?? "update_failed");

    console.log("checkin-response recorded", { choice: parsed.choice, reason: parsed.reason ?? null });
    return json({ ok: true });
  } catch (error) {
    console.error("checkin-response failed:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
});
