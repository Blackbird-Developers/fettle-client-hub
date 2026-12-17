// The on/off settings that decide whether hub emails go out, read exactly as
// the sending functions read them, so Admin > Email shows what is really on
// rather than what was last written into the page's code.
//
// Pure: the caller passes a reader (Deno.env.get in the function). Only true
// or false leaves here, never a setting's value.

import { readConfig as readPortalConfig } from "../portal-adoption-emails/logic.ts";

export const EMAIL_SWITCH_IDS = [
  "payment_reminder",
  "portal_invite_clients",
  "portal_invite_enquiries",
  "checkin",
  "first_session",
  "bundle_other_bookings",
] as const;

export type EmailSwitchId = (typeof EMAIL_SWITCH_IDS)[number];

/** Whether each switch is on. */
export type EmailSwitches = Record<EmailSwitchId, boolean>;

export function readEmailSwitches(env: (name: string) => string | undefined): EmailSwitches {
  // Both portal invites need PORTAL_EMAILS_LIVE and their own name in
  // PORTAL_EMAILS_CAMPAIGNS (empty means existing clients only).
  const portal = readPortalConfig(env);
  return {
    payment_reminder: env("UNPAID_REMINDERS_LIVE") === "true", // unpaid-session-reminders
    portal_invite_clients: portal.live && portal.campaigns.has("existing_clients"),
    portal_invite_enquiries: portal.live && portal.campaigns.has("new_enquiries"),
    checkin: env("CHECKIN_EMAILS_LIVE") === "true", // checkin-emails
    first_session: env("FIRST_SESSION_EMAILS_LIVE") === "true", // first-session-emails
    // acuity-bundle-webhook: bundle emails for bookings made outside My Fettle.
    bundle_other_bookings: env("BUNDLE_EMAILS_LIVE") === "true",
  };
}

/** The switches from the function's reply, or null when the reply isn't a full set. */
export function parseEmailSwitches(value: unknown): EmailSwitches | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const switches = {} as EmailSwitches;
  for (const id of EMAIL_SWITCH_IDS) {
    if (typeof record[id] !== "boolean") return null;
    switches[id] = record[id] as boolean;
  }
  return switches;
}
