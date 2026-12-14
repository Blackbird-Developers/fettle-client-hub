import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { Resend } from "https://esm.sh/resend@2.0.0";
import { isServiceRoleRequest } from "../_shared/serviceAuth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { sendPushToEmail } from "../_shared/push.ts";
import { creditsDepletedEmail } from "./templates.ts";

// AUTH: service-role key only. Called by book-with-package; with the anon key
// it was an open relay for Fettle-branded email to any address.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const logStep = (step: string, details?: any) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[CREDITS-DEPLETED] ${step}${detailsStr}`);
};

interface CreditsDepletedRequest {
  email: string;
  firstName: string;
  packageName: string;
  totalSessionsCompleted: number;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (!isServiceRoleRequest(req)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    logStep("Function started");

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) {
      throw new Error("RESEND_API_KEY not configured");
    }

    const resend = new Resend(resendApiKey);
    const body: CreditsDepletedRequest = await req.json();

    const { email, firstName, packageName, totalSessionsCompleted } = body;

    logStep("Sending credits depleted email", { email, totalSessionsCompleted });

    await resend.emails.send({
      from: "Fettle <noreply@notifications.fettle.ie>",
      to: [email],
      ...creditsDepletedEmail({ firstName, packageName, totalSessionsCompleted }),
    });

    logStep("Credits depleted email sent successfully");

    // Push to the app next to the email (best-effort, never throws).
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (supabaseUrl && serviceKey) {
      await sendPushToEmail(createClient(supabaseUrl, serviceKey), email, "credit_updates", {
        title: "Bundle complete",
        body: `You've used all ${totalSessionsCompleted} sessions of your ${packageName}. Tap to book your next one.`,
        path: "",
        data: { kind: "credits_depleted" },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: errorMessage });
    return new Response(JSON.stringify({ error: errorMessage }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});
