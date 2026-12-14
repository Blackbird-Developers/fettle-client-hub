import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { Resend } from "https://esm.sh/resend@2.0.0";
import { passwordResetEmail } from "./templates.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const logStep = (step: string, details?: any) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[SEND-PASSWORD-RESET] ${step}${detailsStr}`);
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    logStep("Function started");

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const resendApiKey = Deno.env.get("RESEND_API_KEY");

    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error("Supabase configuration missing");
    }

    if (!resendApiKey) {
      throw new Error("RESEND_API_KEY is not configured");
    }

    const { email, redirectTo } = await req.json();

    if (!email) {
      throw new Error("Email is required");
    }

    logStep("Processing password reset request", { email });

    // Create Supabase admin client
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // Generate password reset link using Admin API
    const { data, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: 'recovery',
      email: email,
      options: {
        redirectTo: redirectTo || 'https://my.fettle.ie/reset-password',
      },
    });

    if (linkError) {
      logStep("Failed to generate reset link", { error: linkError.message });
      // Check if the error is due to user not existing
      const msg = linkError.message?.toLowerCase() || "";
      if (msg.includes("not found") || msg.includes("unable to validate")) {
        throw new Error("no_account");
      }
      throw new Error(linkError.message);
    }

    if (!data?.properties?.action_link) {
      throw new Error("Failed to generate password reset link");
    }

    const resetLink = data.properties.action_link;
    logStep("Reset link generated successfully");

    // Send email via Resend
    const resend = new Resend(resendApiKey);

    const message = passwordResetEmail({ resetLink });

    const emailResponse = await resend.emails.send({
      from: "Fettle <noreply@notifications.fettle.ie>",
      to: [email],
      subject: message.subject,
      html: message.html,
    });

    logStep("Email response", { emailResponse });

    // Check if Resend returned an error
    if (emailResponse.error) {
      logStep("Resend API error", { error: emailResponse.error });
      throw new Error(emailResponse.error.message || "Failed to send email");
    }

    return new Response(JSON.stringify({
      success: true,
      message: "Password reset email sent successfully"
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (error: any) {
    logStep("ERROR", { message: error.message });
    const isNoAccount = error.message === "no_account";
    return new Response(
      JSON.stringify({
        success: false,
        error: error.message
      }),
      {
        status: isNoAccount ? 200 : 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );
  }
});
