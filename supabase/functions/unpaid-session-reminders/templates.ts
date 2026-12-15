// The payment reminder email (unpaid-session-reminders). Kept apart from
// index.ts so the admin Email page can show it with sample data
// (src/lib/hubEmails.ts). Pure: no Deno or network imports.

import { formatSessionWhen, HUB_SESSIONS_URL } from "../_shared/bookingConfirmationEmail.ts";
import { buttonBlock, contactFooter, detailsBlock, emailLayout, escapeHtml } from "../_shared/emailLayout.ts";

const TIME_ZONE = "Europe/Dublin";

export interface DueSession {
  id: number;
  type: string;
  therapist: string;
  datetime: string;
  price: string;
  daysBefore: number;
  firstName: string;
}

export function paymentReminderSubject(sessionCount: number): string {
  return sessionCount > 1
    ? "Payment reminder for your upcoming sessions"
    : "Payment reminder for your upcoming session";
}

export function reminderEmailHtml(firstName: string, sessions: DueSession[]): string {
  const plural = sessions.length > 1;
  const name = escapeHtml(firstName?.trim() || "there");
  const unpaid = `your upcoming ${plural ? "sessions haven&rsquo;t" : "session hasn&rsquo;t"} been paid for yet.`;
  return emailLayout({
    title: "Payment reminder",
    preview: `Your${unpaid.slice(4)}`,
    heading: "Payment reminder",
    intro: `Hi ${name}, ${unpaid}`,
    blocks: [
      ...sessions.map((s) => {
        const { dateLabel, timeLabel } = formatSessionWhen(s.datetime, TIME_ZONE);
        return detailsBlock([
          ["When", escapeHtml(`${dateLabel} at ${timeLabel}`)],
          ...(s.therapist ? [["Therapist", escapeHtml(s.therapist)] as [string, string]] : []),
          ["Session", escapeHtml(s.type)],
          ["Amount due", `&euro;${escapeHtml(s.price)}`],
        ]);
      }),
      buttonBlock(`Pay for your ${plural ? "sessions" : "session"}`, HUB_SESSIONS_URL),
    ],
    footer: contactFooter("operations@fettle.ie", "Already sorted this, or have questions?"),
  });
}
