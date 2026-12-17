// Every email the hub sends through Resend, by a stable id. The admin Email
// page lists them (src/lib/hubEmails.ts, which a test keeps in step with this
// list), and send records will use the same ids. Pure: no Deno or network
// imports.

export const HUB_EMAIL_TYPES = [
  "booking_confirmed_card",
  "booking_confirmed_referral",
  "booking_confirmed_bundle",
  "session_moved",
  "bundle_low",
  "bundle_used_up",
  "payment_reminder",
  "portal_invite_clients",
  "portal_invite_enquiries",
  "password_reset",
  "chat_reply",
  "chat_alert",
  "bundle_code_refused",
  "therapist_setup",
  "receipt",
  "checkin",
  "first_session",
] as const;

export type HubEmailType = (typeof HUB_EMAIL_TYPES)[number];

export type EmailAudience = "client" | "visitor" | "staff" | "therapist";
