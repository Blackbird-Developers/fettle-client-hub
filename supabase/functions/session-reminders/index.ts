import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isMachineRequest } from "../_shared/auth.ts";
import { checkPushReceipts } from "../_shared/push.ts";
import { runUpcomingReminders } from "./upcoming.ts";

// App push reminders 24 hours and 1 hour before sessions: POST
// { mode: "upcoming" } (see upcoming.ts and
// .github/workflows/session-push-reminders.yml).
//
// This function used to send a "We miss you" email to clients 14 days after
// their last session. It never ran on a schedule, and the day-7 check-in
// (../checkin-emails, 17 Dec 2026) replaces it, so a call without a mode
// now does nothing.
//
// AUTH: machine only, x-cron-secret (REMINDER_CRON_SECRET) or the
// service-role key.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (!isMachineRequest(req)) {
    return json({ error: "Unauthorized" }, 401);
  }

  try {
    const acuityUserId = Deno.env.get("ACUITY_USER_ID");
    const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!acuityUserId || !acuityApiKey) {
      throw new Error("Acuity credentials not configured");
    }
    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error("Supabase credentials not configured");
    }

    const { mode }: { mode?: string } = await req.json().catch(() => ({}));
    if (mode !== "upcoming") {
      return json(
        { error: 'Send { "mode": "upcoming" }. The inactivity email was replaced by the checkin-emails function.' },
        400,
      );
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const result = await runUpcomingReminders(supabase, btoa(`${acuityUserId}:${acuityApiKey}`));
    // Receipts for every push sent earlier (bookings, payments, reminders).
    const receipts = await checkPushReceipts(supabase);
    console.log("Upcoming session push reminders", JSON.stringify({ ...result, receipts }));
    return json({
      message: "Upcoming reminders complete",
      ...result,
      receiptsChecked: receipts.checked,
      receiptErrors: receipts.errors,
    });
  } catch (error: unknown) {
    console.error("Error in session-reminders function:", error instanceof Error ? error.message : "unknown");
    return json({ error: error instanceof Error ? error.message : "Internal error" }, 500);
  }
});
