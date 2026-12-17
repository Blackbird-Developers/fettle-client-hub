// The emails the hub sends, for the admin Email page: what each one is, who
// gets it, what sends it, and its wording rendered with made-up sample data.
// Each preview calls the same template code the edge function sends with, so
// the page shows exactly what goes out. Klaviyo and Acuity send their own
// emails, which aren't listed here.

import {
  type BookingConfirmationInput,
  bookingConfirmationHtml,
  bookingConfirmationText,
  bookingConfirmedSubject,
  creditUsedSubject,
  formatSessionWhen,
  sessionMovedSubject,
} from "../../supabase/functions/_shared/bookingConfirmationEmail.ts";
import type { EmailAudience, HubEmailType } from "../../supabase/functions/_shared/emailTypes.ts";
import { buildSetupEmail } from "../../supabase/functions/admin-therapist-access/logic.ts";
import { lowCreditEmail } from "../../supabase/functions/book-with-package/templates.ts";
import {
  RECEIPT_FROM,
  RECEIPT_REPLY_TO,
  accreditationBody,
  receiptEmailHtml,
  receiptEmailText,
  receiptSubject,
} from "../../supabase/functions/admin-receipts/receipt.ts";
import { replyEmail } from "../../supabase/functions/chat-reply-emails/logic.ts";
import { checkinLinks } from "../../supabase/functions/checkin-emails/logic.ts";
import {
  CHECKIN_FROM,
  CHECKIN_REPLY_TO,
  CHECKIN_SUBJECT,
  checkinEmail,
} from "../../supabase/functions/checkin-emails/templates.ts";
import { alertEmail } from "../../supabase/functions/chat-visitor/logic.ts";
import { allTimesLink, slotLink } from "../../supabase/functions/first-session-emails/logic.ts";
import {
  FIRST_SESSION_FROM,
  FIRST_SESSION_REPLY_TO,
  firstSessionEmail,
} from "../../supabase/functions/first-session-emails/templates.ts";
import type { EmailSwitchId, EmailSwitches } from "../../supabase/functions/admin-hub-emails/switches.ts";
import { renderEmail as portalInviteEmail } from "../../supabase/functions/portal-adoption-emails/templates.ts";
import { refusalEmailHtml, refusalEmailRows, refusalTitle } from "../../supabase/functions/redeem-package-code/templates.ts";
import { creditsDepletedEmail } from "../../supabase/functions/send-credits-depleted/templates.ts";
import { passwordResetEmail } from "../../supabase/functions/send-password-reset/templates.ts";
import { paymentReminderSubject, reminderEmailHtml } from "../../supabase/functions/unpaid-session-reminders/templates.ts";

export type { EmailAudience };

/**
 * live: goes out today. off: built, but switched off. unused: deployed, but
 * nothing sends it. supabase: sent by Supabase Auth, not the hub's code.
 * For an email with a switch, the page replaces this with what the switch in
 * Supabase says (applySwitches); the value here is only the fallback.
 */
export type HubEmailStatus = "live" | "off" | "unused" | "supabase";

export type HubEmailGroup = "bookings" | "bundles" | "payments" | "account" | "chat" | "staff";

export interface RenderedEmail {
  subject: string;
  html: string;
  /** The plain-text version, when the email has one. */
  text?: string;
}

export interface HubEmail {
  /** A HubEmailType for emails the hub sends; other ids for the rest. */
  id: HubEmailType | "signup_confirmation" | "booking_confirmed_old" | "bundle_bought" | "monthly_credit_summary";
  name: string;
  group: HubEmailGroup;
  audience: EmailAudience;
  status: HubEmailStatus;
  /** The subject, with {placeholders} for the parts that change. */
  subjectPattern: string;
  /** When it goes out, or why it doesn't. */
  trigger: string;
  /** Who it's addressed to, when that isn't simply the audience. */
  to?: string;
  from: string;
  replyTo?: string;
  /** The edge function that sends it, or "Supabase Auth". */
  sentBy: string;
  /** Where its wording lives. */
  templatePath: string;
  /** What records that it went out. */
  record: string;
  /** Limits and other things worth knowing. */
  notes?: string[];
  /** The setting in Supabase that turns it on or off, when it has one. */
  switch?: EmailSwitch;
  /** What that setting says, once read (applySwitches); undefined until then. */
  switchOn?: boolean;
  /** The email with sample data. Absent when there's no template in the hub to show. */
  render?: () => RenderedEmail;
}

export interface EmailSwitch {
  id: EmailSwitchId;
  /** Set when the switch covers only some sends: the email's status then stays as it is. */
  covers?: string;
  /** What to say when it's on, and when it's off. */
  on: string;
  off: string;
}

export const AUDIENCE_LABELS: Record<EmailAudience, string> = {
  client: "Clients",
  visitor: "Website visitors",
  staff: "Staff",
  therapist: "Therapists",
};

export const GROUP_LABELS: Record<HubEmailGroup, string> = {
  bookings: "Bookings",
  bundles: "Bundles",
  payments: "Payments",
  account: "Accounts and the portal",
  chat: "Live chat",
  staff: "Staff and therapists",
};

export const STATUS_LABELS: Record<HubEmailStatus, string> = {
  live: "Sending",
  off: "Switched off",
  unused: "Not sent",
  supabase: "Sent by Supabase",
};

const FROM = "Fettle <noreply@notifications.fettle.ie>";
const FROM_HUB = "Fettle Hub <noreply@notifications.fettle.ie>";
const COUNTED = "Each send, with delivered, opened and clicked from Resend.";

// Made-up sample data. Never a real client, therapist or code.
const SAMPLE = {
  firstName: "Jamie",
  fullName: "Jamie Sample",
  email: "jamie@example.com",
  therapist: "Sam Taylor",
  staffName: "Robin",
  sessionType: "Individual Therapy",
  datetime: "2026-12-18T18:00:00Z",
  bundle: "5 Session Bundle",
  code: "SAMPLE-1234",
  link: "https://my.fettle.ie/reset-password#sample-link",
} as const;

function booking(payment: BookingConfirmationInput["payment"], rescheduled = false): BookingConfirmationInput {
  const { dateLabel, timeLabel } = formatSessionWhen(SAMPLE.datetime, "Europe/Dublin");
  return {
    firstName: SAMPLE.firstName,
    sessionType: SAMPLE.sessionType,
    therapistName: SAMPLE.therapist,
    dateLabel,
    timeLabel,
    payment,
    rescheduled,
  };
}

function bookingEmail(subject: string, input: BookingConfirmationInput): RenderedEmail {
  return { subject, html: bookingConfirmationHtml(input), text: bookingConfirmationText(input) };
}

const BOOKING_TEMPLATE = "supabase/functions/_shared/bookingConfirmationEmail.ts";

export const HUB_EMAILS: HubEmail[] = [
  {
    id: "booking_confirmed_card",
    name: "Booking confirmed: card payment",
    group: "bookings",
    audience: "client",
    status: "live",
    subjectPattern: "Booking Confirmed: {session type} on {date}",
    trigger:
      "A client pays for a session in the hub. Not sent when the hub finds the booking was already made, so nobody gets two.",
    from: FROM,
    sentBy: "confirm-payment-and-book",
    templatePath: BOOKING_TEMPLATE,
    record: COUNTED,
    render: () => {
      const input = booking({ kind: "card", amountCents: 9500, receiptUrl: "https://pay.stripe.com/receipts/sample" });
      return bookingEmail(bookingConfirmedSubject(input.sessionType, input.dateLabel), input);
    },
  },
  {
    id: "booking_confirmed_referral",
    name: "Booking confirmed: referral credit",
    group: "bookings",
    audience: "client",
    status: "live",
    subjectPattern: "Booking Confirmed: {session type} on {date}",
    trigger: "A client books a session with a referral credit.",
    from: FROM,
    sentBy: "book-with-credit",
    templatePath: BOOKING_TEMPLATE,
    record: COUNTED,
    render: () => {
      const input = booking({ kind: "referral" });
      return bookingEmail(bookingConfirmedSubject(input.sessionType, input.dateLabel), input);
    },
  },
  {
    id: "booking_confirmed_bundle",
    name: "Booking confirmed: bundle credit",
    group: "bookings",
    audience: "client",
    status: "live",
    subjectPattern: "Session Booked - {n} credits remaining",
    trigger: "A client books a session with a bundle credit.",
    from: FROM,
    sentBy: "send-credit-used-confirmation (called by book-with-package)",
    templatePath: BOOKING_TEMPLATE,
    record: COUNTED,
    render: () =>
      bookingEmail(
        creditUsedSubject(3),
        booking({ kind: "bundle", packageName: SAMPLE.bundle, remainingSessions: 3, totalSessions: 5 })
      ),
  },
  {
    id: "session_moved",
    name: "Session moved",
    group: "bookings",
    audience: "client",
    status: "live",
    subjectPattern: "Session moved: {session type} on {date}",
    trigger: "A client moves a session to a new time in the hub.",
    from: FROM,
    sentBy: "acuity (reschedule)",
    templatePath: BOOKING_TEMPLATE,
    record: COUNTED,
    render: () => {
      const input = booking({ kind: "referral" }, true);
      return bookingEmail(sessionMovedSubject(input.sessionType, input.dateLabel), input);
    },
  },
  {
    id: "bundle_low",
    name: "Bundle running low",
    group: "bundles",
    audience: "client",
    status: "live",
    subjectPattern: "Only {n} Session(s) Remaining in Your Package",
    trigger:
      "A booking leaves a bundle with 1 or 2 sessions, wherever it was booked: in My Fettle, on the website, on Acuity's page or by the team in Acuity.",
    from: FROM,
    sentBy: "book-with-package (My Fettle bookings), acuity-bundle-webhook (all other bookings)",
    templatePath: "supabase/functions/book-with-package/templates.ts",
    record: COUNTED,
    switch: {
      id: "bundle_other_bookings",
      covers: "bookings made outside My Fettle",
      on: "Bookings in My Fettle always send it. Other bookings (the website, Acuity's page, the team in Acuity) send it too: BUNDLE_EMAILS_LIVE is true in Supabase.",
      off: "Bookings in My Fettle send it. Other bookings (the website, Acuity's page, the team in Acuity) don't yet: they're only logged until BUNDLE_EMAILS_LIVE is true in Supabase.",
    },
    notes: [
      "Shown for a client without a My Fettle account: it invites them to make one with the same email address and gives their bundle code. Clients with an account get a \"Manage my bundle\" button instead.",
      "Sent once per bundle for each balance (2 left, then 1 left).",
    ],
    render: () =>
      lowCreditEmail({
        firstName: SAMPLE.firstName,
        packageName: SAMPLE.bundle,
        remainingSessions: 2,
        hasAccount: false,
        bundleCode: SAMPLE.code,
      }),
  },
  {
    id: "bundle_used_up",
    name: "Bundle used up",
    group: "bundles",
    audience: "client",
    status: "live",
    subjectPattern: "You've completed your session package! 🎉",
    trigger:
      "A booking uses a bundle's last session, wherever it was booked: in My Fettle, on the website, on Acuity's page or by the team in Acuity.",
    from: FROM,
    sentBy: "send-credits-depleted (called by book-with-package), acuity-bundle-webhook (all other bookings)",
    templatePath: "supabase/functions/send-credits-depleted/templates.ts",
    record: COUNTED,
    switch: {
      id: "bundle_other_bookings",
      covers: "bookings made outside My Fettle",
      on: "Bookings in My Fettle always send it. Other bookings (the website, Acuity's page, the team in Acuity) send it too: BUNDLE_EMAILS_LIVE is true in Supabase.",
      off: "Bookings in My Fettle send it. Other bookings (the website, Acuity's page, the team in Acuity) don't yet: they're only logged until BUNDLE_EMAILS_LIVE is true in Supabase.",
    },
    notes: [
      "Names the therapist of that last session, to offer to continue with them.",
      "Shown for a client with a My Fettle account. Clients without one are invited to make one with the same email address.",
    ],
    render: () =>
      creditsDepletedEmail({
        firstName: SAMPLE.firstName,
        packageName: SAMPLE.bundle,
        totalSessionsCompleted: 5,
        therapistName: SAMPLE.therapist,
      }),
  },
  {
    id: "payment_reminder",
    name: "Payment reminder",
    group: "payments",
    audience: "client",
    status: "live",
    subjectPattern: "Payment reminder for your upcoming session(s)",
    trigger:
      "Every morning at 08:30 UTC, for sessions 4, 3, 2 and 1 days away that aren't paid yet. Insurer-billed sessions and assessments are left out.",
    from: FROM,
    sentBy: "unpaid-session-reminders",
    templatePath: "supabase/functions/unpaid-session-reminders/templates.ts",
    record: `${COUNTED} A sent list in private storage also stops anyone getting the same reminder twice.`,
    notes: ["Sends nothing at all if more than 60 clients are due in one run."],
    switch: {
      id: "payment_reminder",
      on: "On: UNPAID_REMINDERS_LIVE is true in Supabase.",
      off: "Off: each run only reports who it would remind, until UNPAID_REMINDERS_LIVE is true in Supabase.",
    },
    render: () => ({
      subject: paymentReminderSubject(1),
      html: reminderEmailHtml(SAMPLE.firstName, [
        {
          id: 1,
          type: SAMPLE.sessionType,
          therapist: SAMPLE.therapist,
          datetime: SAMPLE.datetime,
          price: "95.00",
          daysBefore: 2,
          firstName: SAMPLE.firstName,
        },
      ]),
    }),
  },
  {
    id: "receipt",
    name: "Therapy receipt",
    group: "payments",
    audience: "client",
    status: "live",
    subjectPattern: "Your therapy receipt {receipt number} ({session date})",
    trigger:
      "When staff send receipts from Admin > Receipts. One receipt per session, numbered in the FE series, with the PDF attached. Resend sends the same receipt again.",
    from: RECEIPT_FROM,
    replyTo: RECEIPT_REPLY_TO,
    sentBy: "admin-receipts",
    templatePath: "supabase/functions/admin-receipts/receipt.ts",
    record: `${COUNTED} Each receipt is also kept in the receipts table, with when it was sent.`,
    notes: ["At most 60 receipts per Send.", "Replaces the Netlify receipt tool."],
    render: () => {
      const receipt = {
        receiptNumber: "FE6016T",
        appointmentId: 1,
        clientName: SAMPLE.fullName,
        clientEmail: SAMPLE.email,
        description: `${SAMPLE.sessionType} with ${SAMPLE.therapist}`,
        quantity: 1,
        amount: 95,
        therapistName: SAMPLE.therapist,
        accreditation: accreditationBody("iacpful"),
        sessionStart: SAMPLE.datetime,
      };
      return { subject: receiptSubject(receipt), html: receiptEmailHtml(receipt), text: receiptEmailText(receipt) };
    },
  },
  {
    id: "password_reset",
    name: "Password reset",
    group: "account",
    audience: "client",
    status: "live",
    subjectPattern: "Reset Your Password - Fettle",
    trigger: "Someone asks for a password reset on the sign-in page. The link works for 1 hour.",
    from: FROM,
    sentBy: "send-password-reset",
    templatePath: "supabase/functions/send-password-reset/templates.ts",
    record: COUNTED,
    render: () => passwordResetEmail({ resetLink: SAMPLE.link }),
  },
  {
    id: "signup_confirmation",
    name: "Confirm your email (sign-up)",
    group: "account",
    audience: "client",
    status: "supabase",
    subjectPattern: "Set in the Supabase dashboard",
    trigger: "Someone signs up with an email and password, or asks for the email again.",
    from: "Set in the Supabase dashboard",
    sentBy: "Supabase Auth",
    templatePath: "Supabase dashboard: Authentication > Email Templates > Confirm signup",
    record: "Supabase's own auth logs.",
    notes: ["The wording lives in the Supabase dashboard, not in the hub's code, so it can't be shown here."],
  },
  {
    id: "portal_invite_clients",
    name: "Portal invite: existing clients",
    group: "account",
    audience: "client",
    status: "live",
    subjectPattern: "Your Fettle account is waiting",
    trigger: "Weekday mornings at 08:30 UTC: recent Acuity clients with no My Fettle account, once each.",
    from: FROM,
    replyTo: "hello@fettle.ie",
    sentBy: "portal-adoption-emails",
    templatePath: "supabase/functions/portal-adoption-emails/templates.ts",
    record: "Each send, with delivered, opened and clicked (see Reports > Portal adoption).",
    notes: ["At most 25 a run.", "Has an unsubscribe link. Unsubscribed, bounced and complained addresses get no more."],
    switch: {
      id: "portal_invite_clients",
      on: "On: PORTAL_EMAILS_LIVE is true in Supabase, and this invite is in PORTAL_EMAILS_CAMPAIGNS (it is when that setting is empty).",
      off: "Off: it needs PORTAL_EMAILS_LIVE set to true in Supabase, and existing_clients in PORTAL_EMAILS_CAMPAIGNS (it is when that setting is empty).",
    },
    render: () =>
      portalInviteEmail("existing_clients", {
        firstName: SAMPLE.firstName,
        ctaUrl: "https://my.fettle.ie/signup?utm_campaign=portal_adoption",
        unsubscribeUrl: "https://my.fettle.ie/unsubscribe?sample",
      }),
  },
  {
    id: "portal_invite_enquiries",
    name: "Portal invite: new enquiries",
    group: "account",
    audience: "client",
    status: "off",
    subjectPattern: "Start your Fettle journey your way",
    trigger: "Weekday mornings at 08:30 UTC, to people 2 to 14 days after a free call who haven't booked a session, once each.",
    from: FROM,
    replyTo: "hello@fettle.ie",
    sentBy: "portal-adoption-emails",
    templatePath: "supabase/functions/portal-adoption-emails/templates.ts",
    record: "Each send, with delivered, opened and clicked (see Reports > Portal adoption).",
    switch: {
      id: "portal_invite_enquiries",
      on: "On: new_enquiries is in PORTAL_EMAILS_CAMPAIGNS and PORTAL_EMAILS_LIVE is true in Supabase.",
      off: "Off since October, while Fettle reviews its wording. To turn it on, set PORTAL_EMAILS_CAMPAIGNS in Supabase to existing_clients,new_enquiries (listing only new_enquiries would stop the existing clients' invite).",
    },
    render: () =>
      portalInviteEmail("new_enquiries", {
        firstName: SAMPLE.firstName,
        ctaUrl: "https://my.fettle.ie/signup?utm_campaign=portal_adoption",
        unsubscribeUrl: "https://my.fettle.ie/unsubscribe?sample",
      }),
  },
  {
    id: "chat_reply",
    name: "Chat reply",
    group: "chat",
    audience: "visitor",
    status: "live",
    subjectPattern: "{staff name} from Fettle replied to your message",
    trigger:
      "Staff reply in the Inbox and the visitor, who left an email, hasn't seen it after 5 minutes. Only staff messages are quoted.",
    from: FROM,
    replyTo: "hello@fettle.ie",
    sentBy: "chat-reply-emails (every 5 minutes)",
    templatePath: "supabase/functions/chat-reply-emails/logic.ts",
    record: `${COUNTED} The chat also keeps when it was last emailed.`,
    notes: ["At most 60 an hour."],
    render: () =>
      replyEmail({
        visitorName: SAMPLE.fullName,
        replies: [
          {
            sender_name: SAMPLE.staffName,
            body: "Hi Jamie, yes, we have evening times on weekdays. You can see them all when you book in My Fettle.",
            created_at: "2026-12-14T10:05:00Z",
          },
        ],
        chatUrl: "https://fettle.ie/?fettle-chat=open",
        replyTo: "hello@fettle.ie",
      }),
  },
  {
    id: "chat_alert",
    name: "New live chat",
    group: "chat",
    audience: "staff",
    status: "live",
    subjectPattern: "New live chat from {visitor} / {visitor} replied in live chat",
    trigger: "A visitor writes in the chat on fettle.ie. Quick follow-ups in the same chat don't send another.",
    to: "alex@fettle.ie, or the CHAT_ALERT_EMAILS setting",
    from: FROM_HUB,
    sentBy: "chat-visitor",
    templatePath: "supabase/functions/chat-visitor/logic.ts",
    record: `${COUNTED} Each also leaves a notification under the admin bell.`,
    notes: ["At most 30 an hour. After that, alerts show under the bell only."],
    render: () =>
      alertEmail({
        isNew: true,
        visitorName: SAMPLE.fullName,
        visitorEmail: SAMPLE.email,
        visitorType: "new_client",
        pageUrl: "https://fettle.ie/pricing/",
        body: "Hi, do you have any evening appointments next week?",
        inboxUrl: "https://my.fettle.ie/admin/inbox?c=sample",
      }),
  },
  {
    id: "bundle_code_refused",
    name: "Bundle code refused",
    group: "staff",
    audience: "staff",
    status: "live",
    subjectPattern: "{client} couldn't use bundle code {code} ({reason})",
    trigger: "The hub refuses a client's bundle code, the first time for that client and code.",
    to: "operations@fettle.ie and alex@fettle.ie",
    from: FROM_HUB,
    replyTo: "The client",
    sentBy: "redeem-package-code",
    templatePath: "supabase/functions/redeem-package-code/templates.ts",
    record: `${COUNTED} Each also leaves a notification under the admin bell.`,
    render: () => {
      const input = {
        who: SAMPLE.fullName,
        userEmail: SAMPLE.email,
        code: SAMPLE.code,
        reason: "expired",
        message: "This bundle expired on 1 December 2026.",
        details: { certificateEmail: SAMPLE.email, expiration: "2026-12-01" },
      };
      return {
        subject: refusalTitle(input.who, input.code, input.reason),
        html: refusalEmailHtml(refusalEmailRows(input)),
      };
    },
  },
  {
    id: "therapist_setup",
    name: "Therapist area set-up",
    group: "staff",
    audience: "therapist",
    status: "live",
    subjectPattern: "Your Fettle therapist area is ready",
    trigger: "Staff link a therapist in Admin > Therapist access: always for a new account, otherwise when they ask.",
    from: FROM,
    sentBy: "admin-therapist-access",
    templatePath: "supabase/functions/admin-therapist-access/logic.ts",
    record: `${COUNTED} Linking the account is also in the activity log.`,
    render: () => buildSetupEmail({ firstName: "Sam", link: SAMPLE.link }),
  },
  {
    id: "booking_confirmed_old",
    name: "Booking confirmed (old version)",
    group: "bookings",
    audience: "client",
    status: "unused",
    subjectPattern: "Booking Confirmed: {session type} on {date}",
    trigger: "Nothing calls it. Bookings send the confirmations above.",
    from: FROM,
    sentBy: "send-booking-confirmation",
    templatePath: "supabase/functions/send-booking-confirmation/index.ts",
    record: "Not sent.",
  },
  {
    id: "bundle_bought",
    name: "Bundle bought",
    group: "bundles",
    audience: "client",
    status: "unused",
    subjectPattern: "🎉 Your {bundle} is confirmed - {n} sessions ready to book!",
    trigger: "Nothing calls it, so a bundle bought in the hub gets no email from the hub.",
    from: FROM,
    sentBy: "send-package-confirmation",
    templatePath: "supabase/functions/send-package-confirmation/index.ts",
    record: "Not sent.",
  },
  {
    id: "monthly_credit_summary",
    name: "Monthly credit summary",
    group: "bundles",
    audience: "client",
    status: "unused",
    subjectPattern: "Your Monthly Credit Summary - {n} sessions available",
    trigger: "No schedule runs it any more.",
    from: FROM,
    sentBy: "send-monthly-credit-summary",
    templatePath: "supabase/functions/send-monthly-credit-summary/index.ts",
    record: "Not sent.",
  },
  {
    id: "checkin",
    name: "Day-7 check-in",
    group: "bookings",
    audience: "client",
    status: "off",
    subjectPattern: CHECKIN_SUBJECT,
    trigger:
      "Weekdays at 10:00 UTC, 7 to 9 days after a client's latest paid therapy session (individual, couples or youth) when nothing is booked since.",
    from: CHECKIN_FROM,
    replyTo: CHECKIN_REPLY_TO,
    sentBy: "checkin-emails",
    templatePath: "supabase/functions/checkin-emails/templates.ts",
    record: `${COUNTED} Each check-in, the client's choice (book, other times or stopping for now) and their reason are shown on the Not booked back page.`,
    switch: {
      id: "checkin",
      on: "On: CHECKIN_EMAILS_LIVE is true in Supabase.",
      off: "Off: each run only logs who it would email, until CHECKIN_EMAILS_LIVE is true in Supabase.",
    },
    notes: [
      "1 in 5 clients get no email (the hold-out), always the same clients, so the Not booked back page can compare bookings in the two groups.",
      "Acuity is checked live first, so anyone who has booked since gets nothing.",
      "Left out: clients checked in within the last 30 days, a planned ending (an Acuity label, once Fettle picks one), unsubscribed or bounced addresses, and clients staff have marked as booked, not continuing or to call later.",
      "The \"Book with\" button shows only when the therapist can still be booked for that service; otherwise it says \"See available times\".",
      "Replaces the old \"We miss you\" email, which never went out on a schedule.",
    ],
    render: () =>
      checkinEmail({
        firstName: SAMPLE.firstName,
        therapistName: SAMPLE.therapist,
        links: checkinLinks("SAMPLE_TOKEN_0123456789abcdefghi", {
          calendarId: 1234567,
          service: "individual",
          therapistBookable: true,
        }),
        unsubscribeUrl: "https://my.fettle.ie/unsubscribe?e=sample&t=sample",
      }),
  },
  {
    id: "first_session",
    name: "After a first session",
    group: "bookings",
    audience: "client",
    status: "off",
    subjectPattern: "Your next session with {therapist}",
    trigger:
      "Every 30 minutes from 08:00 to 21:00 Irish time, 10 minutes to 16 hours after a client's first paid therapy session (individual, couples or youth) ends, when nothing is booked since.",
    from: FIRST_SESSION_FROM,
    replyTo: FIRST_SESSION_REPLY_TO,
    sentBy: "first-session-emails",
    templatePath: "supabase/functions/first-session-emails/templates.ts",
    record: `${COUNTED} Each email or hold-out is kept in first_session_emails, with how many times were offered.`,
    switch: {
      id: "first_session",
      on: "On: FIRST_SESSION_EMAILS_LIVE is true in Supabase.",
      off: "Off: each run only logs who it would email, until FIRST_SESSION_EMAILS_LIVE is true in Supabase.",
    },
    notes: [
      "Offers up to 6 of the therapist's free times from 12 hours to 14 days ahead, read live from Acuity: the same time next week first when it's free, then the first and last time of each day.",
      "Each time opens the booking page with that time chosen; the client signs in or creates an account with the email address the email went to.",
      "1 in 5 clients get no email: the same hold-out as the day-7 check-in, so one group gets none of the retention emails.",
      "Acuity is checked live first, so anyone who has booked since, or whose session was cancelled, moved or marked as a no-show, gets nothing.",
      "Left out: a planned ending (an Acuity label, once Fettle picks one), unsubscribed or bounced addresses, clients staff have marked as booked, not continuing or to call later, and therapists who can't be booked online or have no free times in the next 14 days.",
      "Klaviyo's \"Completed their first session\" flow covers the same moment: pause it when this goes live, so clients don't get both.",
    ],
    render: () => {
      const offer = (slot: string) => ({ slot, href: slotLink(1234567, "individual", slot) });
      return firstSessionEmail({
        firstName: SAMPLE.firstName,
        therapistName: SAMPLE.therapist,
        sameTimeNextWeek: offer("2026-12-24T18:00:00+0000"),
        others: ["2026-12-19T10:00:00+0000", "2026-12-19T19:00:00+0000", "2026-12-21T09:00:00+0000", "2026-12-21T17:00:00+0000", "2026-12-22T12:00:00+0000"].map(offer),
        allTimesUrl: allTimesLink(1234567, "individual"),
        unsubscribeUrl: "https://my.fettle.ie/unsubscribe?e=sample&t=sample",
      });
    },
  },
];

export const GROUP_ORDER: HubEmailGroup[] = ["bookings", "bundles", "payments", "account", "chat", "staff"];

/** Emails sent today first, then switched off, then the rest; by group within each. */
export function sortedHubEmails(emails: HubEmail[] = HUB_EMAILS): HubEmail[] {
  const statusRank: Record<HubEmailStatus, number> = { live: 0, supabase: 1, off: 2, unused: 3 };
  return emails
    .map((email, index) => ({ email, index }))
    .sort(
      (a, b) =>
        statusRank[a.email.status] - statusRank[b.email.status] ||
        GROUP_ORDER.indexOf(a.email.group) - GROUP_ORDER.indexOf(b.email.group) ||
        a.index - b.index
    )
    .map(({ email }) => email);
}

export type AudienceFilter = EmailAudience | "all" | "not-sent";

/** The emails a filter chip shows. "not-sent" is everything that doesn't go out today. */
export function filterHubEmails(filter: AudienceFilter, emails: HubEmail[] = HUB_EMAILS): HubEmail[] {
  if (filter === "all") return emails;
  if (filter === "not-sent") return emails.filter((email) => email.status === "off" || email.status === "unused");
  return emails.filter((email) => email.audience === filter && email.status !== "off" && email.status !== "unused");
}

/**
 * The emails with what their switches in Supabase say: on makes an email
 * "live", off makes it "off", unless the switch covers only some of its sends.
 * Without switches (not read yet, or the read failed) the catalogue is as written.
 */
export function applySwitches(emails: HubEmail[], switches: EmailSwitches | null | undefined): HubEmail[] {
  if (!switches) return emails;
  return emails.map((email) => {
    if (!email.switch) return email;
    const on = switches[email.switch.id];
    return email.switch.covers
      ? { ...email, switchOn: on }
      : { ...email, switchOn: on, status: on ? "live" : "off" };
  });
}

export function findHubEmail(id: string | null | undefined): HubEmail | undefined {
  return HUB_EMAILS.find((email) => email.id === id);
}
