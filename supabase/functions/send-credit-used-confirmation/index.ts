import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { bookingConfirmationHtml, bookingConfirmationText, creditUsedSubject, formatSessionWhen } from "../_shared/bookingConfirmationEmail.ts";
import { isServiceRoleRequest } from "../_shared/serviceAuth.ts";
import { sendHubEmail } from "../_shared/hubEmail.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const logStep = (step: string, details?: any) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[CREDIT-USED-CONFIRMATION] ${step}${detailsStr}`);
};

interface CreditUsedRequest {
  email: string;
  firstName: string;
  packageName: string;
  sessionDate: string;
  sessionTime: string;
  therapistName: string;
  remainingSessions: number;
  totalSessions: number;
  /** Optional: when sent, the date and time are formatted like every other booking email. */
  datetime?: string;
  timezone?: string;
  sessionType?: string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Only our own functions (book-with-package) may send this email.
  if (!isServiceRoleRequest(req)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  try {
    logStep("Function started");

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) {
      throw new Error("RESEND_API_KEY not configured");
    }

    const body: CreditUsedRequest = await req.json();

    const {
      email,
      firstName,
      packageName,
      sessionDate,
      sessionTime,
      therapistName,
      remainingSessions,
      totalSessions,
      datetime,
      timezone,
      sessionType,
    } = body;

    logStep("Sending credit used confirmation", { remainingSessions });

    const when = datetime ? formatSessionWhen(datetime, timezone) : { dateLabel: sessionDate, timeLabel: sessionTime };
    const emailInput = {
      firstName,
      sessionType: sessionType || "Therapy Session",
      therapistName,
      dateLabel: when.dateLabel,
      timeLabel: when.timeLabel,
      payment: { kind: "bundle" as const, packageName, remainingSessions, totalSessions },
    };

    const sent = await sendHubEmail(resendApiKey, "booking_confirmed_bundle", {
      from: "Fettle <noreply@notifications.fettle.ie>",
      to: [email],
      subject: creditUsedSubject(remainingSessions),
      html: bookingConfirmationHtml(emailInput),
      text: bookingConfirmationText(emailInput),
    });

    if (sent.ok) logStep("Email sent successfully");
    else logStep("Email failed", { status: sent.status });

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
