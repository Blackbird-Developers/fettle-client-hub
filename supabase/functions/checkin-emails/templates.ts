// The day-7 check-in email (retention plan element 2), sent by checkin-emails
// about a week after a paid therapy session when nothing is booked since.
// Three one-click choices: book again with the same therapist, see other
// times, or stop for now. Kept apart from index.ts so the admin Email page
// shows it with sample data (src/lib/hubEmails.ts). Pure: no Deno or network
// imports.
//
// Wording rules: describe the service, never the reader's condition. No
// discounts, deadlines or pressure. British English, no em dashes.

import {
  FETTLE_PHONE,
  emailLayout,
  emailLink,
  escapeHtml,
  signOff,
  textBlock,
  buttonBlock,
  EMAIL_COLOURS,
} from "../_shared/emailLayout.ts";
import type { CheckinLinks } from "./logic.ts";

export const CHECKIN_FROM = "Fettle Care Team <noreply@notifications.fettle.ie>";
export const CHECKIN_REPLY_TO = "hello@fettle.ie";
export const CHECKIN_SUBJECT = "Checking in after your session";

export interface CheckinEmailInput {
  firstName: string | null;
  /** The therapist's name from Acuity; null when unknown. */
  therapistName: string | null;
  links: CheckinLinks;
  unsubscribeUrl: string;
}

/** "Lisa Kelly" → "Lisa"; "Dr. Anne Byrne" → "Dr. Anne Byrne" (a title needs the surname). */
export function therapistShortName(name: string | null | undefined): string | null {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  if (/^dr\.?$/i.test(words[0])) return words.join(" ");
  return words[0];
}

export function checkinEmail(input: CheckinEmailInput): { subject: string; html: string; text: string } {
  const first = input.firstName?.trim() ? input.firstName.trim() : null;
  const therapistPlain = therapistShortName(input.therapistName);
  const therapist = therapistPlain ? escapeHtml(therapistPlain) : null;
  const { book, times, stop } = input.links;

  const since = therapist
    ? `It&rsquo;s been about a week since your last session with ${therapist}.`
    : "It&rsquo;s been about a week since your last session with us.";
  const keepGoing =
    book && therapist
      ? `If you&rsquo;d like to keep going, you can book your next session with ${therapist} in a couple of clicks.`
      : "If you&rsquo;d like to keep going, you can book your next session in a couple of clicks.";
  const choices = [
    ...(book ? [`Looking for a different day or time? ${emailLink(times, "See all available times")}.`] : []),
    `Stopping for now? ${emailLink(stop, "Let us know in one click")}.`,
  ].join("<br />");
  const phone = `<a href="${FETTLE_PHONE.href}" style="color:${EMAIL_COLOURS.orangeDark}; text-decoration:underline; white-space:nowrap;">${FETTLE_PHONE.display}</a>`;

  const html = emailLayout({
    title: "Checking in",
    preview: book && therapist
      ? `Book your next session with ${therapist} in a couple of clicks, or let us know if you&rsquo;re stopping for now.`
      : "Book your next session in a couple of clicks, or let us know if you&rsquo;re stopping for now.",
    heading: first ? `Checking in, ${escapeHtml(first)}` : "Checking in",
    intro: since,
    blocks: [
      textBlock(keepGoing),
      book && therapist ? buttonBlock(`Book with ${therapist}`, book) : buttonBlock("See available times", times),
      textBlock(choices),
      textBlock(
        `Questions about booking, cost or anything else? Reply to this email or call us on ${phone}.`,
        "small",
      ),
    ],
    footer: `${signOff("Warmly, the Fettle Team")}
              ${signOff(`Don&rsquo;t want these check-ins? ${emailLink(input.unsubscribeUrl, "Unsubscribe")}`)}`,
  });

  const textLines = [
    first ? `Hi ${first},` : "Hi,",
    "",
    therapistPlain
      ? `It's been about a week since your last session with ${therapistPlain}.`
      : "It's been about a week since your last session with us.",
    "",
    ...(book && therapistPlain
      ? [`If you'd like to keep going, you can book your next session with ${therapistPlain} here:`, book, "", "Looking for a different day or time? See all available times:", times]
      : ["If you'd like to keep going, you can book your next session here:", times]),
    "",
    "Stopping for now? Let us know in one click:",
    stop,
    "",
    `Questions about booking, cost or anything else? Reply to this email or call us on ${FETTLE_PHONE.display}.`,
    "",
    "Warmly, the Fettle Team",
    "",
    `Don't want these check-ins? Unsubscribe: ${input.unsubscribeUrl}`,
  ];

  return { subject: CHECKIN_SUBJECT, html, text: textLines.join("\n") };
}
