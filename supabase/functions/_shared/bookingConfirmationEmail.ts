// The "you're booked" email for every booking path: card payment
// (confirm-payment-and-book, send-booking-confirmation), referral credit
// (book-with-credit) and bundle credit (send-credit-used-confirmation).
// Kept short on purpose: the session details, one button and a short footer, in
// the design every hub email shares (emailLayout.ts). Transactional, so no
// unsubscribe link.

import { buttonBlock, detailsBlock, EMAIL_COLOURS, emailLayout, emailLink, escapeHtml, FETTLE_PHONE, signOff } from "./emailLayout.ts";

export const HUB_SESSIONS_URL = "https://my.fettle.ie/sessions";
const DEFAULT_TIMEZONE = "Europe/Dublin";
const { orangeDark: ORANGE_DARK } = EMAIL_COLOURS;

export type BookingPayment =
  | { kind: "card"; amountCents: number; receiptUrl?: string | null }
  | { kind: "referral" }
  | { kind: "bundle"; packageName: string; remainingSessions: number; totalSessions: number };

export interface BookingConfirmationInput {
  firstName: string;
  sessionType: string;
  therapistName: string;
  /** e.g. "Wednesday, 30 December 2026" */
  dateLabel: string;
  /** e.g. "7:00pm GMT" */
  timeLabel: string;
  payment: BookingPayment;
  /** A moved session (acuity reschedule): "Your session has moved" heading, no Paid row. */
  rescheduled?: boolean;
}

/** Date and time in the client's timezone: "Wednesday, 30 December 2026", "7:00pm GMT". */
export function formatSessionWhen(datetime: string, timezone?: string | null): { dateLabel: string; timeLabel: string } {
  const timeZone = timezone || DEFAULT_TIMEZONE;
  const d = new Date(datetime);
  const dateLabel = d.toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  });
  const clock = d
    .toLocaleTimeString("en-IE", { hour: "numeric", minute: "2-digit", hour12: true, timeZone })
    .replace(/\s?([ap])\.?m\.?/i, (_m, a: string) => `${a.toLowerCase()}m`);
  const zone = d.toLocaleTimeString("en-IE", { timeZoneName: "short", timeZone }).split(" ").pop() || "";
  return { dateLabel, timeLabel: zone ? `${clock} ${zone}` : clock };
}

// Subjects of the emails that use this template. The functions and the admin
// Email page (src/lib/hubEmails.ts) share these, so the page shows what's sent.

/** Card payment and referral credit bookings. */
export function bookingConfirmedSubject(sessionType: string, dateLabel: string): string {
  return `Booking Confirmed: ${sessionType} on ${dateLabel}`;
}

/** Bundle credit bookings (send-credit-used-confirmation). */
export function creditUsedSubject(remainingSessions: number): string {
  return `Session Booked - ${remainingSessions} credits remaining`;
}

/** A session the client moved in the hub (acuity, reschedule). */
export function sessionMovedSubject(sessionType: string, dateLabel: string): string {
  return `Session moved: ${sessionType} on ${dateLabel}`;
}

function euro(cents: number): string {
  return `&euro;${(Math.round(cents) / 100).toFixed(2)}`;
}

/** The "Paid" row: amount and receipt, referral credit, or bundle sessions left. */
function paymentValue(p: BookingPayment): string {
  if (p.kind === "card") {
    const receipt = p.receiptUrl
      ? ` &middot; <a href="${escapeHtml(p.receiptUrl)}" target="_blank" style="color:${ORANGE_DARK}; font-weight:700; text-decoration:underline;">Receipt</a>`
      : "";
    return `${euro(p.amountCents)}${receipt}`;
  }
  if (p.kind === "referral") return "Referral credit (nothing charged)";
  const total = Math.max(p.totalSessions, 1);
  const left = Math.max(Math.min(p.remainingSessions, total), 0);
  const low = left <= 2
    ? `<div style="font-size:14px; line-height:20px; font-weight:700; color:${ORANGE_DARK}; padding-top:2px;">${left === 0 ? "That was your last bundle session." : "You&rsquo;re running low."} You can buy another bundle in My Fettle.</div>`
    : "";
  return `Bundle &middot; ${left} of ${total} session${total === 1 ? "" : "s"} left${low}`;
}

export function bookingConfirmationHtml(input: BookingConfirmationInput): string {
  const firstName = escapeHtml(input.firstName?.trim() || "there");
  const therapist = escapeHtml(input.therapistName?.trim() || "your therapist");
  const sessionType = escapeHtml(input.sessionType?.trim() || "Therapy session");
  const date = escapeHtml(input.dateLabel);
  const time = escapeHtml(input.timeLabel);
  const preview = `${date} at ${time} with ${therapist}.`;

  return emailLayout({
    title: input.rescheduled ? "Session moved" : "You&rsquo;re booked",
    preview,
    heading: input.rescheduled ? `Your session has moved, ${firstName}!` : `You&rsquo;re booked, ${firstName}!`,
    intro: "We&rsquo;ll text and email your session link before the session.",
    blocks: [
      detailsBlock([
        ["When", `${date} at ${time}`],
        ["Therapist", therapist],
        ["Session", sessionType],
        ...(input.rescheduled ? [] : [["Paid", paymentValue(input.payment)] as [string, string]]),
      ]),
      buttonBlock("View my sessions", HUB_SESSIONS_URL),
    ],
    footer: `Need to reschedule or cancel? Let us know at least 48 hours before your session.<br />
              Questions? ${emailLink("mailto:hello@fettle.ie", "hello@fettle.ie")} &middot; ${emailLink(FETTLE_PHONE.href, FETTLE_PHONE.display)}
              ${signOff("Warmly, the Fettle Team")}`,
  });
}

/** Plain-text version for clients whose mail app doesn't show HTML. */
export function bookingConfirmationText(input: BookingConfirmationInput): string {
  const p = input.payment;
  const payment = p.kind === "card"
    ? `Amount paid: €${(p.amountCents / 100).toFixed(2)}${p.receiptUrl ? `\nReceipt: ${p.receiptUrl}` : ""}`
    : p.kind === "referral"
    ? "Paid with your referral credit. Nothing was charged to your card."
    : `Paid with your bundle: ${p.remainingSessions} of ${p.totalSessions} sessions left (${p.packageName}).`;
  return [
    input.rescheduled
      ? `Your session has moved, ${input.firstName?.trim() || "there"}!`
      : `You're booked, ${input.firstName?.trim() || "there"}!`,
    "",
    `Date: ${input.dateLabel}`,
    `Time: ${input.timeLabel}`,
    `Therapist: ${input.therapistName || "Your therapist"}`,
    `Session: ${input.sessionType || "Therapy session"}`,
    "",
    ...(input.rescheduled ? [] : [payment, ""]),
    "We'll text and email your secure log-in details before the session.",
    `View your sessions: ${HUB_SESSIONS_URL}`,
    "",
    "Need to reschedule or cancel? Please let us know at least 48 hours before your session.",
    `Questions? Email hello@fettle.ie or call ${FETTLE_PHONE.display}.`,
    "",
    "Warmly,",
    "The Fettle Team",
  ].join("\n");
}
