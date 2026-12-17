// Pure logic for admin-hub-emails: bringing Resend's last 30 days of sent
// emails into hub_email_sends, so Admin > Email > Hub emails has figures from
// before sends were recorded. No Deno or network imports (logic.test.ts).
//
// Resend's list of sent emails gives each email's id, recipients, sender,
// subject, time and last status. The subject only decides which hub email it
// was and is then dropped. Imported rows hold the type, Resend's id, a hash of
// the recipient and what the last status implies; their dates are the send
// time, as Resend doesn't say when each step happened.

import type { HubEmailType } from "../_shared/emailTypes.ts";
import { type HubEmailSendRow, recipientHash, recipients } from "../_shared/hubEmailCore.ts";

/** How far back Resend keeps sent emails, and so how far the import goes. */
export const IMPORT_DAYS = 30;

/** Every hub email is sent from this domain. */
export const HUB_SENDER_DOMAIN = "notifications.fettle.ie";

export interface ResendListedEmail {
  id: string;
  to: string[] | string | null;
  from: string | null;
  created_at: string;
  subject: string | null;
  last_event?: string | null;
}

// From the subjects in the templates, most specific first. Card and referral
// booking confirmations share a subject, so both count as card payments here.
const SUBJECTS: [RegExp, HubEmailType][] = [
  [/^Booking Confirmed: .+ on .+$/, "booking_confirmed_card"],
  [/^Session Booked - \d+ credits? remaining$/, "booking_confirmed_bundle"],
  [/^Session moved: .+ on .+$/, "session_moved"],
  [/^Only \d+ Sessions? Remaining in Your Package$/, "bundle_low"],
  [/^You['’]ve completed your session package/, "bundle_used_up"],
  [/^Payment reminder for your upcoming sessions?$/, "payment_reminder"],
  [/^Reset Your Password - Fettle$/, "password_reset"],
  [/^Your Fettle account is waiting/, "portal_invite_clients"],
  [/^Start your Fettle journey your way/, "portal_invite_enquiries"],
  [/ replied to your message$/, "chat_reply"],
  [/^New live chat from |left a message outside working hours$| replied in live chat$/, "chat_alert"],
  [/ couldn't use bundle code /, "bundle_code_refused"],
  [/^Your Fettle therapist area is ready$/, "therapist_setup"],
  [/^Your therapy receipt \S+ \(.+\)$/, "receipt"],
  [/^Checking in after your session$/, "checkin"],
  [/^(Your next session with .+|Booking your next session)$/, "first_session"],
];

/** Which hub email a subject belongs to, or null. */
export function classifySubject(subject: string | null | undefined): HubEmailType | null {
  const text = (subject ?? "").trim();
  if (!text || /^\[TEST\]/i.test(text)) return null;
  for (const [pattern, type] of SUBJECTS) if (pattern.test(text)) return type;
  return null;
}

/** Already recorded in email_sends, so not imported. */
export const TRACKED_ELSEWHERE = new Set<HubEmailType>(["portal_invite_clients", "portal_invite_enquiries"]);

export function isHubSender(from: string | null | undefined): boolean {
  const match = (from ?? "").match(/<([^>]+)>/);
  const address = (match ? match[1] : from ?? "").trim().toLowerCase();
  return address.endsWith(`@${HUB_SENDER_DOMAIN}`);
}

/**
 * Resend's times look like "2026-12-01 09:30:12.123456+00". Returns an ISO
 * time, or null if it can't be read.
 */
export function parseResendTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = value
    .trim()
    .replace(" ", "T")
    .replace(/(\.\d{3})\d+/, "$1")
    .replace(/([+-]\d\d)$/, "$1:00");
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** What Resend's last status says happened, with every step at the send time. */
export function statusColumns(lastEvent: string | null | undefined, at: string): Partial<HubEmailSendRow> {
  switch ((lastEvent ?? "").toLowerCase()) {
    case "delivered":
      return { status: "sent", delivered_at: at };
    case "opened":
      return { status: "sent", delivered_at: at, opened_at: at };
    case "clicked":
      return { status: "sent", delivered_at: at, opened_at: at, first_clicked_at: at, click_count: 1 };
    case "bounced":
      return { status: "sent", bounced_at: at };
    case "complained":
      return { status: "sent", delivered_at: at, complained_at: at };
    case "failed":
    case "suppressed":
    case "canceled":
      return { status: "failed", error: "resend_" + lastEvent!.toLowerCase() };
    default:
      // sent, queued, scheduled, delivery_delayed: accepted, nothing more known.
      return { status: "sent" };
  }
}

export interface ImportTally {
  /** Emails Resend listed inside the period. */
  listed: number;
  /** Rows built for the import. */
  rows: number;
  /** Sent from another domain on the same Resend account. */
  otherSenders: number;
  /** Portal invites, already in email_sends. */
  trackedElsewhere: number;
  /** From the hub's domain, but no hub email has that subject (or a test). */
  unrecognised: number;
}

export function emptyTally(): ImportTally {
  return { listed: 0, rows: 0, otherSenders: 0, trackedElsewhere: 0, unrecognised: 0 };
}

/**
 * Turns one page of Resend's list into rows, adding to the tally. Stops at
 * the first email older than the cutoff (the list is newest first) and says
 * so, so the caller stops paging.
 */
export async function rowsFromPage(
  page: ResendListedEmail[],
  cutoffMs: number,
  tally: ImportTally,
): Promise<{ rows: HubEmailSendRow[]; pastCutoff: boolean }> {
  const rows: HubEmailSendRow[] = [];
  for (const email of page) {
    const sentAt = parseResendTime(email.created_at);
    if (!sentAt) continue;
    if (Date.parse(sentAt) < cutoffMs) return { rows, pastCutoff: true };
    tally.listed++;
    if (!isHubSender(email.from)) {
      tally.otherSenders++;
      continue;
    }
    const type = classifySubject(email.subject);
    if (!type) {
      tally.unrecognised++;
      continue;
    }
    if (TRACKED_ELSEWHERE.has(type)) {
      tally.trackedElsewhere++;
      continue;
    }
    const list = recipients(email.to ?? []);
    // Every column set, so a batch insert never leaves one to NULL by default.
    rows.push({
      email_type: type,
      resend_id: email.id,
      source: "import",
      status: "sent",
      error: null,
      recipient_hash: list.length === 1 ? await recipientHash(list[0]) : null,
      recipient_count: Math.min(list.length, 50),
      sent_at: sentAt,
      delivered_at: null,
      opened_at: null,
      first_clicked_at: null,
      click_count: 0,
      bounced_at: null,
      complained_at: null,
      ...statusColumns(email.last_event, sentAt),
    });
    tally.rows++;
  }
  return { rows, pastCutoff: false };
}
