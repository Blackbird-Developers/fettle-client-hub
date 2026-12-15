// admin-therapist-access logic: checks the admin's input and builds the
// set-up email for a therapist. Pure functions only (tested in logic.test.ts).

import { buttonBlock, emailLayout, emailLink, escapeHtml, signOff, textBlock } from "../_shared/emailLayout.ts";

export interface LinkInput {
  email: string;
  calendarId: number;
  calendarName: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return EMAIL_RE.test(email) && email.length <= 320 ? email : null;
}

/** Checks the body of a link request. */
export function parseLinkInput(body: unknown): { ok: true; value: LinkInput } | { ok: false; error: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const email = normaliseEmail(input.email);
  if (!email) return { ok: false, error: "Enter the therapist's email address." };
  const calendarId = Number(input.calendarId);
  if (!Number.isSafeInteger(calendarId) || calendarId <= 0) {
    return { ok: false, error: "Choose the therapist's Acuity calendar." };
  }
  const rawName = typeof input.calendarName === "string" ? input.calendarName.trim() : "";
  return { ok: true, value: { email, calendarId, calendarName: rawName ? rawName.slice(0, 200) : null } };
}

/** The UUID of the account to unlink. */
export function parseUnlinkInput(body: unknown): { ok: true; userId: string } | { ok: false; error: string } {
  const userId = (body as Record<string, unknown> | null)?.userId;
  if (typeof userId === "string" && /^[0-9a-f-]{36}$/i.test(userId)) return { ok: true, userId };
  return { ok: false, error: "Unknown therapist account." };
}

/** First and last name from an Acuity calendar name such as "Dr Sam Example". */
export function namesFromCalendar(calendarName: string | null): { first_name: string; last_name: string } | null {
  const words = (calendarName ?? "")
    .replace(/\(.*?\)/g, " ")
    .split(/\s+/)
    .filter((word) => word && !/^(dr\.?|mr\.?|mrs\.?|ms\.?|miss)$/i.test(word));
  if (words.length === 0) return null;
  return { first_name: words[0], last_name: words.slice(1).join(" ") };
}

/** The email that lets a therapist set their password and sign in. */
export function buildSetupEmail(input: { firstName: string | null; link: string }): { subject: string; html: string } {
  const greeting = input.firstName ? `Hi ${escapeHtml(input.firstName)},` : "Hi,";
  return {
    subject: "Your Fettle therapist area is ready",
    html: emailLayout({
      title: "Your Fettle therapist area is ready",
      preview: "Set your password to sign in.",
      heading: "Your therapist area is ready",
      intro:
        `${greeting} you now have access to the Fettle therapist area. You can see your upcoming sessions, join calls and look at your clients&rsquo; booking details in one place.`,
      blocks: [
        buttonBlock("Set your password", input.link),
        textBlock(
          `After that, sign in at ${emailLink("https://my.fettle.ie/login", "my.fettle.ie")} with this email address.`,
        ),
        textBlock(
          "The link works once and expires after a day. If it has expired, use &ldquo;Forgot password&rdquo; on the sign-in page.",
          "small",
        ),
      ],
      footer: signOff("The Fettle care team"),
    }),
  };
}
