// The first-session email (retention plan element 1), sent by
// first-session-emails soon after a client's first paid therapy session when
// nothing is booked since. It offers that therapist's next free times, each
// a link that opens the booking page with the time chosen. Kept apart from
// index.ts so the admin Email page shows it with sample data
// (src/lib/hubEmails.ts). Pure: no Deno or network imports.
//
// Wording rules: describe the service, never the reader's condition. No
// discounts, deadlines or pressure. British English, no em dashes.

import {
  EMAIL_COLOURS,
  EMAIL_FONT,
  FETTLE_PHONE,
  buttonBlock,
  emailLayout,
  emailLink,
  escapeHtml,
  signOff,
  textBlock,
} from "../_shared/emailLayout.ts";
import { therapistShortName } from "../checkin-emails/templates.ts";
import { parseAcuityTime } from "./logic.ts";

export const FIRST_SESSION_FROM = "Fettle Care Team <noreply@notifications.fettle.ie>";
export const FIRST_SESSION_REPLY_TO = "hello@fettle.ie";
/** Subject without a therapist name. */
export const FIRST_SESSION_SUBJECT_PLAIN = "Booking your next session";

/** The subject: "Your next session with Lisa". */
export function firstSessionSubject(therapistName: string | null): string {
  const short = therapistShortName(therapistName);
  return short ? `Your next session with ${short}` : FIRST_SESSION_SUBJECT_PLAIN;
}

/** Matches every subject this email can have (for bringing in Resend's history). */
export const FIRST_SESSION_SUBJECT_PATTERN = /^(Your next session with .+|Booking your next session)$/;

export interface OfferedTime {
  /** Acuity's time string. */
  slot: string;
  /** Opens the booking page with this time chosen. */
  href: string;
}

export interface FirstSessionEmailInput {
  firstName: string | null;
  /** The therapist's name from Acuity; null when unknown. */
  therapistName: string | null;
  sameTimeNextWeek: OfferedTime | null;
  others: OfferedTime[];
  /** All of the therapist's times on the booking page. */
  allTimesUrl: string;
  unsubscribeUrl: string;
}

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Dublin",
  weekday: "long",
  day: "numeric",
  month: "long",
});
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Dublin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const clockFormat = new Intl.DateTimeFormat("en-IE", {
  timeZone: "Europe/Dublin",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "Tuesday 22 December", Irish time. */
export function formatDay(slot: string): string {
  return dayFormat.format(new Date(parseAcuityTime(slot))).replace(",", "");
}

/** "6:00pm", Irish time. */
export function formatClock(slot: string): string {
  return clockFormat
    .format(new Date(parseAcuityTime(slot)))
    .replace(/\s?([ap])\.?\s?m\.?/i, (_m, a: string) => `${a.toLowerCase()}m`);
}

/** Times grouped by Irish day, in order. */
function byDay(times: OfferedTime[]): { label: string; times: OfferedTime[] }[] {
  const groups = new Map<string, { label: string; times: OfferedTime[] }>();
  for (const time of times) {
    const key = dayKeyFormat.format(new Date(parseAcuityTime(time.slot)));
    const group = groups.get(key) ?? { label: formatDay(time.slot), times: [] };
    group.times.push(time);
    groups.set(key, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
}

const PILL_STYLE = [
  "display:inline-block",
  `border:2px solid ${EMAIL_COLOURS.orange}`,
  `color:${EMAIL_COLOURS.orangeDark}`,
  "background:#ffffff",
  `font-family:${EMAIL_FONT}`,
  "font-size:15px",
  "line-height:18px",
  "font-weight:700",
  "text-decoration:none",
  "padding:9px 16px",
  "border-radius:999px",
  "margin:4px 3px",
  "white-space:nowrap",
].join("; ");

/** One day's free times as tappable pills, under the day's name. */
function dayBlock(label: string, times: OfferedTime[]): string {
  const pills = times
    .map((time) => `<a href="${escapeHtml(time.href)}" target="_blank" style="${PILL_STYLE};">${formatClock(time.slot)}</a>`)
    .join(" ");
  return `
          <!-- DAY -->
          <tr>
            <td class="mobile-pad" align="center" style="padding:16px 40px 0 40px; font-family:${EMAIL_FONT};">
              <div style="font-size:14px; line-height:20px; font-weight:700; color:${EMAIL_COLOURS.ink}; padding-bottom:4px;">${escapeHtml(label)}</div>
              ${pills}
            </td>
          </tr>
`;
}

export function firstSessionEmail(input: FirstSessionEmailInput): { subject: string; html: string; text: string } {
  const first = input.firstName?.trim() ? input.firstName.trim() : null;
  const therapistPlain = therapistShortName(input.therapistName);
  const therapist = therapistPlain ? escapeHtml(therapistPlain) : null;
  const theirTimes = therapist ? `${therapist}&rsquo;s next free times` : "your therapist&rsquo;s next free times";
  const theirTimesPlain = therapistPlain ? `${therapistPlain}'s next free times` : "your therapist's next free times";
  const same = input.sameTimeNextWeek;
  const days = byDay(input.others);
  const phone = `<a href="${FETTLE_PHONE.href}" style="color:${EMAIL_COLOURS.orangeDark}; text-decoration:underline; white-space:nowrap;">${FETTLE_PHONE.display}</a>`;

  const thanks = therapist ? `Thanks for your first session with ${therapist}.` : "Thanks for your first session with us.";
  const thanksPlain = therapistPlain
    ? `Thanks for your first session with ${therapistPlain}.`
    : "Thanks for your first session with us.";

  const blocks = [
    textBlock(`If you&rsquo;d like to book your next one, here are ${theirTimes}. Pick a time to book it in My Fettle.`),
    ...(same
      ? [
          textBlock(`<strong style="color:${EMAIL_COLOURS.ink};">Same time next week</strong>`, "small"),
          buttonBlock(`${escapeHtml(formatDay(same.slot))}, ${formatClock(same.slot)}`, same.href),
        ]
      : []),
    ...(days.length
      ? [
          ...(same ? [textBlock(`<strong style="color:${EMAIL_COLOURS.ink};">Other times</strong>`, "small")] : []),
          ...days.map((day) => dayBlock(day.label, day.times)),
        ]
      : []),
    textBlock(
      `None of these suit? ${emailLink(input.allTimesUrl, therapist ? `See all of ${therapist}&rsquo;s times` : "See all available times")}.`,
    ),
    textBlock(
      "Times are Irish time and were free when we sent this email. To book, sign in to My Fettle with this email address, or create your account with it.",
      "small",
    ),
    textBlock(`Questions about booking, cost or anything else? Reply to this email or call us on ${phone}.`, "small"),
  ];

  const html = emailLayout({
    title: "Your next session",
    preview: therapist
      ? `${therapist}&rsquo;s next free times, each a click away.`
      : "Your therapist&rsquo;s next free times, each a click away.",
    heading: therapist ? `Your next session with ${therapist}` : "Booking your next session",
    intro: first ? `Hi ${escapeHtml(first)}, ${thanks.charAt(0).toLowerCase()}${thanks.slice(1)}` : thanks,
    blocks,
    footer: `${signOff("Warmly, the Fettle Team")}
              ${signOff(`Don&rsquo;t want these emails? ${emailLink(input.unsubscribeUrl, "Unsubscribe")}`)}`,
  });

  const timeLine = (time: OfferedTime) => `${formatDay(time.slot)}, ${formatClock(time.slot)}: ${time.href}`;
  const textLines = [
    first ? `Hi ${first},` : "Hi,",
    "",
    thanksPlain,
    "",
    `If you'd like to book your next one, here are ${theirTimesPlain}. Pick a time to book it in My Fettle.`,
    "",
    ...(same ? ["Same time next week:", timeLine(same), ""] : []),
    ...(input.others.length ? [same ? "Other times:" : "Free times:", ...input.others.map(timeLine), ""] : []),
    `None of these suit? ${therapistPlain ? `See all of ${therapistPlain}'s times` : "See all available times"}: ${input.allTimesUrl}`,
    "",
    "Times are Irish time and were free when we sent this email. To book, sign in to My Fettle with this email address, or create your account with it.",
    "",
    `Questions about booking, cost or anything else? Reply to this email or call us on ${FETTLE_PHONE.display}.`,
    "",
    "Warmly, the Fettle Team",
    "",
    `Don't want these emails? Unsubscribe: ${input.unsubscribeUrl}`,
  ];

  return { subject: firstSessionSubject(input.therapistName), html, text: textLines.join("\n") };
}
