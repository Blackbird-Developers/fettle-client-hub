// The payment reminder email (unpaid-session-reminders). Kept apart from
// index.ts so the admin Email page can show it with sample data
// (src/lib/hubEmails.ts). Pure: no Deno or network imports.

const TIME_ZONE = "Europe/Dublin";
const HUB_URL = "https://my.fettle.ie/sessions";

export interface DueSession {
  id: number;
  type: string;
  therapist: string;
  datetime: string;
  price: string;
  daysBefore: number;
  firstName: string;
}

export function formatWhen(datetime: string): string {
  return new Intl.DateTimeFormat("en-IE", {
    timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long",
    hour: "numeric", minute: "2-digit",
  }).format(new Date(datetime));
}

export function paymentReminderSubject(sessionCount: number): string {
  return sessionCount > 1
    ? "Payment reminder for your upcoming sessions"
    : "Payment reminder for your upcoming session";
}

// Kept from the earlier house transactional template (send-booking-confirmation
// used to share it). Booking confirmations now use
// _shared/bookingConfirmationEmail.ts in Fettle’s email style.
export function reminderEmailHtml(firstName: string, sessions: DueSession[], year = new Date().getFullYear()): string {
  const details = sessions.map((s) => `
      <div style="background: #faf8f5; border-radius: 12px; padding: 24px; margin-bottom: 24px;">
        <div style="margin-bottom: 16px;">
          <p style="color: #666; font-size: 12px; text-transform: uppercase; margin: 0 0 4px 0;">Session Type</p>
          <p style="color: #1a1a1a; font-size: 16px; margin: 0; font-weight: 500;">${s.type}</p>
        </div>
        ${s.therapist ? `
        <div style="margin-bottom: 16px;">
          <p style="color: #666; font-size: 12px; text-transform: uppercase; margin: 0 0 4px 0;">Therapist</p>
          <p style="color: #1a1a1a; font-size: 16px; margin: 0; font-weight: 500;">${s.therapist}</p>
        </div>
        ` : ''}
        <div style="margin-bottom: 16px;">
          <p style="color: #666; font-size: 12px; text-transform: uppercase; margin: 0 0 4px 0;">Date &amp; Time</p>
          <p style="color: #1a1a1a; font-size: 16px; margin: 0; font-weight: 500;">${formatWhen(s.datetime)}</p>
        </div>
        <div style="border-top: 1px solid #e0e0e0; padding-top: 16px; margin-top: 16px;">
          <p style="color: #666; font-size: 12px; text-transform: uppercase; margin: 0 0 4px 0;">Amount Due</p>
          <p style="color: #c67c4e; font-size: 20px; margin: 0; font-weight: 600;">&euro;${s.price}</p>
        </div>
      </div>`).join("");

  const plural = sessions.length > 1;
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Payment Reminder</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f8f5f0;">
  <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
    <!-- Header -->
    <div style="text-align: center; margin-bottom: 32px;">
      <h1 style="color: #c67c4e; font-size: 28px; margin: 0; font-weight: 600;">fettle<span style="font-size: 14px; color: #666;">.ie</span></h1>
      <p style="color: #666; margin: 8px 0 0 0; font-size: 14px;">Your therapy journey starts here</p>
    </div>

    <!-- Main Card -->
    <div style="background: white; border-radius: 16px; padding: 32px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);">
      <h2 style="color: #1a1a1a; font-size: 24px; text-align: center; margin: 0 0 8px 0;">Payment Reminder</h2>
      <p style="color: #666; text-align: center; margin: 0 0 32px 0;">Hi ${firstName}, your upcoming ${plural ? "sessions haven't" : "session hasn't"} been paid for yet.</p>

      <!-- Session Details -->
      ${details}

      <!-- Pay Button -->
      <div style="text-align: center; margin-bottom: 24px;">
        <a href="${HUB_URL}" style="display: inline-block; background: #c67c4e; color: white; text-decoration: none; padding: 12px 32px; border-radius: 8px; font-weight: 500; font-size: 14px;">Pay for ${plural ? "Your Sessions" : "Your Session"}</a>
      </div>

      <!-- Need Help -->
      <div style="text-align: center; padding-top: 24px; border-top: 1px solid #e0e0e0;">
        <p style="color: #666; font-size: 14px; margin: 0;">
          Already sorted this, or have questions?<br>
          Contact us at <a href="mailto:operations@fettle.ie" style="color: #c67c4e;">operations@fettle.ie</a>
        </p>
      </div>
    </div>

    <!-- Footer -->
    <div style="text-align: center; margin-top: 32px;">
      <p style="color: #999; font-size: 12px; margin: 0;">
        © ${year} Fettle Therapy. All rights reserved.
      </p>
    </div>
  </div>
</body>
</html>
  `;
}
